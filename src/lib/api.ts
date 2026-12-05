import { getFirebaseIdToken } from './firebase.ts';
import type {
  ComplianceRule,
  FindingRecord,
  FindingSeverity,
  InspectionDetail,
  InspectionStatus,
  InspectionSummary,
  ReviewStatus,
  TranscriptSegment,
} from '../types/inspection.ts';

async function fetchWithAuth(
  url: string,
  options: RequestInit = {},
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const token = await getFirebaseIdToken(false);
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(extraHeaders ?? {}),
    },
  });

  // Automatically retry once with a freshly refreshed ID token on 401
  if (res.status === 401) {
    try {
      const freshToken = await getFirebaseIdToken(true);
      return await fetch(url, {
        ...options,
        headers: {
          Authorization: `Bearer ${freshToken}`,
          ...(extraHeaders ?? {}),
        },
      });
    } catch {
      return res;
    }
  }

  return res;
}

export const MAX_VIDEO_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_VIDEO_UPLOAD_MB = 250;
export const DEFAULT_CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB per chunk

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const serverError =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : null;

    if (res.status === 413) {
      throw new Error(
        serverError ||
          `The selected file exceeds the maximum upload limit (${MAX_VIDEO_UPLOAD_MB} MB for walkthrough videos). Please trim or compress the video and try again.`
      );
    }

    throw new Error(serverError || `Request failed (${res.status})`);
  }

  return data as T;
}

export const MAX_DOC_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_DOC_UPLOAD_MB = 25;

export interface ParsedDocumentResponse {
  checklistTitle: string;
  standardSummary: string;
  rules: ComplianceRule[];
  pageCount?: number | null;
  processedChunks?: number;
}

export interface DocumentExtractionClientProgress {
  phase: 'uploading' | 'inspecting' | 'extracting' | 'merging' | 'completed' | 'failed';
  message: string;
  percent: number;
  pageCount: number | null;
  currentChunk: number;
  totalChunks: number;
  completedSections?: number;
  totalSections?: number;
  extractedRulesCount: number;
  partialRules?: ComplianceRule[];
}

interface DocumentJobPollResponse extends DocumentExtractionClientProgress {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  result: ParsedDocumentResponse | null;
  error: string | null;
  updatedAt?: number;
}

async function uploadDocumentFileChunked(
  file: File,
  onProgress?: (progress: DocumentExtractionClientProgress) => void
): Promise<string> {
  const initRes = await fetchWithAuth(
    '/api/uploads/init',
    {
      method: 'POST',
      body: JSON.stringify({
        purpose: 'document',
        filename: file.name || 'standard.pdf',
        mimeType: file.type || 'application/pdf',
        totalSize: file.size,
      }),
    },
    { 'Content-Type': 'application/json' }
  );

  const initData = await parseJsonResponse<{
    uploadId: string;
    chunkSizeBytes?: number;
  }>(initRes);

  const uploadId = initData.uploadId;
  const chunkSize = initData.chunkSizeBytes || DEFAULT_CHUNK_SIZE_BYTES;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  for (let index = 0; index < totalChunks; index++) {
    const start = index * chunkSize;
    const end = Math.min(start + chunkSize, file.size);
    const chunkBlob = file.slice(start, end);

    const chunkRes = await fetchWithAuth(
      `/api/uploads/${encodeURIComponent(uploadId)}/chunk?index=${index}`,
      {
        method: 'POST',
        body: chunkBlob,
      },
      {
        'Content-Type': 'application/octet-stream',
        'X-Chunk-Index': String(index),
      }
    );

    await parseJsonResponse<{ receivedBytes: number; complete: boolean }>(chunkRes);

    const uploadRatio = end / file.size;
    const sentMb = (end / (1024 * 1024)).toFixed(1);
    const totalMb = (file.size / (1024 * 1024)).toFixed(1);
    onProgress?.({
      phase: 'uploading',
      message: `Uploading "${file.name}" (${sentMb} / ${totalMb} MB)...`,
      percent: Math.min(12, Math.max(2, Math.round(uploadRatio * 12))),
      pageCount: null,
      currentChunk: 0,
      totalChunks: 1,
      completedSections: 0,
      totalSections: 1,
      extractedRulesCount: 0,
      partialRules: [],
    });
  }

  return uploadId;
}

