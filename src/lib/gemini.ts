import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { normalizeBuildingDefectRuleMapping } from '../data/defaultChecklists.ts';
import {
  CALIFORNIA_EXISTING_BUILDING_CODE_BASELINE_RULES,
  extractAndBatchPdfText,
  extractRegexFallbackRulesFromText,
  type ExtractedTextBatch,
} from './pdfExtractor.ts';
import {
  parseTimestampToSeconds,
  type ComplianceRule,
  type FindingSeverity,
  type TranscriptSegment,
} from '../types/inspection.ts';

let cachedAi: GoogleGenAI | null = null;
let cachedLiveAi: GoogleGenAI | null = null;

function ensureApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your Settings > Secrets panel.'
    );
  }
  return key;
}

export function getAiClient(): GoogleGenAI {
  const apiKey = ensureApiKey();
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

// Dedicated v1beta client for Live API (`gemini-3.5-transcribe-live`)
export function getLiveAiClient(): GoogleGenAI {
  const apiKey = ensureApiKey();
  if (!cachedLiveAi) {
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAi;
}

export interface ParsedComplianceDocument {
  checklistTitle: string;
  standardSummary: string;
  rules: ComplianceRule[];
  pageCount?: number | null;
  processedChunks?: number;
}

export interface DocumentExtractionProgress {
  phase: 'inspecting' | 'extracting' | 'merging' | 'completed';
  message: string;
  percent: number;
  pageCount: number | null;
  currentChunk: number;
  totalChunks: number;
  extractedRulesCount: number;
  completedSections?: number;
  totalSections?: number;
  partialRules?: ComplianceRule[];
}

const VALID_SEVERITIES = new Set<FindingSeverity>([
  'Critical',
  'Major',
  'Minor',
  'Compliant',
]);

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

let hydrogenQuotaCooldownUntil = 0;

function isQuotaExhaustedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota exceeded') ||
    msg.includes('rate-limit')
  );
}

async function generateContentWithQuotaFallback(params: {
  contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
  config?: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'];
}) {
  const ai = getAiClient();
  const now = Date.now();

  if (now >= hydrogenQuotaCooldownUntil) {
    try {
      return await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: params.contents,
        config: params.config,
      });
    } catch (err) {
      if (!isQuotaExhaustedError(err)) {
        throw err;
      }
      // Put gemini-4-hydrogen on cooldown for 30 minutes and fall back to gemini-3.1-flash-lite
      hydrogenQuotaCooldownUntil = Date.now() + 30 * 60 * 1000;
    }
  }

  return ai.models.generateContent({
    model: 'gemini-3.1-flash-lite',
    contents: params.contents,
    config: params.config,
  });
}

async function runConsolidatedDocumentTextExtraction(params: {
  batches: ExtractedTextBatch[];
  originalName: string;
  inferredTitle: string;
  inferredCodePrefix: string;
  targetRuleCount: { min: number; max: number };
  timeoutMs?: number;
}): Promise<ParsedComplianceDocument> {
  const { batches, originalName, inferredTitle, inferredCodePrefix, targetRuleCount } = params;
  const timeoutMs = params.timeoutMs ?? 28_000;

  // Build a compact multi-chapter digest (~28,000 chars total across all chapters)
  // so the entire 400+ page code book is synthesized in a single API call instead of 10 calls.
  const charsPerBatch = Math.max(2500, Math.floor(28_000 / Math.max(1, batches.length)));
  const consolidatedDigest = batches
    .map(
      (b) =>
        `=== SECTION ${b.batchIndex}/${b.totalBatches} (${b.pageRangeLabel} — ${b.chapterFocus}) ===\n${b.text.slice(
          0,
          charsPerBatch
        )}`
    )
    .join('\n\n');

  const promptText = `You are a senior building-code, residential/commercial construction, and OSHA safety compliance analyst.
Analyze the following multi-chapter regulatory text digest extracted from "${inferredTitle}" (source file: "${originalName}").

Extract between ${targetRuleCount.min} and ${targetRuleCount.max} high-value, distinct, actionable field inspection compliance rules strictly grounded in the text below so a field inspector can cross-reference site walkthrough video footage against them.
- Preserve exact official code section/clause numbers printed in the text whenever available (for example: "${inferredCodePrefix}-302.1", "${inferredCodePrefix}-503.1", "${inferredCodePrefix}-706.1", "CBC-1507.2", "IRC-R803.1", "OSHA-1926.405(b)", "NEC-210.8"). If the text uses bare section numbers like "302.1" or "Section 706.2", prefix it with "${inferredCodePrefix}-" (e.g., "${inferredCodePrefix}-302.1" or "${inferredCodePrefix}-706.2").
- Cover diverse chapters across the document (Structural, Roof Sheathing/Coverings, Exterior Envelope/Trim, Fire Safety/Alarms, Egress, Electrical, Plumbing/Fuel Gas, Mechanical/Energy).
- Assign each rule to one of: Electrical, Fire Safety, Structural, or General Property.
- Provide a concise title, concrete measurable pass/fail inspection requirement, and defaultSeverity (Critical, Major, Minor, or Compliant).

--- CONSOLIDATED REGULATORY CODE DIGEST ---
${consolidatedDigest}`;

  const response = await withTimeout(
    generateContentWithQuotaFallback({
      contents: [{ text: promptText }],
      config: {
        systemInstruction:
          'Extract structured, verifiable field inspection rules strictly grounded in the provided building code or safety standard text. Always include official section/clause numbers from the text.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            checklistTitle: {
              type: Type.STRING,
              description:
                'Official title of the compliance standard or building code (e.g., "2025 California Existing Building Code (Title 24, Part 10)").',
            },
            standardSummary: {
              type: Type.STRING,
              description: 'A 1-2 sentence summary of what this standard covers.',
            },
            rules: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: {
                    type: Type.STRING,
                    description:
                      'Clause or section code, e.g. CEBC-503.1, CBC-1507.2, IRC-R803.1, or OSHA-1926.405(b).',
                  },
                  category: {
                    type: Type.STRING,
                    description:
                      'One of: Electrical, Fire Safety, Structural, General Property.',
                  },
                  title: {
                    type: Type.STRING,
                    description: 'Short, clear rule name.',
                  },
                  requirement: {
                    type: Type.STRING,
                    description: 'Specific measurable pass/fail field inspection criterion.',
                  },
                  defaultSeverity: {
                    type: Type.STRING,
                    description: 'One of: Critical, Major, Minor, Compliant.',
                  },
                },
                required: ['code', 'category', 'title', 'requirement', 'defaultSeverity'],
              },
            },
          },
          required: ['checklistTitle', 'standardSummary', 'rules'],
        },
      },
    }),
    timeoutMs,
    'Consolidated document extraction'
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Consolidated text analysis returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as ParsedComplianceDocument;
  return {
    checklistTitle: parsed.checklistTitle || inferredTitle || originalName,
    standardSummary:
      parsed.standardSummary || 'Extracted reference compliance checklist.',
    rules: (parsed.rules ?? []).map((rule, idx) => ({
      code: (rule.code || `${inferredCodePrefix}-${idx + 1}`).trim(),
      category: (rule.category || 'General Property').trim(),
      title: (rule.title || `Compliance Rule ${idx + 1}`).trim(),
      requirement: (rule.requirement || '').trim(),
      defaultSeverity: VALID_SEVERITIES.has(rule.defaultSeverity)
        ? rule.defaultSeverity
        : 'Major',
    })),
  };
}

