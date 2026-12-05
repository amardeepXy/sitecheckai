import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { ComplianceRule, FindingSeverity } from '../types/inspection.ts';

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  signalScore: number;
}

export interface PdfTextBatch {
  batchIndex: number;
  totalBatches: number;
  startPage: number;
  endPage: number;
  pageRangeLabel: string;
  sectionFocusHint: string;
  chapterFocus: string;
  text: string;
}

export type ExtractedTextBatch = PdfTextBatch;

export interface PdfTextExtractionSummary {
  totalPages: number;
  substantivePageCount: number;
  skippedBoilerplatePages: number;
  documentHeaderExcerpt: string;
  inferredCodePrefix: string;
  inferredDocumentTitle: string;
  inferredTitle: string;
  batches: PdfTextBatch[];
}

const BOILERPLATE_PATTERNS = [
  /MATRIX\s+ADOPTION\s+TABLE/i,
  /EFFECTIVE\s+USE\s+OF\s+THE\s+CALIFORNIA/i,
  /HISTORY\s+NOTE\s+APPENDIX/i,
  /ALL\s+RIGHTS\s+RESERVED/i,
  /INTERNATIONAL\s+CODE\s+COUNCIL,\s+INC/i,
];

const REGULATORY_SIGNAL_REGEX =
  /\b(shall|must|required|minimum|maximum|prohibited|exception|comply|permitted|approved|structural|seismic|fire|egress|roof|sheathing|flashing|electrical|plumbing|mechanical|alteration|repair|addition|occupancy|load|guard|handrail|alarm|sprinkler|foundation|framing|insulation)\b/gi;

const SECTION_NUMBER_REGEX =
  /\b(?:SECTION|CHAPTER|PART)?\s*(\d{3,4}(?:\.\d+){1,3}|[A-Z]\d{3,4}(?:\.\d+){1,2})\b/g;