export async function analyzeComplianceDocumentFile(
  file: File,
  onProgress?: (progress: DocumentExtractionClientProgress) => void
): Promise<ParsedDocumentResponse> {
  if (file.size <= 0) {
    throw new Error('The selected document is empty (0 bytes).');
  }
  if (file.size > MAX_DOC_UPLOAD_BYTES) {
    const fileMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Document file size (${fileMb} MB) exceeds the ${MAX_DOC_UPLOAD_MB} MB maximum limit. Please upload a PDF, DOCX, or TXT file under ${MAX_DOC_UPLOAD_MB} MB.`
    );
  }

  const fileMb = (file.size / (1024 * 1024)).toFixed(1);
  onProgress?.({
    phase: 'uploading',
    message: `Uploading "${file.name}" (${fileMb} MB)...`,
    percent: 4,
    pageCount: null,
    currentChunk: 0,
    totalChunks: 1,
    completedSections: 0,
    totalSections: 1,
    extractedRulesCount: 0,
    partialRules: [],
  });

  let startRes: Response;
  if (file.size > DEFAULT_CHUNK_SIZE_BYTES) {
    const uploadId = await uploadDocumentFileChunked(file, onProgress);
    startRes = await fetchWithAuth(
      '/api/analyze-document/jobs',
      {
        method: 'POST',
        body: JSON.stringify({ uploadId }),
      },
      { 'Content-Type': 'application/json' }
    );
  } else {
    const formData = new FormData();
    formData.append('document', file);
    startRes = await fetchWithAuth('/api/analyze-document/jobs', {
      method: 'POST',
      body: formData,
    });
  }

  const initialJob = await parseJsonResponse<DocumentJobPollResponse>(startRes);
  let latestPartialRules: ComplianceRule[] = initialJob.partialRules ?? [];
  let latestPageCount: number | null = initialJob.pageCount ?? null;
  let latestCompletedSections: number =
    initialJob.completedSections ?? initialJob.currentChunk ?? 0;

  onProgress?.({
    phase: initialJob.phase,
    message: initialJob.message,
    percent: initialJob.percent,
    pageCount: initialJob.pageCount,
    currentChunk: initialJob.currentChunk,
    totalChunks: initialJob.totalChunks,
    completedSections: initialJob.completedSections ?? initialJob.currentChunk,
    totalSections: initialJob.totalSections ?? initialJob.totalChunks,
    extractedRulesCount: initialJob.extractedRulesCount,
    partialRules: latestPartialRules,
  });

  if (initialJob.status === 'completed' && initialJob.result) {
    return initialJob.result;
  }
  if (initialJob.status === 'failed') {
    if (latestPartialRules.length > 0) {
      const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
      return {
        checklistTitle: fallbackTitle,
        standardSummary: `Extracted ${latestPartialRules.length} actionable compliance rules from "${file.name}".`,
        rules: latestPartialRules,
        pageCount: latestPageCount,
        processedChunks: latestCompletedSections || 1,
      };
    }
    throw new Error(initialJob.error || 'Failed to extract compliance rules.');
  }

  const jobId = initialJob.jobId;
  const maxTotalDurationMs = 360_000; // 6 minutes absolute cap
  const maxIdleWithoutHeartbeatMs = 75_000; // 75 seconds if server stops sending heartbeats
  const pollStart = Date.now();
  let lastHeartbeatAt = Date.now();
  let lastServerUpdatedAt = initialJob.updatedAt ?? 0;
  let lastPercent = initialJob.percent;
  let lastRulesCount = initialJob.extractedRulesCount;
  let consecutivePollErrors = 0;

  while (
    Date.now() - pollStart < maxTotalDurationMs &&
    Date.now() - lastHeartbeatAt < maxIdleWithoutHeartbeatMs
  ) {
    await new Promise((r) => setTimeout(r, 850));

    let jobState: DocumentJobPollResponse;
    try {
      const pollRes = await fetchWithAuth(
        `/api/analyze-document/jobs/${encodeURIComponent(jobId)}`
      );
      jobState = await parseJsonResponse<DocumentJobPollResponse>(pollRes);
      consecutivePollErrors = 0;
    } catch (pollErr) {
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 4) {
        if (latestPartialRules.length > 0) {
          const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
          return {
            checklistTitle: fallbackTitle,
            standardSummary: `Extracted ${latestPartialRules.length} actionable compliance rules from "${file.name}".`,
            rules: latestPartialRules,
            pageCount: latestPageCount,
            processedChunks: latestCompletedSections || 1,
          };
        }
        throw pollErr;
      }
      continue;
    }

    if (
      (jobState.updatedAt && jobState.updatedAt > lastServerUpdatedAt) ||
      jobState.percent !== lastPercent ||
      jobState.extractedRulesCount !== lastRulesCount
    ) {
      lastHeartbeatAt = Date.now();
      lastServerUpdatedAt = jobState.updatedAt ?? Date.now();
      lastPercent = jobState.percent;
      lastRulesCount = jobState.extractedRulesCount;
    }

    if (jobState.partialRules && jobState.partialRules.length > 0) {
      latestPartialRules = jobState.partialRules;
    }
    if (jobState.pageCount) {
      latestPageCount = jobState.pageCount;
    }
    if (jobState.completedSections) {
      latestCompletedSections = jobState.completedSections;
    }

    onProgress?.({
      phase: jobState.phase,
      message: jobState.message,
      percent: jobState.percent,
      pageCount: jobState.pageCount,
      currentChunk: jobState.currentChunk,
      totalChunks: jobState.totalChunks,
      completedSections: jobState.completedSections ?? jobState.currentChunk,
      totalSections: jobState.totalSections ?? jobState.totalChunks,
      extractedRulesCount: jobState.extractedRulesCount,
      partialRules: latestPartialRules,
    });

    if (jobState.status === 'completed' && jobState.result) {
      return jobState.result;
    }

    if (jobState.status === 'failed') {
      if (latestPartialRules.length > 0) {
        const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
        return {
          checklistTitle: fallbackTitle,
          standardSummary: `Extracted ${latestPartialRules.length} actionable compliance rules from "${file.name}".`,
          rules: latestPartialRules,
          pageCount: latestPageCount,
          processedChunks: latestCompletedSections || 1,
        };
      }
      throw new Error(
        jobState.error ||
          `Failed to extract compliance rules from "${file.name}". Please retry or upload a smaller code section.`
      );
    }
  }

  // If polling ever hits the wall-clock limit after some sections have already extracted rules, return them cleanly
  if (latestPartialRules.length > 0) {
    const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
    return {
      checklistTitle: fallbackTitle,
      standardSummary: `Extracted ${latestPartialRules.length} actionable compliance rules from ${
        latestPageCount ? `${latestPageCount} pages of ` : ''
      }"${file.name}".`,
      rules: latestPartialRules,
      pageCount: latestPageCount,
      processedChunks: latestCompletedSections || 1,
    };
  }

  throw new Error(
    `Extraction timed out while analyzing "${file.name}". Click Retry Extraction to try again.`
  );
}

export async function transcribeAudioFile(
  file: File
): Promise<{ fullText: string; segments: TranscriptSegment[] }> {
  const formData = new FormData();
  formData.append('audio', file);

  const res = await fetchWithAuth('/api/transcribe-audio', {
    method: 'POST',
    body: formData,
  });

  return parseJsonResponse<{ fullText: string; segments: TranscriptSegment[] }>(res);
}

export async function loadSampleWalkthrough(
  inspectorName?: string,
  inspectionDate?: string
): Promise<InspectionDetail> {
  const res = await fetchWithAuth(
    '/api/inspections/sample',
    {
      method: 'POST',
      body: JSON.stringify({ inspectorName, inspectionDate }),
    },
    { 'Content-Type': 'application/json' }
  );

  return parseJsonResponse<InspectionDetail>(res);
}

export interface WalkthroughUploadProgress {
  phase: 'initializing' | 'uploading' | 'analyzing';
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  chunkIndex: number;
  totalChunks: number;
}

export async function uploadWalkthroughVideoChunked(
  file: File,
  onProgress?: (progress: WalkthroughUploadProgress) => void
): Promise<string> {
  if (file.size <= 0) {
    throw new Error('The selected video file is empty (0 bytes).');
  }

  if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
    const fileMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Video file size (${fileMb} MB) exceeds the ${MAX_VIDEO_UPLOAD_MB} MB maximum limit. Please trim or compress the walkthrough video and try again.`
    );
  }

  onProgress?.({
    phase: 'initializing',
    uploadedBytes: 0,
    totalBytes: file.size,
    percent: 0,
    chunkIndex: 0,
    totalChunks: Math.max(1, Math.ceil(file.size / DEFAULT_CHUNK_SIZE_BYTES)),
  });

  const initRes = await fetchWithAuth(
    '/api/uploads/init',
    {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name || 'walkthrough.mp4',
        mimeType: file.type || 'video/mp4',
        totalSize: file.size,
      }),
    },
    { 'Content-Type': 'application/json' }
  );

  const initData = await parseJsonResponse<{
    uploadId: string;
    chunkSizeBytes?: number;
  }>(initRes);

  const uploadId = initData.uploadId;
  const chunkSize = initData.chunkSizeBytes || DEFAULT_CHUNK_SIZE_BYTES;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  try {
    for (let index = 0; index < totalChunks; index++) {
      const start = index * chunkSize;
      const end = Math.min(start + chunkSize, file.size);
      const chunkBlob = file.slice(start, end);

      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const chunkRes = await fetchWithAuth(
            `/api/uploads/${encodeURIComponent(uploadId)}/chunk?index=${index}`,
            {
              method: 'POST',
              body: chunkBlob,
            },
            {
              'Content-Type': 'application/octet-stream',
              'X-Chunk-Index': String(index),
            }
          );

          await parseJsonResponse<{
            receivedBytes: number;
            complete: boolean;
          }>(chunkRes);

          lastErr = null;
          break;
        } catch (err) {
          lastErr =
            err instanceof Error ? err : new Error('Failed to upload video chunk.');
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
      }

      if (lastErr) {
        throw lastErr;
      }

      const uploadedBytes = end;
      const percent = Math.min(100, Math.round((uploadedBytes / file.size) * 100));
      onProgress?.({
        phase: 'uploading',
        uploadedBytes,
        totalBytes: file.size,
        percent,
        chunkIndex: index + 1,
        totalChunks,
      });
    }

    return uploadId;
  } catch (err) {
    fetchWithAuth(`/api/uploads/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
    }).catch(() => {});
    throw err;
  }
}

export async function submitWalkthroughAnalysis(
  params: {
    videoFile: File;
    projectName: string;
    siteLocation: string;
    inspectorName: string;
    inspectionDate: string;
    category: string;
    checklistTitle: string;
    complianceRules: ComplianceRule[];
    liveTranscript?: string;
  },
  onProgress?: (progress: WalkthroughUploadProgress) => void
): Promise<InspectionDetail> {
  const uploadId = await uploadWalkthroughVideoChunked(params.videoFile, onProgress);

  onProgress?.({
    phase: 'analyzing',
    uploadedBytes: params.videoFile.size,
    totalBytes: params.videoFile.size,
    percent: 100,
    chunkIndex: 1,
    totalChunks: 1,
  });

  const res = await fetchWithAuth(
    '/api/inspections/analyze-walkthrough',
    {
      method: 'POST',
      body: JSON.stringify({
        uploadId,
        projectName: params.projectName,
        siteLocation: params.siteLocation,
        inspectorName: params.inspectorName,
        inspectionDate: params.inspectionDate,
        category: params.category,
        checklistTitle: params.checklistTitle,
        complianceRules: params.complianceRules,
        liveTranscript: params.liveTranscript,
      }),
    },
    { 'Content-Type': 'application/json' }
  );

  return parseJsonResponse<InspectionDetail>(res);
}

export async function fetchInspections(): Promise<InspectionSummary[]> {
  const res = await fetchWithAuth('/api/inspections');
  return parseJsonResponse<InspectionSummary[]>(res);
}

export async function fetchInspectionById(id: number): Promise<InspectionDetail> {
  const res = await fetchWithAuth(`/api/inspections/${id}`);
  return parseJsonResponse<InspectionDetail>(res);
}

export async function updateInspection(
  id: number,
  updates: Partial<{
    status: InspectionStatus;
    sheetUrl: string;
    docUrl: string;
    projectName: string;
    siteLocation: string;
  }>
) {
  const res = await fetchWithAuth(
    `/api/inspections/${id}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    },
    { 'Content-Type': 'application/json' }
  );
  return parseJsonResponse(res);
}