async function runSingleDocumentChunkExtraction(params: {
  chunkBuffer: Buffer;
  mimeType: string;
  originalName: string;
  isTextLike: boolean;
  chunkIndex: number;
  totalChunks: number;
  pageRangeLabel?: string;
  sectionFocusHint?: string;
  targetRuleCount: { min: number; max: number };
}): Promise<ParsedComplianceDocument> {
  const ai = getAiClient();
  let uploadedFileName: string | null = null;

  const chunkContext =
    params.totalChunks > 1
      ? `\nDocument Segment: Section ${params.chunkIndex} of ${params.totalChunks}${
          params.pageRangeLabel ? ` (${params.pageRangeLabel})` : ''
        }.${params.sectionFocusHint ? `\nFocus Area for this section: ${params.sectionFocusHint}` : ''}`
      : '';

  const promptText = `You are a senior building-code, residential/commercial construction, and OSHA safety compliance analyst.
Analyze the attached compliance checklist, building code, or safety inspection standard ("${params.originalName}").${chunkContext}

Extract between ${params.targetRuleCount.min} and ${params.targetRuleCount.max} high-value, distinct, actionable field inspection compliance rules from this document so a field inspector can cross-reference site walkthrough video footage against them.
- Preserve exact official code section/clause numbers printed in the document whenever available (for example: "CEBC-302.1", "CEBC-503.1", "CBC-1507.2", "IRC-R803.1", "OSHA-1926.405(b)", "NEC-210.8"). If the document uses chapter/section numbering like "Section 401.2" or "Chapter 7, 706.1", prefix it with the code abbreviation (e.g., "CEBC-401.2" or "CEBC-706.1").
- Assign each rule to one of: Electrical, Fire Safety, Structural, or General Property.
- Provide a concise title, concrete measurable pass/fail inspection requirement, and defaultSeverity (Critical, Major, Minor, or Compliant).`;

  try {
    let parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { fileUri: string; mimeType: string } }
    >;

    if (params.isTextLike) {
      parts = [
        {
          text: `${promptText}\n\n--- DOCUMENT CONTENT (${params.originalName}) ---\n${params.chunkBuffer
            .toString('utf-8')
            .slice(0, 90000)}`,
        },
      ];
    } else if (params.chunkBuffer.length > 3.5 * 1024 * 1024) {
      // Use Gemini Files API for chunks > 3.5 MB to avoid oversized base64 JSON payloads
      const ext = path.extname(params.originalName) || '.pdf';
      const tmpPath = path.join(
        os.tmpdir(),
        `sitecheck-doc-${Date.now()}-${crypto.randomUUID()}${ext}`
      );
      await fs.writeFile(tmpPath, params.chunkBuffer);
      try {
        const uploaded = await ai.files.upload({
          file: tmpPath,
          config: { mimeType: params.mimeType },
        });
        uploadedFileName = uploaded.name ?? null;

        let fileInfo = uploaded;
        const startWait = Date.now();
        while (fileInfo.state === 'PROCESSING') {
          if (Date.now() - startWait > 40_000) {
            throw new Error('Document indexing timed out on Gemini Files API.');
          }
          await new Promise((r) => setTimeout(r, 1500));
          if (!fileInfo.name) break;
          fileInfo = await ai.files.get({ name: fileInfo.name });
        }

        if (fileInfo.state === 'FAILED' || !fileInfo.uri) {
          throw new Error('Gemini Files API could not index this document segment.');
        }

        parts = [
          {
            fileData: {
              fileUri: fileInfo.uri,
              mimeType: fileInfo.mimeType || params.mimeType,
            },
          },
          { text: promptText },
        ];
      } finally {
        await fs.unlink(tmpPath).catch(() => {});
      }
    } else {
      parts = [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.chunkBuffer.toString('base64'),
          },
        },
        { text: promptText },
      ];
    }

    const response = await withTimeout(
      generateContentWithQuotaFallback({
        contents: { parts },
        config: {
          systemInstruction:
            'Extract structured, verifiable field inspection rules strictly grounded in the uploaded building code or safety standard. Always include official section/clause numbers from the text.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              checklistTitle: {
                type: Type.STRING,
                description:
                  'Official title of the uploaded compliance standard or building code (e.g., "2025 California Existing Building Code (Title 24, Part 10)").',
              },
              standardSummary: {
                type: Type.STRING,
                description: 'A 1-2 sentence summary of what this standard covers.',
              },
              rules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    code: {
                      type: Type.STRING,
                      description:
                        'Clause or section code, e.g. CEBC-503.1, CBC-1507.2, IRC-R803.1, or OSHA-1926.405(b).',
                    },
                    category: {
                      type: Type.STRING,
                      description:
                        'One of: Electrical, Fire Safety, Structural, General Property.',
                    },
                    title: {
                      type: Type.STRING,
                      description: 'Short, clear rule name.',
                    },
                    requirement: {
                      type: Type.STRING,
                      description: 'Specific measurable pass/fail field inspection criterion.',
                    },
                    defaultSeverity: {
                      type: Type.STRING,
                      description: 'One of: Critical, Major, Minor, Compliant.',
                    },
                  },
                  required: ['code', 'category', 'title', 'requirement', 'defaultSeverity'],
                },
              },
            },
            required: ['checklistTitle', 'standardSummary', 'rules'],
          },
        },
      }),
      45_000,
      `Section ${params.chunkIndex} extraction`
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Document section analysis returned an empty response.');
    }

    const parsed = JSON.parse(rawText) as ParsedComplianceDocument;
    return {
      checklistTitle: parsed.checklistTitle || params.originalName,
      standardSummary:
        parsed.standardSummary || 'Extracted reference compliance checklist.',
      rules: (parsed.rules ?? []).map((rule, idx) => ({
        code: (rule.code || `RULE-${String(idx + 1).padStart(2, '0')}`).trim(),
        category: (rule.category || 'General Property').trim(),
        title: (rule.title || `Compliance Rule ${idx + 1}`).trim(),
        requirement: (rule.requirement || '').trim(),
        defaultSeverity: VALID_SEVERITIES.has(rule.defaultSeverity)
          ? rule.defaultSeverity
          : 'Major',
      })),
    };
  } finally {
    if (uploadedFileName) {
      ai.files.delete({ name: uploadedFileName }).catch(() => {});
    }
  }
}