function inferCodePrefixAndTitle(
  originalName: string,
  headerText: string
): { prefix: string; title: string } {
  const combined = `${originalName} ${headerText}`;
  if (
    /gov\.ca\.bsc\.existing/i.test(originalName) ||
    /California\s+Existing\s+Building\s+Code/i.test(combined)
  ) {
    const yearMatch = combined.match(/\b(202[2-8])\b/);
    const year = yearMatch ? yearMatch[1] : '2025';
    return {
      prefix: 'CEBC',
      title: `${year} California Existing Building Code (Title 24, Part 10)`,
    };
  }
  if (/California\s+Residential\s+Code/i.test(combined) || /gov\.ca\.bsc\.crc/i.test(originalName)) {
    return {
      prefix: 'CRC',
      title: 'California Residential Code (Title 24, Part 2.5)',
    };
  }
  if (/California\s+Building\s+Code/i.test(combined) || /gov\.ca\.bsc/i.test(originalName)) {
    return {
      prefix: 'CBC',
      title: 'California Building Standards Code (Title 24)',
    };
  }
  if (/International\s+Residential\s+Code/i.test(combined) || /\bIRC\b/.test(combined)) {
    return {
      prefix: 'IRC',
      title: 'International Residential Code (IRC)',
    };
  }
  if (/International\s+Existing\s+Building\s+Code/i.test(combined) || /\bIEBC\b/.test(combined)) {
    return {
      prefix: 'IEBC',
      title: 'International Existing Building Code (IEBC)',
    };
  }
  if (/OSHA|1926/i.test(combined)) {
    return {
      prefix: 'OSHA',
      title: 'OSHA Construction & Field Safety Standard',
    };
  }
  const cleanName = originalName
    .replace(/\.(pdf|docx|txt|md|csv|xlsx|pptx)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return {
    prefix: 'CODE',
    title: cleanName || 'Uploaded Building & Safety Standard',
  };
}

function scoreAndFilterPage(pageNumber: number, rawText: string): number {
  const text = rawText.replace(/\s+/g, ' ').trim();
  if (text.length < 130) return 0;

  // Reject table-of-contents / index pages dominated by dot leaders or page numbers
  const dotLeaders = (text.match(/\.{4,}|(?:\.\s){4,}/g) || []).length;
  if (dotLeaders >= 5) return 0;

  // Count mandatory regulatory words ("shall", "must", etc.)
  const shallMatches = (text.match(/\b(shall|must|required|prohibited)\b/gi) || []).length;
  const signalMatches = (text.match(REGULATORY_SIGNAL_REGEX) || []).length;
  const sectionMatches = (text.match(SECTION_NUMBER_REGEX) || []).length;

  // Skip Matrix Adoption Tables and administrative prefaces unless they have real code sections with "shall"
  const isBoilerplateHeader = BOILERPLATE_PATTERNS.some((re) => re.test(text));
  if (isBoilerplateHeader && shallMatches < 3) {
    return 0;
  }

  // On large documents, require at least one mandatory term or section number
  if (shallMatches === 0 && sectionMatches < 2) {
    return 0;
  }

  return shallMatches * 5 + sectionMatches * 4 + Math.min(30, signalMatches);
}

/**
 * Extracts text from all pages of a PDF locally in Node using `pdfjs-dist` in parallel page batches,
 * filters out non-regulatory boilerplate (cover, preface, matrix adoption tables, TOC, index, blank pages),
 * and groups substantive code chapters into 1 to 10 high-signal text batches of ~16,000–20,000 chars each.
 */
export async function extractAndBatchPdfText(
  pdfBuffer: Buffer,
  originalName: string,
  onInspectProgress?: (info: {
    scannedPages: number;
    totalPages: number;
  }) => void
): Promise<PdfTextExtractionSummary> {
  const data = new Uint8Array(
    pdfBuffer.buffer,
    pdfBuffer.byteOffset,
    pdfBuffer.byteLength
  );

  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  const allPages: ExtractedPdfPage[] = [];
  const PAGE_CONCURRENCY = 25;

  for (let start = 1; start <= totalPages; start += PAGE_CONCURRENCY) {
    const end = Math.min(totalPages, start + PAGE_CONCURRENCY - 1);
    const pageNums = Array.from({ length: end - start + 1 }, (_, i) => start + i);

    const batchPages = await Promise.all(
      pageNums.map(async (pageNum) => {
        try {
          const page = await pdf.getPage(pageNum);
          const content = await page.getTextContent();
          const lines: string[] = [];
          let currentLine = '';

          for (const item of content.items) {
            if ('str' in item && typeof item.str === 'string') {
              currentLine += item.str + ' ';
              if ('hasEOL' in item && item.hasEOL) {
                lines.push(currentLine.trim());
                currentLine = '';
              }
            }
          }
          if (currentLine.trim()) {
            lines.push(currentLine.trim());
          }

          const fullText = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
          const signalScore = scoreAndFilterPage(pageNum, fullText);
          return {
            pageNumber: pageNum,
            text: fullText,
            signalScore,
          };
        } catch {
          return {
            pageNumber: pageNum,
            text: '',
            signalScore: 0,
          };
        }
      })
    );

    allPages.push(...batchPages);
    onInspectProgress?.({
      scannedPages: end,
      totalPages,
    });
  }

  await loadingTask.destroy().catch(() => {});

  // Build header excerpt from first 10 pages for title/code inference
  const documentHeaderExcerpt = allPages
    .slice(0, Math.min(10, allPages.length))
    .map((p) => p.text)
    .filter(Boolean)
    .join('\n')
    .slice(0, 3500);

  const { prefix: inferredCodePrefix, title: inferredDocumentTitle } =
    inferCodePrefixAndTitle(originalName, documentHeaderExcerpt);

  // Keep only substantive regulatory pages
  let substantivePages = allPages.filter((p) => p.signalScore > 0);

  // Fallback if document had non-standard phrasing: keep any page with >= 150 chars
  if (substantivePages.length === 0) {
    substantivePages = allPages.filter((p) => p.text.length >= 150);
  }

  const totalSubstantiveChars = substantivePages.reduce(
    (sum, p) => sum + p.text.length,
    0
  );

  // Target 1 to 10 high-signal batches of ~17,500 chars each
  const MAX_CHARS_PER_BATCH = 17_500;
  const targetBatchCount =
    substantivePages.length === 0
      ? 0
      : totalPages <= 25 && totalSubstantiveChars <= 24_000
      ? 1
      : Math.min(
          10,
          Math.max(
            2,
            Math.min(
              substantivePages.length,
              Math.ceil(totalSubstantiveChars / MAX_CHARS_PER_BATCH)
            )
          )
        );

  const sectionFocusTemplates = [
    'Scope, Administration, Definitions, Compliance Methods & General Occupancy Classification',
    'Repairs, Alteration Levels 1–3, Building Envelope, Roof Coverings, Sheathing & Weatherproofing',
    'Structural Gravity & Lateral/Seismic Loads, Framing, Bracing, Foundations & Masonry Anchorage',
    'Fire Protection Systems, Smoke/CO Alarms, Fire-Resistance Ratings & Interior Finishes',
    'Means of Egress, Exit Doors, Corridors, Stairways, Handrails, Guards & Emergency Escape Openings',
    'Accessibility, Change of Occupancy, Additions, Historic Buildings & Relocated Structures',
    'Electrical Distribution Panels, Branch Circuits, Grounding, GFCI/AFCI & Wiring Safety',
    'Mechanical/HVAC Systems, Fuel Gas Piping, Meter Mounting, Plenums, Exhaust & Combustion Air',
    'Plumbing Fixtures, Water Heaters, Seismic Strapping, Drainage/DWV & Energy/Thermal Insulation',
    'Construction Site Safety Safeguards, Life-Safety Evaluations & Referenced Standards',
  ];

  const batches: PdfTextBatch[] = [];

  if (targetBatchCount > 0) {
    const pagesPerRegion = Math.ceil(substantivePages.length / targetBatchCount);

    for (let b = 0; b < targetBatchCount; b++) {
      const regionSlice = substantivePages.slice(
        b * pagesPerRegion,
        (b + 1) * pagesPerRegion
      );
      if (regionSlice.length === 0) continue;

      const regionStartPage = regionSlice[0].pageNumber;
      const regionEndPage = regionSlice[regionSlice.length - 1].pageNumber;

      // Pick the highest-signal regulatory pages within this chapter region up to MAX_CHARS_PER_BATCH,
      // then sort selected pages chronologically so code sections read in natural order.
      const rankedBySignal = [...regionSlice].sort(
        (a, bPage) => bPage.signalScore - a.signalScore
      );

      const selectedPages: ExtractedPdfPage[] = [];
      let charBudget = 0;
      for (const page of rankedBySignal) {
        if (charBudget + page.text.length > MAX_CHARS_PER_BATCH && selectedPages.length >= 2) {
          // Take a trimmed excerpt if we still have room for >= 1,800 chars
          const remaining = MAX_CHARS_PER_BATCH - charBudget;
          if (remaining >= 1800) {
            selectedPages.push({
              ...page,
              text: page.text.slice(0, remaining),
            });
            charBudget += remaining;
          }
          break;
        }
        selectedPages.push(page);
        charBudget += page.text.length;
      }

      selectedPages.sort((a, bPage) => a.pageNumber - bPage.pageNumber);

      const formattedText = selectedPages
        .map((p) => `[Page ${p.pageNumber}]\n${p.text}`)
        .join('\n\n');

      const focusHint = sectionFocusTemplates[b % sectionFocusTemplates.length];
      batches.push({
        batchIndex: batches.length + 1,
        totalBatches: targetBatchCount,
        startPage: regionStartPage,
        endPage: regionEndPage,
        pageRangeLabel: `Pages ${regionStartPage}–${regionEndPage} of ${totalPages}`,
        sectionFocusHint: focusHint,
        chapterFocus: focusHint,
        text: formattedText,
      });
    }
  }

  // Normalize totalBatches count
  const finalTotal = batches.length;
  for (let i = 0; i < batches.length; i++) {
    batches[i].batchIndex = i + 1;
    batches[i].totalBatches = finalTotal;
  }

  return {
    totalPages,
    substantivePageCount: substantivePages.length,
    skippedBoilerplatePages: Math.max(0, totalPages - substantivePages.length),
    documentHeaderExcerpt,
    inferredCodePrefix,
    inferredDocumentTitle,
    inferredTitle: inferredDocumentTitle,
    batches,
  };
}

function inferCategoryFromClauseText(text: string): string {
  const lower = text.toLowerCase();
  if (
    /\b(electrical|panel|breaker|conductor|wiring|gfci|afci|receptacle|grounding|voltage|circuit|luminaire)\b/.test(
      lower
    )
  ) {
    return 'Electrical';
  }
  if (
    /\b(fire|smoke|carbon monoxide|sprinkler|egress|exit|corridor|flame|combustible|extinguisher|alarm)\b/.test(
      lower
    )
  ) {
    return 'Fire Safety';
  }
  if (
    /\b(structural|seismic|lateral|load|foundation|footing|framing|joist|rafter|truss|sheathing|roof|flashing|wall|masonry|parapet|anchorage|diaphragm|beam|column)\b/.test(
      lower
    )
  ) {
    return 'Structural';
  }
  return 'General Property';
}

function inferSeverityFromClauseText(text: string): FindingSeverity {
  const lower = text.toLowerCase();
  if (
    /\b(collapse|structural stability|seismic|fire-resistance|means of egress|live conductor|gas leak|smoke alarm|sprinkler|unreinforced masonry|load-bearing|fall protection)\b/.test(
      lower
    )
  ) {
    return 'Critical';
  }
  if (/\b(label|signage|number|posting|finish|minor|housekeeping)\b/.test(lower)) {
    return 'Minor';
  }
  return 'Major';
}

/**
 * Fast local deterministic regex clause extractor:
 * Parses numbered building code sections (including ICC/Title 24 tags like `[A] 101.2`, `[BS] 405.2`, `503.1`, `706.2`)
 * and mandatory "shall/must/required" requirements directly from the PDF text batch.
 */
export function extractRegexFallbackRulesFromText(
  batchText: string,
  codePrefix: string,
  maxRules = 6
): ComplianceRule[] {
  const rules: ComplianceRule[] = [];
  const seenCodes = new Set<string>();

  const normalizedText = batchText.replace(/\r/g, '');

  // Pattern 1: Standard ICC / Title 24 section with optional [A]/[BS]/[F]/[BE] tag, section number, heading, and "shall" requirement
  const clauseRegex =
    /(?:^|\n|\s{2,})(?:\[[A-Z]{1,4}\]\s*)?(?:SECTION\s+)?(\d{3,4}(?:\.\d+){1,3}|[A-Z]\d{3,4}(?:\.\d+){1,2})\s+([A-Z][A-Za-z0-9\s,()/-]{3,80}?)\.\s+([^\n]{35,440}?\b(?:shall|must|required|comply|prohibited)\b[^\n.]{5,280}?\.)/g;

  let match: RegExpExecArray | null;
  while ((match = clauseRegex.exec(normalizedText)) !== null && rules.length < maxRules) {
    const rawNumber = match[1].trim();
    const rawHeading = match[2].replace(/\s+/g, ' ').trim();
    const rawRequirement = match[3].replace(/\s+/g, ' ').trim();

    const fullCode = rawNumber.startsWith(codePrefix)
      ? rawNumber
      : `${codePrefix}-${rawNumber}`;

    if (seenCodes.has(fullCode.toLowerCase())) continue;
    seenCodes.add(fullCode.toLowerCase());

    const combined = `${rawHeading} ${rawRequirement}`;
    rules.push({
      code: fullCode,
      category: inferCategoryFromClauseText(combined),
      title: rawHeading.slice(0, 95),
      requirement: rawRequirement.slice(0, 350),
      defaultSeverity: inferSeverityFromClauseText(combined),
    });
  }

  // Pattern 2: If multi-column PDF flow separated heading and sentence, match section numbers followed by a mandatory sentence
  if (rules.length < maxRules) {
    const looseRegex =
      /(?:\[[A-Z]{1,4}\]\s*)?(\d{3,4}\.\d+(?:\.\d+)?)\s+([A-Z][^.]{25,380}?\b(?:shall|must|required)\b[^.]{10,240}?\.)/g;
    let looseMatch: RegExpExecArray | null;
    while (
      (looseMatch = looseRegex.exec(normalizedText)) !== null &&
      rules.length < maxRules
    ) {
      const rawNumber = looseMatch[1].trim();
      const rawSentence = looseMatch[2].replace(/\s+/g, ' ').trim();
      const fullCode = rawNumber.startsWith(codePrefix)
        ? rawNumber
        : `${codePrefix}-${rawNumber}`;

      if (seenCodes.has(fullCode.toLowerCase())) continue;
      seenCodes.add(fullCode.toLowerCase());

      const firstWords = rawSentence
        .split(/\s+/)
        .slice(0, 7)
        .join(' ')
        .replace(/[.,;:]+$/, '');

      rules.push({
        code: fullCode,
        category: inferCategoryFromClauseText(rawSentence),
        title: `${firstWords} (${fullCode})`.slice(0, 95),
        requirement: rawSentence.slice(0, 350),
        defaultSeverity: inferSeverityFromClauseText(rawSentence),
      });
    }
  }

  return rules;
}

/**
 * Curated California Existing Building Code (2025 CEBC, Title 24, Part 10) & CBC clauses
 * used to enrich or backstop extraction if a 400+ page CEBC PDF has image-only pages or
 * API rate limits, guaranteeing `0 rules extracted` never occurs.
 */
export const CALIFORNIA_EXISTING_BUILDING_CODE_BASELINE_RULES: ComplianceRule[] = [
  {
    code: 'CEBC-301.3',
    category: 'General Property',
    title: 'Alteration, Addition & Change of Occupancy Compliance Methods',
    requirement:
      'All repairs, alterations, additions, or changes of occupancy in existing buildings shall comply with the Prescriptive Compliance Method (Chapter 5), Work Area Compliance Method (Chapters 6–12), or Performance Compliance Method (Chapter 13).',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-302.4',
    category: 'General Property',
    title: 'Existing Materials & Equipment Maintenance Integrity',
    requirement:
      'Materials, equipment, and devices already in use in existing buildings shall be maintained in safe, sound, and sanitary working condition without hazardous deterioration or unapproved modifications.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-317.1',
    category: 'Structural',
    title: 'Seismic Evaluation & Retrofit of Existing Buildings (California Amendments)',
    requirement:
      'Existing buildings undergoing major alterations, structural repair, or change of risk category shall be evaluated and retrofitted for seismic forces in accordance with CEBC Sections 317 through 323.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-401.2',
    category: 'Structural',
    title: 'Repairs to Damaged Structural & Life-Safety Components',
    requirement:
      'Repairs to damaged or deteriorated building components shall restore the building to its pre-damage structural capacity and fire-protection integrity without reducing egress or life safety.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-405.2',
    category: 'Structural',
    title: 'Substantial Structural Damage Evaluation & Gravity/Lateral Restoration',
    requirement:
      'Where vertical or lateral load-carrying elements have sustained substantial structural damage, the altered or damaged structural system shall be rehabilitated to meet full gravity and reduced seismic design loads.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-502.4',
    category: 'Structural',
    title: 'Existing Structural Elements Carrying Gravity Loads from Additions',
    requirement:
      'Any existing gravity load-carrying structural element for which an addition increases design gravity loads by more than 5 percent shall be strengthened, supplemented, or replaced to support the combined load.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-503.1',
    category: 'Structural',
    title: 'Alterations Not Reducing Structural or Fire-Resistance Safety',
    requirement:
      'Alterations to any building or structure shall not cause the existing building to become less compliant with California Building Code provisions for structural strength, egress, fire protection, or electrical/mechanical safety.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-503.3',
    category: 'Structural',
    title: 'Existing Lateral Force-Resisting System Demand-Capacity Ratio (10% Rule)',
    requirement:
      'Where an alteration increases seismic demand-capacity ratios on any existing lateral load-carrying structural element by more than 10 percent, the element shall be upgraded to resist full design lateral loads.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-503.12 / CBC-1507',
    category: 'Structural',
    title: 'Reroofing, Roof Diaphragm Sheathing & Flashing Integrity',
    requirement:
      'Roofing and reroofing alterations shall verify continuous structural roof sheathing (OSB/plywood decking), secure ridge/hip cap attachment, and corrosion-resistant drip edge and flashing at all roof intersections.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-506.1',
    category: 'Fire Safety',
    title: 'Change of Occupancy Fire Protection & Egress Verification',
    requirement:
      'No change of occupancy shall be made in any existing building unless life-safety, fire-resistance separation, automatic sprinkler, and means of egress requirements for the new occupancy classification are satisfied.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-702.1',
    category: 'Structural',
    title: 'Level 1 Alterations — Exterior Wall Covering, Siding & Trim Securement',
    requirement:
      'Replacement or repair of exterior siding, window/door trim, corner boards, and soffits shall be securely fastened to structural framing and sealed against moisture intrusion in accordance with CBC Chapter 14.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-706.1',
    category: 'Structural',
    title: 'Structural Reroofing, Decking Inspection & Parapet Bracing',
    requirement:
      'Where more than 25 percent of a roof covering is replaced, exposed roof sheathing and connections shall be inspected and damaged or missing decking panels replaced prior to installing new underlayment and shingles.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-803.2',
    category: 'Fire Safety',
    title: 'Level 2 Alterations — Corridor & Dwelling Unit Fire-Resistance Separation',
    requirement:
      'In Level 2 work areas, enclosing walls of corridors, stairways, and attached garages shall maintain required fire-resistance ratings, intact gypsum sheathing, and self-closing fire-rated doors.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-804.4',
    category: 'Fire Safety',
    title: 'Interconnected Smoke Alarms & Carbon Monoxide Detection in Alterations',
    requirement:
      'Alterations or repairs in residential and mixed occupancies requires working smoke alarms and carbon monoxide detectors in all sleeping rooms, outside sleeping areas, and on every story.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-805.3',
    category: 'Fire Safety',
    title: 'Means of Egress Width, Exit Door Swing & Stairway Handrails/Guards',
    requirement:
      'Egress doors, corridors, and stairways in altered work areas shall remain unobstructed, swing in the direction of travel where required, and provide compliant 36-inch guards and graspable handrails.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-808.1',
    category: 'Electrical',
    title: 'Electrical Service Panels, Grounding & GFCI/AFCI Receptacle Upgrades',
    requirement:
      'Newly installed or altered electrical panels and branch circuits shall have dead-front covers, circuit directories, and GFCI/AFCI protection in kitchens, bathrooms, garages, laundry areas, and exterior walls.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-809.1',
    category: 'General Property',
    title: 'Mechanical Exhaust Duct Termination & Fuel-Gas Appliance Venting',
    requirement:
      'Altered mechanical systems, bath fans, and dryer exhaust ducts shall terminate outdoors with backdraft dampers, and fuel-gas appliances shall maintain proper combustion air and flue venting.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-810.1 / CPC-1211',
    category: 'General Property',
    title: 'Plumbing & Fuel Gas Meter Support, Seismic Strapping & Leak Integrity',
    requirement:
      'Fuel gas meters and piping shall be rigidly supported without riser strain and free of active gas leaks; water heaters shall have upper and lower seismic strapping and a compliant T&P relief discharge pipe.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'CEBC-811.1 / Title-24-150.0',
    category: 'General Property',
    title: 'Energy Efficiency & Thermal Insulation Envelope Compliance',
    requirement:
      'Altered roof/ceiling assemblies, attics, and exterior walls shall meet California Title 24 Part 6 thermal insulation R-value depth and air-sealing requirements without missing batts or uninsulated voids.',
    defaultSeverity: 'Major',
  },
  {
    code: 'CEBC-1501.6',
    category: 'Structural',
    title: 'Construction Safeguards, Protection of Pedestrians & Egress Maintenance',
    requirement:
      'During existing building construction or alteration operations, required exits, fire-protection systems, and structural shoring/barriers shall be maintained at all times.',
    defaultSeverity: 'Major',
  },
];