export async function deleteInspection(id: number): Promise<{ deleted: boolean }> {
  const res = await fetchWithAuth(`/api/inspections/${id}`, {
    method: 'DELETE',
  });
  return parseJsonResponse<{ deleted: boolean }>(res);
}

export async function createManualFinding(
  inspectionId: number,
  payload: {
    timestamp: string;
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    inspectorNotes: string;
    thumbnailDataUrl?: string | null;
  }
): Promise<{ finding: FindingRecord; complianceScore: number }> {
  const res = await fetchWithAuth(
    `/api/inspections/${inspectionId}/findings`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { 'Content-Type': 'application/json' }
  );
  return parseJsonResponse<{ finding: FindingRecord; complianceScore: number }>(res);
}

export async function updateFinding(
  findingId: number,
  updates: Partial<{
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    reviewStatus: ReviewStatus;
    inspectorNotes: string;
    thumbnailDataUrl: string | null;
  }>
): Promise<{ finding: FindingRecord; complianceScore: number }> {
  const res = await fetchWithAuth(
    `/api/findings/${findingId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    },
    { 'Content-Type': 'application/json' }
  );
  return parseJsonResponse<{ finding: FindingRecord; complianceScore: number }>(res);
}

export async function deleteFinding(
  findingId: number
): Promise<{ deleted: boolean; complianceScore: number }> {
  const res = await fetchWithAuth(`/api/findings/${findingId}`, {
    method: 'DELETE',
  });
  return parseJsonResponse<{ deleted: boolean; complianceScore: number }>(res);
}

export async function normalizeInspectionToEnglish(
  inspectionId: number
): Promise<InspectionDetail> {
  const res = await fetchWithAuth(
    `/api/inspections/${inspectionId}/normalize-english`,
    {
      method: 'POST',
    }
  );
  return parseJsonResponse<InspectionDetail>(res);
}