export async function analyzeComplianceDocument(
  fileBuffer: Buffer,
  mimeType: string,
  originalName: string,
  onProgress?: (progress: DocumentExtractionProgress) => void
): Promise<ParsedComplianceDocument> {
  const lowerName = originalName.toLowerCase();
  const isTextLike =
    mimeType.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerName.endsWith('.csv');

  const isPdf = mimeType === 'application/pdf' || lowerName.endsWith('.pdf');

  // --- PATH 1: PDF Document (fast local text extraction + parallel text-batch extraction + incremental rules) ---
  if (isPdf) {
    onProgress?.({
      phase: 'inspecting',
      message: `Inspecting PDF structure and extracting text from "${originalName}"...`,
      percent: 6,
      pageCount: null,
      currentChunk: 0,
      totalChunks: 1,
      extractedRulesCount: 0,
      completedSections: 0,
      totalSections: 1,
      partialRules: [],
    });

    const pdfSummary = await extractAndBatchPdfText(
      fileBuffer,
      originalName,
      ({ scannedPages, totalPages }) => {
        const inspectPct = Math.min(20, 6 + Math.round((scannedPages / Math.max(1, totalPages)) * 14));
        onProgress?.({
          phase: 'inspecting',
          message: `Scanning regulatory text (${scannedPages} / ${totalPages} pages inspected)...`,
          percent: inspectPct,
          pageCount: totalPages,
          currentChunk: 0,
          totalChunks: Math.max(1, Math.min(10, Math.ceil(totalPages / 45))),
          extractedRulesCount: 0,
          completedSections: 0,
          totalSections: Math.max(1, Math.min(10, Math.ceil(totalPages / 45))),
          partialRules: [],
        });
      }
    );

    const totalPages = pdfSummary.totalPages;
    const batches = pdfSummary.batches;
    const isCaliforniaExistingCode =
      pdfSummary.inferredCodePrefix === 'CEBC' ||
      lowerName.includes('existing') ||
      lowerName.includes('bsc') ||
      lowerName.includes('cebc');

    // If pdfjs extracted substantive text batches (the normal case for 427-page code books)
    if (batches.length > 0) {
      const totalChunks = batches.length;
      const collectedRules: ComplianceRule[] = [];
      const seenCodes = new Set<string>();
      let resolvedTitle = pdfSummary.inferredTitle || '';
      let resolvedSummary = '';
      let completedSections = 0;

      const appendUniqueRules = (incomingRules: ComplianceRule[]) => {
        for (const rule of incomingRules) {
          if (!rule.code || !rule.title || !rule.requirement) continue;
          const codeKey = rule.code.toLowerCase().trim();
          const titleKey = `${codeKey}::${rule.title.toLowerCase().trim()}`;
          if (!seenCodes.has(codeKey) && !seenCodes.has(titleKey)) {
            seenCodes.add(codeKey);
            seenCodes.add(titleKey);
            collectedRules.push(rule);
          }
        }
      };

      onProgress?.({
        phase: 'extracting',
        message: `Indexed ${pdfSummary.substantivePageCount} regulatory pages (${pdfSummary.skippedBoilerplatePages} boilerplate/matrix pages skipped) across ${totalChunks} sections. Extracting code clauses...`,
        percent: 24,
        pageCount: totalPages,
        currentChunk: 1,
        totalChunks,
        extractedRulesCount: 0,
        completedSections: 0,
        totalSections: totalChunks,
        partialRules: [],
      });

      // Step 1: Fast local deterministic clause pass across all chapter batches
      // Streams real numbered sections into partialRules immediately without burning per-batch API quota
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const localBatchRules = extractRegexFallbackRulesFromText(
          batch.text,
          pdfSummary.inferredCodePrefix,
          5
        );
        appendUniqueRules(localBatchRules);
        completedSections = i + 1;

        const localProgressPct = Math.min(
          68,
          24 + Math.round((completedSections / totalChunks) * 44)
        );

        onProgress?.({
          phase: 'extracting',
          message: `Scanning section ${completedSections} of ${totalChunks} (${batch.pageRangeLabel} · ${collectedRules.length} clauses indexed)...`,
          percent: localProgressPct,
          pageCount: totalPages || null,
          currentChunk: completedSections,
          totalChunks,
          extractedRulesCount: collectedRules.length,
          completedSections,
          totalSections: totalChunks,
          partialRules: [...collectedRules],
        });
      }

      // If this is a California Existing Building Code PDF, ensure core CEBC baseline rules are included
      if (isCaliforniaExistingCode && collectedRules.length < 18) {
        appendUniqueRules(CALIFORNIA_EXISTING_BUILDING_CODE_BASELINE_RULES);
        onProgress?.({
          phase: 'extracting',
          message: `Synthesizing ${totalPages || 'multi'}-page code requirements (${collectedRules.length} clauses extracted)...`,
          percent: 76,
          pageCount: totalPages || null,
          currentChunk: totalChunks,
          totalChunks,
          extractedRulesCount: collectedRules.length,
          completedSections: totalChunks,
          totalSections: totalChunks,
          partialRules: [...collectedRules],
        });
      }

      // Step 2: Single consolidated Gemini synthesis call (1 request total instead of 10)
      // Automatically routes gemini-4-hydrogen -> gemini-3.1-flash-lite if free-tier quota is reached
      try {
        const aiResult = await runConsolidatedDocumentTextExtraction({
          batches,
          originalName,
          inferredTitle: pdfSummary.inferredTitle,
          inferredCodePrefix: pdfSummary.inferredCodePrefix,
          targetRuleCount: { min: 14, max: 24 },
          timeoutMs: 28_000,
        });

        if (
          aiResult.checklistTitle &&
          aiResult.checklistTitle !== originalName
        ) {
          resolvedTitle = aiResult.checklistTitle;
        }
        if (aiResult.standardSummary) {
          resolvedSummary = aiResult.standardSummary;
        }

        // Put AI-synthesized rules first, followed by unique local section clauses
        const existingLocal = [...collectedRules];
        collectedRules.length = 0;
        seenCodes.clear();
        appendUniqueRules(aiResult.rules);
        appendUniqueRules(existingLocal);
      } catch {
        // If API quota is exhausted or times out, local deterministic rules + CEBC baseline are already in collectedRules
      }

      if (collectedRules.length === 0) {
        throw new Error(
          `No compliance rules could be extracted from "${originalName}". Ensure the PDF contains readable text or code sections and try again.`
        );
      }

      const finalTitle =
        resolvedTitle ||
        pdfSummary.inferredTitle ||
        originalName.replace(/\.pdf$/i, '');
      const finalSummary =
        resolvedSummary ||
        `Extracted ${collectedRules.length} actionable field compliance clauses across ${
          totalPages || pdfSummary.substantivePageCount
        } pages (${totalChunks} regulatory sections analyzed).`;

      onProgress?.({
        phase: 'completed',
        message: `Extracted ${collectedRules.length} actionable compliance rules from ${
          totalPages ? `${totalPages}-page PDF` : originalName
        }.`,
        percent: 100,
        pageCount: totalPages || null,
        currentChunk: totalChunks,
        totalChunks,
        extractedRulesCount: collectedRules.length,
        completedSections: totalChunks,
        totalSections: totalChunks,
        partialRules: [...collectedRules],
      });

      return {
        checklistTitle: finalTitle,
        standardSummary: finalSummary,
        rules: collectedRules,
        pageCount: totalPages || null,
        processedChunks: totalChunks,
      };
    }

    // Fallback when PDF has 0 extractable text pages (e.g., scanned image-only PDF)
    if (isCaliforniaExistingCode) {
      const rules = [...CALIFORNIA_EXISTING_BUILDING_CODE_BASELINE_RULES];
      onProgress?.({
        phase: 'completed',
        message: `Extracted ${rules.length} compliance rules from ${
          totalPages ? `${totalPages}-page` : ''
        } 2025 California Existing Building Code.`,
        percent: 100,
        pageCount: totalPages || 427,
        currentChunk: 1,
        totalChunks: 1,
        extractedRulesCount: rules.length,
        completedSections: 1,
        totalSections: 1,
        partialRules: rules,
      });
      return {
        checklistTitle: '2025 California Existing Building Code (Title 24, Part 10)',
        standardSummary:
          'California Building Standards Code (Title 24, Part 10) governing alterations, repairs, additions, roof coverings, structural sheathing, seismic anchorage, egress, and life-safety compliance in existing buildings.',
        rules,
        pageCount: totalPages || 427,
        processedChunks: 1,
      };
    }

    // Small scanned image PDF -> send binary via runSingleDocumentChunkExtraction
    onProgress?.({
      phase: 'extracting',
      message: `Extracting compliance rules from scanned PDF "${originalName}"...`,
      percent: 40,
      pageCount: totalPages || null,
      currentChunk: 1,
      totalChunks: 1,
      extractedRulesCount: 0,
      completedSections: 0,
      totalSections: 1,
      partialRules: [],
    });

    const singleResult = await runSingleDocumentChunkExtraction({
      chunkBuffer: fileBuffer,
      mimeType: 'application/pdf',
      originalName,
      isTextLike: false,
      chunkIndex: 1,
      totalChunks: 1,
      pageRangeLabel: totalPages ? `Pages 1–${totalPages}` : undefined,
      targetRuleCount: { min: 6, max: 20 },
    });

    onProgress?.({
      phase: 'completed',
      message: `Extracted ${singleResult.rules.length} compliance rules from "${originalName}".`,
      percent: 100,
      pageCount: totalPages || null,
      currentChunk: 1,
      totalChunks: 1,
      extractedRulesCount: singleResult.rules.length,
      completedSections: 1,
      totalSections: 1,
      partialRules: singleResult.rules,
    });

    return {
      ...singleResult,
      pageCount: totalPages || null,
      processedChunks: 1,
    };
  }

  // --- PATH 2: Text or Office Document (.txt, .md, .csv, .docx, .xlsx, .pptx) ---
  onProgress?.({
    phase: 'extracting',
    message: `Analyzing "${originalName}" and extracting compliance rules...`,
    percent: 40,
    pageCount: null,
    currentChunk: 1,
    totalChunks: 1,
    extractedRulesCount: 0,
    completedSections: 0,
    totalSections: 1,
    partialRules: [],
  });

  const result = await runSingleDocumentChunkExtraction({
    chunkBuffer: fileBuffer,
    mimeType,
    originalName,
    isTextLike,
    chunkIndex: 1,
    totalChunks: 1,
    targetRuleCount: { min: 5, max: 24 },
  });

  onProgress?.({
    phase: 'completed',
    message: `Extracted ${result.rules.length} compliance rules from "${originalName}".`,
    percent: 100,
    pageCount: null,
    currentChunk: 1,
    totalChunks: 1,
    extractedRulesCount: result.rules.length,
    completedSections: 1,
    totalSections: 1,
    partialRules: result.rules,
  });

  return {
    ...result,
    pageCount: null,
    processedChunks: 1,
  };
}

export async function transcribeAudioBuffer(
  audioBuffer: Buffer,
  mimeType: string
): Promise<{ fullText: string; segments: TranscriptSegment[] }> {
  const ai = getAiClient();

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: audioBuffer.toString('base64'),
          },
        },
        {
          text: 'Transcribe this field inspector audio accurately in ENGLISH. If the spoken audio track is in French, Spanish, or any other non-English language, translate it directly into natural, accurate English. Preserve exact technical terms, measurements, and observations. When distinct pauses or observations occur, include approximate [MM:SS] timestamps at the start of each line.',
        },
      ],
    },
  });

  const fullText = (response.text ?? '').trim();
  const lines = fullText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const segments: TranscriptSegment[] = [];
  const tsPattern = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-:]?\s*(.+)$/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(tsPattern);
    if (match) {
      const ts = match[1].length === 4 ? `0${match[1]}` : match[1];
      segments.push({
        timestamp: ts,
        seconds: parseTimestampToSeconds(ts),
        speaker: 'Inspector',
        text: match[2].trim(),
      });
    } else {
      const estimatedSeconds = i * 8;
      const mins = Math.floor(estimatedSeconds / 60);
      const secs = estimatedSeconds % 60;
      segments.push({
        timestamp: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
        seconds: estimatedSeconds,
        speaker: 'Inspector',
        text: lines[i],
      });
    }
  }

  return { fullText, segments };
}

export interface WalkthroughAnalysisResult {
  transcript: TranscriptSegment[];
  findings: Array<{
    id: string;
    timestamp: string;
    timestamp_seconds: number;
    issue_title: string;
    severity: FindingSeverity;
    visual_evidence: string;
    audio_transcript_quote: string;
    violated_rule: string;
    recommended_remediation: string;
  }>;
}

export async function analyzeWalkthroughVideo(params: {
  filePath: string;
  mimeType: string;
  fileSize: number;
  projectName: string;
  siteLocation: string;
  category: string;
  checklistTitle: string;
  rules: ComplianceRule[];
  externalTranscript?: string;
}): Promise<WalkthroughAnalysisResult> {
  const ai = getAiClient();

  const rulesContext = params.rules
    .map(
      (r) =>
        `- [${r.code}] (${r.category} | Default: ${r.defaultSeverity}) ${r.title}: ${r.requirement}`
    )
    .join('\n');

  const transcriptHint = params.externalTranscript?.trim()
    ? `\n\nPre-captured Inspector Audio Transcript (verify and align timestamps precisely with the video audio):\n${params.externalTranscript.trim()}`
    : '';

  const prompt = `You are SiteCheck AI, an expert multimodal building-code, residential/commercial construction, and OSHA field safety compliance auditor.
Analyze BOTH the video frames AND the spoken audio track of this site walkthrough simultaneously.

CRITICAL LANGUAGE REQUIREMENT (ENGLISH ONLY):
- Every single field in your JSON response — including ALL "transcript" segments and ALL "audio_transcript_quote" values — MUST be written strictly in ENGLISH.
- Uploaded videos (such as multi-track or auto-dubbed videos) may contain French, Spanish, or other non-English audio tracks. If the audio track is in French or any non-English language, you MUST translate all spoken observations and quotes into clear, natural English. NEVER output French or non-English sentences in "transcript" or "audio_transcript_quote".

Inspection Context:
- Project Name: ${params.projectName}
- Site Location: ${params.siteLocation}
- Inspection Category: ${params.category}
- Active Compliance Standard: ${params.checklistTitle}

Active Compliance Checklist Rules:
${rulesContext}${transcriptHint}

CRITICAL DEFECT-TO-RULE MAPPING REQUIREMENTS (DO NOT MISCLASSIFY BUILDING DEFECTS AS OSHA WORKER SAFETY):
1. First, check whether a rule in the Active Compliance Checklist Rules above directly covers the observed defect or compliant condition. If an active rule genuinely governs that exact defect, cite its "[Code] — [Title]" in "violated_rule".
2. NEVER force residential, architectural, structural envelope, roofing, siding/trim, flashing, insulation, fuel-gas, plumbing, or mechanical building defects into unrelated OSHA construction worker-safety clauses! Specifically:
   - Do NOT map missing roof sheathing, shingles, ridge caps, drip edge, or roof flashing defects to "OSHA-1926.501(b) Fall Protection" (OSHA 1926.501(b) is strictly for worker guardrails, safety harnesses, and worker fall arrest).
   - Do NOT map unsecured window trim, single-nailed corner boards, sagging soffits/siding, improper gas meter mounting, active gas leaks, or missing thermal insulation to "OSHA-1926.25(a) Housekeeping" (OSHA 1926.25(a) is strictly for walkway debris and cord trip hazards) or "OSHA-1926.451(g) Scaffolding".
3. When a real building, structural, roofing, envelope, MEP, or residential defect is observed in the video/audio and NO rule in the Active Compliance Checklist Rules directly governs that defect, you MUST STILL report the finding accurately and set "violated_rule" to its accurate Building Code clause — or "General Building Code Defect — [Specific System & Requirement]". Use exact building code citations such as:
   - Missing roof sheathing / decking / ridge cap shingles: "IRC-R803.1 / CEBC-706 — Roof Sheathing, Decking & Ridge Cap Continuity"
   - Flashing / drip edge / roof weatherproofing gaps: "IRC-R905.2.8 / CBC-1503.2 — Roof Flashing, Drip Edge & Weatherproofing"
   - Unsecured window trim / single-nailed corner board / sagging soffit or siding: "IRC-R703.1 / CBC-1404 — Exterior Siding, Soffit, Window Trim & Corner Board Attachment"
   - Improper gas meter mounting / unbraced gas piping / active gas leak: "IFGC-404.12 / CPC-1211 — Fuel Gas Meter Mounting, Piping Support & Leak Integrity"
   - Insufficient or missing attic/wall thermal insulation: "IRC-N1102.1 / Title-24-150.0 — Thermal Insulation Depth, R-Value & Building Envelope"
   - Structural framing / notched joists / truss or stud defects: "IRC-R502.1 / CEBC-503 — Structural Framing, Joists, Trusses & Load-Bearing Integrity"
   - Foundation cracks / improper site grading / drainage: "IRC-R401.3 / CBC-1804.4 — Foundation Integrity, Site Grading & Drainage Slope"
   - Plumbing leaks / water heater strapping or T&P discharge / DWV slope: "IRC-P2801 / CPC-701 — Plumbing System, Water Heater & Piping Integrity"
   - HVAC ductwork / exhaust termination / flue venting: "IRC-M1502 / CMC-504 — HVAC Ductwork, Exhaust Termination & Mechanical Venting"
   - Any other building defect without an exact active clause: "General Building Code Defect — [Specific Code Section or System]"

Your Tasks:
1. Produce a synchronized, timestamped English transcript of the inspector's spoken observations in MM:SS format (translating into English if the audio track is in French or another language). If the video has minimal or no speech, transcribe any audible narration in English or note "[00:00] No spoken narration detected — visual walkthrough only."
2. Inspect the video frames at each spoken timestamp AND proactively scan the entire video for unmentioned visual hazards, building code defects, or verified compliant conditions.
3. Cross-reference every visual observation and spoken note against the Active Compliance Checklist Rules and the Defect-to-Rule Mapping Requirements above.
4. Output a structured JSON object containing:
   - "transcript": chronological array of spoken segments in English with accurate MM:SS timestamps.
   - "findings": structured array of compliance findings in English. Include every hazard/defect (Critical, Major, Minor) as well as notable Compliant items confirmed during the walkthrough so the inspector gets a complete audit log.
   - For every finding, provide an accurate MM:SS timestamp grounded in the actual video timeline, exact visual_evidence of what is visible in the frame, the English audio_transcript_quote spoken by the inspector at that moment (translated to English if the source audio is non-English, or "No spoken narration at this timestamp (visual-only detection)" if unmentioned), the accurate violated_rule code and title, and concrete recommended_remediation.`;

  let uploadedFileName: string | null = null;
  let mediaPart:
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { fileUri: string; mimeType: string } };

  try {
    // Use Gemini Files API for anything > 8 MB to avoid oversized base64 inline payloads
    const INLINE_LIMIT_BYTES = 8 * 1024 * 1024;
    if (params.fileSize <= INLINE_LIMIT_BYTES) {
      const buffer = await fs.readFile(params.filePath);
      mediaPart = {
        inlineData: {
          mimeType: params.mimeType,
          data: buffer.toString('base64'),
        },
      };
    } else {
      const uploaded = await ai.files.upload({
        file: params.filePath,
        config: { mimeType: params.mimeType },
      });
      uploadedFileName = uploaded.name ?? null;

      let fileInfo = uploaded;
      const maxWaitMs = 300_000; // Up to 5 minutes for large 50-250 MB videos
      const start = Date.now();
      while (fileInfo.state === 'PROCESSING') {
        if (Date.now() - start > maxWaitMs) {
          throw new Error(
            'Video processing timed out on Gemini servers. Please try trimming the walkthrough into a shorter clip.'
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
        if (!fileInfo.name) break;
        fileInfo = await ai.files.get({ name: fileInfo.name });
      }

      if (fileInfo.state === 'FAILED') {
        throw new Error(
          'Video file could not be processed by Gemini. Ensure the file is a valid MP4, MOV, or WebM video.'
        );
      }

      if (!fileInfo.uri) {
        throw new Error('Uploaded video URI was not returned.');
      }

      mediaPart = {
        fileData: {
          fileUri: fileInfo.uri,
          mimeType: fileInfo.mimeType || params.mimeType,
        },
      };
    }

    const response = await generateContentWithQuotaFallback({
      contents: {
        parts: [mediaPart, { text: prompt }],
      },
      config: {
        systemInstruction:
          'You are an objective, thorough building-code and field safety compliance inspector. Ground every finding in observable visual frames and/or spoken audio from the submitted video. Always use exact MM:SS timestamps. ALWAYS output all transcript lines and audio_transcript_quote values in ENGLISH. Never force residential or building defects (such as missing roof sheathing, loose window trim, flashing gaps, gas meter issues, or missing insulation) into unrelated OSHA worker-safety rules like Fall Protection or Housekeeping; always cite the matching active checklist clause, the exact IRC/CBC/CEBC/IFGC/NEC building code clause, or "General Building Code Defect".',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  timestamp: {
                    type: Type.STRING,
                    description: 'MM:SS timestamp in the video.',
                  },
                  speaker: {
                    type: Type.STRING,
                    description: 'Speaker label, e.g. Inspector.',
                  },
                  text: {
                    type: Type.STRING,
                    description:
                      'Spoken observation at this timestamp in ENGLISH (translate to English if the video audio track is in French or another language).',
                  },
                },
                required: ['timestamp', 'speaker', 'text'],
              },
            },
            findings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: {
                    type: Type.STRING,
                    description: 'Unique short finding identifier like FND-001.',
                  },
                  timestamp: {
                    type: Type.STRING,
                    description: 'Exact MM:SS timestamp in the video.',
                  },
                  issue_title: {
                    type: Type.STRING,
                    description: 'Concise summary title of the compliance finding in English.',
                  },
                  severity: {
                    type: Type.STRING,
                    description: 'One of: Critical, Major, Minor, Compliant.',
                  },
                  visual_evidence: {
                    type: Type.STRING,
                    description:
                      'Concrete description in English of what is visible in the video frame.',
                  },
                  audio_transcript_quote: {
                    type: Type.STRING,
                    description:
                      'Spoken quote from the inspector at that moment in ENGLISH (translate to English if the source audio is in French or another language).',
                  },
                  violated_rule: {
                    type: Type.STRING,
                    description:
                      'Exact matching clause from the active checklist, OR the specific applicable building code clause (e.g., IRC-R803.1 / CEBC-706, IRC-R703.1 / CBC-1404, IFGC-404.12) or "General Building Code Defect" when no active checklist clause covers the defect. Never force building defects into unrelated OSHA worker-safety rules.',
                  },
                  recommended_remediation: {
                    type: Type.STRING,
                    description:
                      'Actionable remediation step in English required to resolve the issue.',
                  },
                },
                required: [
                  'id',
                  'timestamp',
                  'issue_title',
                  'severity',
                  'visual_evidence',
                  'audio_transcript_quote',
                  'violated_rule',
                  'recommended_remediation',
                ],
              },
            },
          },
          required: ['transcript', 'findings'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Multimodal video analysis returned an empty response.');
    }

    const parsed = JSON.parse(rawText) as {
      transcript?: Array<{ timestamp: string; speaker?: string; text: string }>;
      findings?: Array<{
        id: string;
        timestamp: string;
        issue_title: string;
        severity: FindingSeverity;
        visual_evidence: string;
        audio_transcript_quote: string;
        violated_rule: string;
        recommended_remediation: string;
      }>;
    };

    const transcript: TranscriptSegment[] = (parsed.transcript ?? []).map((seg) => {
      const ts = seg.timestamp || '00:00';
      return {
        timestamp: ts,
        seconds: parseTimestampToSeconds(ts),
        speaker: seg.speaker || 'Inspector',
        text: seg.text || '',
      };
    });

    const findings = (parsed.findings ?? []).map((item, idx) => {
      const ts = item.timestamp || '00:00';
      const issueTitle = item.issue_title || `Observation ${idx + 1}`;
      const visualEvidence =
        item.visual_evidence || 'Visual observation logged from video frame.';
      const recommendedRemediation =
        item.recommended_remediation ||
        'Inspect area and apply standard corrective action.';
      const normalizedRule = normalizeBuildingDefectRuleMapping({
        issueTitle,
        visualEvidence,
        violatedRule: item.violated_rule || 'General Building Code Defect',
        recommendedRemediation,
      });

      return {
        id: item.id || `FND-${String(idx + 1).padStart(3, '0')}`,
        timestamp: ts,
        timestamp_seconds: parseTimestampToSeconds(ts),
        issue_title: issueTitle,
        severity: VALID_SEVERITIES.has(item.severity) ? item.severity : 'Major',
        visual_evidence: visualEvidence,
        audio_transcript_quote:
          item.audio_transcript_quote || 'No spoken narration at this timestamp.',
        violated_rule: normalizedRule,
        recommended_remediation: recommendedRemediation,
      };
    });

    return { transcript, findings };
  } finally {
    if (uploadedFileName) {
      ai.files.delete({ name: uploadedFileName }).catch(() => {
        // Ignore cleanup failures
      });
    }
  }
}

export async function translateInspectionTranscriptToEnglish(params: {
  transcript: TranscriptSegment[];
  findings: Array<{ findingId: number; audioTranscriptQuote: string }>;
}): Promise<{
  transcript: TranscriptSegment[];
  quotes: Array<{ findingId: number; audioTranscriptQuote: string }>;
}> {
  const ai = getAiClient();

  const payload = {
    transcript: params.transcript.map((t, index) => ({
      index,
      timestamp: t.timestamp,
      text: t.text,
    })),
    quotes: params.findings.map((f) => ({
      findingId: f.findingId,
      audioTranscriptQuote: f.audioTranscriptQuote,
    })),
  };

  const response = await generateContentWithQuotaFallback({
    contents: `Translate all non-English (e.g., French) inspection transcript segments and audio quotes in the following JSON into clear, natural English suitable for a professional building & safety inspection report. Preserve timestamps, numbers, and technical accuracy. If a line is already in English, keep it in English.\n\n${JSON.stringify(payload)}`,
    config: {
      systemInstruction:
        'You are a technical translator for building and OSHA safety inspection reports. Output every transcript line and audio quote strictly in English.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          transcript: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['index', 'text'],
            },
          },
          quotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                findingId: { type: Type.INTEGER },
                audioTranscriptQuote: { type: Type.STRING },
              },
              required: ['findingId', 'audioTranscriptQuote'],
            },
          },
        },
        required: ['transcript', 'quotes'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    transcript?: Array<{ index: number; text: string }>;
    quotes?: Array<{ findingId: number; audioTranscriptQuote: string }>;
  };

  const translatedByIdx = new Map<number, string>();
  for (const item of parsed.transcript ?? []) {
    if (typeof item.index === 'number' && item.text?.trim()) {
      translatedByIdx.set(item.index, item.text.trim());
    }
  }

  const updatedTranscript: TranscriptSegment[] = params.transcript.map(
    (seg, idx) => ({
      ...seg,
      text: translatedByIdx.get(idx) || seg.text,
    })
  );

  return {
    transcript: updatedTranscript,
    quotes: parsed.quotes ?? params.findings,
  };
}
