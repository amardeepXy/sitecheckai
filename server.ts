import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { WebSocketServer, type WebSocket } from 'ws';
import { Modality, type LiveServerMessage } from '@google/genai';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  analyzeComplianceDocument,
  analyzeWalkthroughVideo,
  getLiveAiClient,
  transcribeAudioBuffer,
  translateInspectionTranscriptToEnglish,
  type ParsedComplianceDocument,
} from './src/lib/gemini.ts';
import { buildSampleWalkthrough } from './src/data/sampleWalkthrough.ts';
import {
  createInspectionWithFindings,
  createManualFindingRecord,
  deleteFindingRecord,
  deleteInspectionRecord,
  getFindingThumbnailById,
  getInspectionWithFindings,
  listInspectionsByUser,
  updateFindingRecord,
  updateInspectionRecord,
  updateInspectionTranscriptAndQuotes,
} from './src/db/repository.ts';
import type {
  ComplianceRule,
  FindingSeverity,
  InspectionCategory,
  InspectionStatus,
  ReviewStatus,
} from './src/types/inspection.ts';

const PORT = 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Signing key for short-lived authenticated media & thumbnail URLs
const MEDIA_SIGNING_KEY =
  process.env.MEDIA_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function createSignedMediaUrl(videoPath: string | null, userId: number): string | null {
  if (!videoPath) return null;
  const filename = path.basename(videoPath);
  const exp = Date.now() + 6 * 60 * 60 * 1000;
  const payload = `${filename}:${userId}:${exp}`;
  const sig = crypto
    .createHmac('sha256', MEDIA_SIGNING_KEY)
    .update(payload)
    .digest('hex');
  return `/api/media/${encodeURIComponent(filename)}?uid=${userId}&exp=${exp}&sig=${sig}`;
}

function verifyMediaSignature(
  filename: string,
  uidRaw: string | undefined,
  expRaw: string | undefined,
  sigRaw: string | undefined
): boolean {
  if (!uidRaw || !expRaw || !sigRaw) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const payload = `${filename}:${uidRaw}:${expRaw}`;
  const expected = crypto
    .createHmac('sha256', MEDIA_SIGNING_KEY)
    .update(payload)
    .digest('hex');
  const sigBuf = Buffer.from(sigRaw, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function getPublicOrigin(req: express.Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && configured.startsWith('https://')) {
    return configured;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string'
      ? forwardedProto.split(',')[0].trim()
      : req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${Array.isArray(host) ? host[0] : host}`;
}

function createSignedThumbnailUrl(
  req: express.Request,
  findingId: number,
  hasThumbnail: boolean
): string | null {
  if (!hasThumbnail) return null;
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const payload = `thumb:${findingId}:${exp}`;
  const sig = crypto
    .createHmac('sha256', MEDIA_SIGNING_KEY)
    .update(payload)
    .digest('hex');
  return `${getPublicOrigin(req)}/api/findings/${findingId}/thumbnail?exp=${exp}&sig=${sig}`;
}

function verifyThumbnailSignature(
  findingId: number,
  expRaw: string | undefined,
  sigRaw: string | undefined
): boolean {
  if (!expRaw || !sigRaw) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const payload = `thumb:${findingId}:${expRaw}`;
  const expected = crypto
    .createHmac('sha256', MEDIA_SIGNING_KEY)
    .update(payload)
    .digest('hex');
  const sigBuf = Buffer.from(sigRaw, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function validateThumbnailDataUrl(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  if (
    !/^data:image\/(jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/.test(value) ||
    value.length > 900_000
  ) {
    throw new Error('Thumbnail image must be a valid JPEG or PNG under 650 KB.');
  }
  return value;
}

function resolveConfinedUploadPath(filename: string): string | null {
  const safeBase = path.basename(filename);
  if (!safeBase || safeBase !== filename) return null;
  const resolved = path.resolve(UPLOADS_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/mpeg',
]);

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/octet-stream',
]);

const MAX_VIDEO_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
const MAX_VIDEO_UPLOAD_MB = Math.round(MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024));
const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB raw binary chunks (well below 32 MB proxy limits)
const MAX_DOC_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const ALLOWED_DOC_EXTENSIONS = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.docx',
  '.xlsx',
  '.pptx',
]);

interface ChunkedUploadSession {
  uploadId: string;
  userId: number;
  purpose: 'video' | 'document';
  originalName: string;
  mimeType: string;
  storedFilename: string;
  filePath: string;
  expectedSize: number;
  receivedBytes: number;
  nextChunkIndex: number;
  createdAt: number;
  lastActivityAt: number;
  consuming: boolean;
}

interface DocumentAnalysisJob {
  jobId: string;
  userId: number;
  originalName: string;
  status: 'running' | 'completed' | 'failed';
  phase: 'uploading' | 'inspecting' | 'extracting' | 'merging' | 'completed' | 'failed';
  message: string;
  percent: number;
  pageCount: number | null;
  currentChunk: number;
  totalChunks: number;
  completedSections: number;
  totalSections: number;
  extractedRulesCount: number;
  partialRules: ComplianceRule[];
  result: ParsedComplianceDocument | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

const activeUploadSessions = new Map<string, ChunkedUploadSession>();
const activeDocJobs = new Map<string, DocumentAnalysisJob>();
const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const DOC_JOB_TTL_MS = 30 * 60 * 1000; // 30 minutes

// Periodically clean up abandoned incomplete uploads and finished doc jobs
const uploadCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of activeUploadSessions.entries()) {
    if (!session.consuming && now - session.lastActivityAt > UPLOAD_SESSION_TTL_MS) {
      activeUploadSessions.delete(id);
      fsp.unlink(session.filePath).catch(() => {});
    }
  }
  for (const [jobId, job] of activeDocJobs.entries()) {
    if (now - job.updatedAt > DOC_JOB_TTL_MS) {
      activeDocJobs.delete(jobId);
    }
  }
}, 15 * 60 * 1000);
uploadCleanupTimer.unref?.();

function formatBytesToMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveVideoMimeType(filename: string, providedMime?: string): string {
  const cleanMime = (providedMime || '').split(';')[0].trim().toLowerCase();
  if (cleanMime && (ALLOWED_VIDEO_MIMES.has(cleanMime) || cleanMime.startsWith('video/'))) {
    return cleanMime;
  }
  const ext = path.extname(filename || '').toLowerCase();
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mkv') return 'video/x-matroska';
  return 'video/mp4';
}

function resolveDocMimeType(filename: string, providedMime?: string): string {
  const cleanMime = (providedMime || '').split(';')[0].trim().toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  if (cleanMime && cleanMime !== 'application/octet-stream' && ALLOWED_DOC_MIMES.has(cleanMime)) {
    return cleanMime;
  }
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (ext === '.xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (ext === '.pptx') {
    return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
  if (ext === '.csv') return 'text/csv';
  if (ext === '.md') return 'text/markdown';
  return 'text/plain';
}

function isSupportedVideoFile(filename: string, providedMime?: string): boolean {
  const cleanMime = (providedMime || '').split(';')[0].trim().toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  return (
    ALLOWED_VIDEO_MIMES.has(cleanMime) ||
    cleanMime.startsWith('video/') ||
    ALLOWED_VIDEO_EXTENSIONS.has(ext)
  );
}

function isSupportedDocFile(filename: string, providedMime?: string): boolean {
  const cleanMime = (providedMime || '').split(';')[0].trim().toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  return ALLOWED_DOC_EXTENSIONS.has(ext) || ALLOWED_DOC_MIMES.has(cleanMime);
}

const videoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const safeExt = ALLOWED_VIDEO_EXTENSIONS.has(ext) ? ext : '.webm';
    cb(null, `walkthrough-${Date.now()}-${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadVideo = multer({
  storage: videoStorage,
  limits: { fileSize: MAX_VIDEO_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (isSupportedVideoFile(file.originalname, file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported video format. Please upload MP4, MOV, or WebM video files.'));
    }
  },
});

const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOC_UPLOAD_BYTES },
});

const VALID_CATEGORIES = new Set<InspectionCategory>([
  'Electrical',
  'Fire Safety',
  'Structural',
  'General Property',
]);

const VALID_SEVERITIES = new Set<FindingSeverity>([
  'Critical',
  'Major',
  'Minor',
  'Compliant',
]);

const VALID_REVIEW_STATUSES = new Set<ReviewStatus>([
  'Pending',
  'Verified',
  'Dismissed',
]);

const VALID_INSPECTION_STATUSES = new Set<InspectionStatus>([
  'Draft',
  'In Review',
  'Completed',
]);

function extractApiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) {
    const msg = error.message || fallback;
    if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
      return 'Gemini API key error. Please verify your API key in Settings > Secrets.';
    }
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
      return 'Gemini API quota reached for the current key. Upgrading to a paid tier increases your quota—you can select a billing-enabled API key in the Settings > Secrets panel.';
    }
    if (msg.includes('413') || msg.toLowerCase().includes('payload too large') || msg.toLowerCase().includes('request entity too large')) {
      return `The uploaded file exceeds the size limit (max ${MAX_VIDEO_UPLOAD_MB} MB for walkthrough videos). Try trimming or compressing the video and retrying.`;
    }
    return msg;
  }
  return fallback;
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  // Allow sufficient time for large video uploads and Gemini Files API video processing
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 65 * 1000;

  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      uploadLimits: {
        maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        maxDocBytes: MAX_DOC_UPLOAD_BYTES,
      },
    });
  });

  // --- Compliance Document Analysis (`gemini-4-hydrogen`) ---
  // 1) Asynchronous progress-polled job endpoint for large 400+ page PDFs (up to 25 MB)
  app.post(
    '/api/analyze-document/jobs',
    requireAuth,
    (req, res, next) => {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('multipart/form-data')) {
        return uploadMemory.single('document')(req, res, next);
      }
      return next();
    },
    async (req: AuthRequest, res) => {
      try {
        if (!req.dbUser) {
          return res.status(401).json({ error: 'User session missing.' });
        }

        let docBuffer: Buffer | null = null;
        let originalName = 'standard.pdf';
        let inferredMime = 'application/pdf';
        let cleanupFilePath: string | null = null;

        const uploadId =
          typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';

        if (uploadId) {
          const session = activeUploadSessions.get(uploadId);
          if (!session || session.userId !== req.dbUser.id) {
            return res.status(404).json({
              error: 'Document upload session not found or expired. Please try uploading again.',
            });
          }
          if (session.receivedBytes < session.expectedSize) {
            return res.status(400).json({
              error: 'Document upload is incomplete. Please try uploading again.',
            });
          }
          session.consuming = true;
          activeUploadSessions.delete(uploadId);
          docBuffer = await fsp.readFile(session.filePath);
          originalName = session.originalName;
          inferredMime = session.mimeType;
          cleanupFilePath = session.filePath;
        } else if (req.file) {
          docBuffer = req.file.buffer;
          originalName = req.file.originalname;
          inferredMime = resolveDocMimeType(req.file.originalname, req.file.mimetype);
        }

        if (cleanupFilePath) {
          await fsp.unlink(cleanupFilePath).catch(() => {});
        }

        if (!docBuffer || docBuffer.length === 0) {
          return res.status(400).json({
            error: 'Please upload a valid compliance document file.',
          });
        }

        if (!isSupportedDocFile(originalName, inferredMime)) {
          return res.status(400).json({
            error: 'Unsupported document format. Upload PDF, DOCX, XLSX, PPTX, TXT, or CSV.',
          });
        }

        const jobId = crypto.randomUUID();
        const job: DocumentAnalysisJob = {
          jobId,
          userId: req.dbUser.id,
          originalName,
          status: 'running',
          phase: 'inspecting',
          message: `Inspecting "${originalName}" (${formatBytesToMb(docBuffer.length)})...`,
          percent: 6,
          pageCount: null,
          currentChunk: 0,
          totalChunks: 1,
          completedSections: 0,
          totalSections: 1,
          extractedRulesCount: 0,
          partialRules: [],
          result: null,
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        activeDocJobs.set(jobId, job);

        // Execute extraction asynchronously and update job progress live with a 2s heartbeat
        const bufferToProcess = docBuffer;
        void (async () => {
          const heartbeat = setInterval(() => {
            if (job.status === 'running') {
              job.updatedAt = Date.now();
            }
          }, 2000);
          heartbeat.unref?.();

          try {
            const parsed = await analyzeComplianceDocument(
              bufferToProcess,
              inferredMime,
              originalName,
              (progress) => {
                job.phase = progress.phase;
                job.message = progress.message;
                job.percent = progress.percent;
                job.pageCount = progress.pageCount;
                job.currentChunk = progress.currentChunk;
                job.totalChunks = progress.totalChunks;
                job.completedSections = progress.completedSections ?? progress.currentChunk;
                job.totalSections = progress.totalSections ?? progress.totalChunks;
                job.extractedRulesCount = progress.extractedRulesCount;
                if (progress.partialRules && progress.partialRules.length > 0) {
                  job.partialRules = progress.partialRules;
                }
                job.updatedAt = Date.now();
              }
            );
            job.status = 'completed';
            job.phase = 'completed';
            job.percent = 100;
            job.result = parsed;
            job.partialRules = parsed.rules;
            job.extractedRulesCount = parsed.rules.length;
            job.completedSections = parsed.processedChunks ?? job.totalSections;
            job.pageCount = parsed.pageCount ?? job.pageCount;
            job.message = `Extracted ${parsed.rules.length} compliance rules from "${originalName}".`;
            job.updatedAt = Date.now();
          } catch (err) {
            console.error('Async document extraction job warning/error:', err);
            // Never return 0 rules if partial sections already succeeded
            if (job.partialRules.length > 0) {
              const fallbackTitle = originalName.replace(/\.[^.]+$/, '');
              const partialParsed: ParsedComplianceDocument = {
                checklistTitle: fallbackTitle,
                standardSummary: `Extracted ${job.partialRules.length} actionable compliance rules from ${
                  job.pageCount ? `${job.pageCount} pages of ` : ''
                }${fallbackTitle}.`,
                rules: job.partialRules,
                pageCount: job.pageCount,
                processedChunks: job.completedSections || 1,
              };
              job.status = 'completed';
              job.phase = 'completed';
              job.percent = 100;
              job.result = partialParsed;
              job.extractedRulesCount = job.partialRules.length;
              job.message = `Extracted ${job.partialRules.length} compliance rules from "${originalName}".`;
              job.updatedAt = Date.now();
            } else {
              job.status = 'failed';
              job.phase = 'failed';
              job.error = extractApiErrorMessage(
                err,
                `Failed to extract rules from "${originalName}".`
              );
              job.message = job.error;
              job.updatedAt = Date.now();
            }
          } finally {
            clearInterval(heartbeat);
          }
        })();

        res.status(202).json(job);
      } catch (error) {
        console.error('Document job creation error:', error);
        res.status(500).json({
          error: extractApiErrorMessage(
            error,
            'Failed to start compliance document analysis.'
          ),
        });
      }
    }
  );

  app.get('/api/analyze-document/jobs/:jobId', requireAuth, (req: AuthRequest, res) => {
    if (!req.dbUser) {
      return res.status(401).json({ error: 'User session missing.' });
    }
    const jobId = String(req.params.jobId || '').trim();
    const job = activeDocJobs.get(jobId);
    if (!job || job.userId !== req.dbUser.id) {
      return res.status(404).json({
        error: 'Document extraction job not found or expired.',
      });
    }
    res.json(job);
  });

  // 2) Synchronous fallback endpoint (`/api/analyze-document`)
  app.post(
    '/api/analyze-document',
    requireAuth,
    uploadMemory.single('document'),
    async (req: AuthRequest, res) => {
      try {
        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'Please upload a compliance document file.' });
        }

        const inferredMime = resolveDocMimeType(file.originalname, file.mimetype);

        if (!isSupportedDocFile(file.originalname, inferredMime)) {
          return res.status(400).json({
            error: 'Unsupported document format. Upload PDF, DOCX, XLSX, PPTX, TXT, or CSV.',
          });
        }

        const parsed = await analyzeComplianceDocument(
          file.buffer,
          inferredMime,
          file.originalname
        );

        res.json(parsed);
      } catch (error) {
        console.error('Document analysis error:', error);
        res.status(500).json({
          error: extractApiErrorMessage(error, 'Failed to analyze compliance document.'),
        });
      }
    }
  );

  // --- Pre-recorded Audio Transcription (`gemini-3.5-transcribe`) ---
  app.post(
    '/api/transcribe-audio',
    requireAuth,
    uploadMemory.single('audio'),
    async (req: AuthRequest, res) => {
      try {
        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'Please provide an audio file to transcribe.' });
        }
        const mimeType = file.mimetype || 'audio/webm';
        const result = await transcribeAudioBuffer(file.buffer, mimeType);
        res.json(result);
      } catch (error) {
        console.error('Audio transcription error:', error);
        res.status(500).json({
          error: extractApiErrorMessage(error, 'Failed to transcribe audio.'),
        });
      }
    }
  );

  // --- Load Sample Walkthrough for Instant E2E SQL + Workspace Testing ---
  app.post('/api/inspections/sample', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.dbUser) {
        return res.status(401).json({ error: 'User session missing.' });
      }
      const inspectorName =
        String(req.body?.inspectorName ?? '').trim() ||
        req.dbUser.displayName ||
        req.dbUser.email;
      const clientDate =
        typeof req.body?.inspectionDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(req.body.inspectionDate.trim())
          ? req.body.inspectionDate.trim()
          : undefined;

      const existing = await listInspectionsByUser(req.dbUser.id);
      const sampleCount = existing.filter((item) =>
        item.videoFilename?.startsWith('sample-')
      ).length;

      const sample = buildSampleWalkthrough(inspectorName, {
        scenarioIndex: sampleCount,
        inspectionDate: clientDate,
      });

      const created = await createInspectionWithFindings(
        {
          userId: req.dbUser.id,
          projectName: sample.projectName,
          siteLocation: sample.siteLocation,
          inspectorName: sample.inspectorName,
          inspectionDate: sample.inspectionDate,
          category: sample.category,
          checklistTitle: sample.checklistTitle,
          complianceRules: sample.complianceRules,
          videoFilename: sample.videoFilename,
          videoMimeType: null,
          videoPath: null,
          transcript: sample.transcript,
          findings: sample.findings,
        },
        () => null,
        (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
      );

      res.status(201).json(created);
    } catch (error) {
      console.error('Failed to load sample walkthrough:', error);
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to create sample walkthrough.'),
      });
    }
  });

  // --- Chunked / Resumable Video Upload Endpoints (Prevents HTTP 413 on large 45-250 MB videos) ---
  app.post('/api/uploads/init', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (!req.dbUser) {
        return res.status(401).json({ error: 'User session missing.' });
      }

      const purpose: 'video' | 'document' =
        req.body?.purpose === 'document' ? 'document' : 'video';
      const defaultName = purpose === 'document' ? 'standard.pdf' : 'walkthrough.mp4';
      const filename =
        String(req.body?.filename ?? defaultName).trim() || defaultName;
      const rawMime = String(req.body?.mimeType ?? '').trim();
      const totalSize = Number(req.body?.totalSize ?? 0);

      if (!Number.isFinite(totalSize) || totalSize <= 0) {
        return res.status(400).json({ error: 'Invalid file size (0 bytes).' });
      }

      const maxAllowedBytes =
        purpose === 'document' ? MAX_DOC_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES;
      const maxAllowedMb = Math.round(maxAllowedBytes / (1024 * 1024));

      if (totalSize > maxAllowedBytes) {
        return res.status(413).json({
          error: `${
            purpose === 'document' ? 'Document' : 'Video'
          } file size (${formatBytesToMb(totalSize)}) exceeds the ${maxAllowedMb} MB maximum allowed size.`,
          maxBytes: maxAllowedBytes,
        });
      }

      if (purpose === 'document') {
        if (!isSupportedDocFile(filename, rawMime)) {
          return res.status(400).json({
            error: 'Unsupported document format. Upload PDF, DOCX, XLSX, PPTX, TXT, or CSV.',
          });
        }
      } else if (!isSupportedVideoFile(filename, rawMime)) {
        return res.status(400).json({
          error: 'Unsupported video format. Please upload MP4, MOV, or WebM video files.',
        });
      }

      const ext = path
        .extname(filename)
        .toLowerCase()
        .replace(/[^a-z0-9.]/g, '');
      const safeExt =
        purpose === 'document'
          ? ALLOWED_DOC_EXTENSIONS.has(ext)
            ? ext
            : '.pdf'
          : ALLOWED_VIDEO_EXTENSIONS.has(ext)
          ? ext
          : '.mp4';
      const uploadId = crypto.randomUUID();
      const prefix = purpose === 'document' ? 'doc' : 'walkthrough';
      const storedFilename = `${prefix}-${Date.now()}-${uploadId}${safeExt}`;
      const filePath = path.resolve(UPLOADS_DIR, storedFilename);

      if (!filePath.startsWith(UPLOADS_DIR + path.sep)) {
        return res.status(400).json({ error: 'Invalid upload destination path.' });
      }

      await fsp.writeFile(filePath, Buffer.alloc(0));

      const session: ChunkedUploadSession = {
        uploadId,
        userId: req.dbUser.id,
        purpose,
        originalName: path.basename(filename),
        mimeType:
          purpose === 'document'
            ? resolveDocMimeType(filename, rawMime)
            : resolveVideoMimeType(filename, rawMime),
        storedFilename,
        filePath,
        expectedSize: totalSize,
        receivedBytes: 0,
        nextChunkIndex: 0,
        createdAt: Date.now(),
        lastActivityAt: Date.now(),
        consuming: false,
      };

      activeUploadSessions.set(uploadId, session);

      res.status(201).json({
        uploadId,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
        maxDocBytes: MAX_DOC_UPLOAD_BYTES,
      });
    } catch (error) {
      console.error('Upload init error:', error);
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to initialize video upload session.'),
      });
    }
  });

  app.post(
    '/api/uploads/:uploadId/chunk',
    requireAuth,
    express.raw({
      type: ['application/octet-stream', '*/*'],
      limit: '12mb',
    }),
    async (req: AuthRequest, res) => {
      try {
        if (!req.dbUser) {
          return res.status(401).json({ error: 'User session missing.' });
        }

        const uploadId = String(req.params.uploadId ?? '').trim();
        const session = activeUploadSessions.get(uploadId);

        if (!session || session.userId !== req.dbUser.id) {
          return res.status(404).json({
            error: 'Upload session not found or expired. Please restart the video upload.',
          });
        }

        if (session.consuming) {
          return res.status(409).json({
            error: 'Upload session is already being analyzed.',
          });
        }

        const chunkIndex = Number(
          req.query.index ?? req.headers['x-chunk-index'] ?? session.nextChunkIndex
        );
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
          return res.status(400).json({ error: 'Invalid chunk index.' });
        }

        // Idempotent retry support: if client retries the immediately preceding chunk, acknowledge it
        if (chunkIndex < session.nextChunkIndex) {
          return res.json({
            uploadId,
            receivedBytes: session.receivedBytes,
            expectedSize: session.expectedSize,
            nextChunkIndex: session.nextChunkIndex,
            complete: session.receivedBytes >= session.expectedSize,
          });
        }

        if (chunkIndex !== session.nextChunkIndex) {
          return res.status(409).json({
            error: `Out-of-order video chunk: expected chunk ${session.nextChunkIndex}, received ${chunkIndex}.`,
            expectedChunkIndex: session.nextChunkIndex,
          });
        }

        const chunkBuffer = Buffer.isBuffer(req.body)
          ? req.body
          : req.body instanceof Uint8Array
          ? Buffer.from(req.body)
          : Buffer.alloc(0);

        if (chunkBuffer.length === 0) {
          return res.status(400).json({ error: 'Received empty video chunk.' });
        }

        if (session.receivedBytes + chunkBuffer.length > MAX_VIDEO_UPLOAD_BYTES) {
          activeUploadSessions.delete(uploadId);
          await fsp.unlink(session.filePath).catch(() => {});
          return res.status(413).json({
            error: `Video file exceeds the ${MAX_VIDEO_UPLOAD_MB} MB maximum size limit.`,
          });
        }

        await fsp.appendFile(session.filePath, chunkBuffer);
        session.receivedBytes += chunkBuffer.length;
        session.nextChunkIndex += 1;
        session.lastActivityAt = Date.now();

        res.json({
          uploadId,
          receivedBytes: session.receivedBytes,
          expectedSize: session.expectedSize,
          nextChunkIndex: session.nextChunkIndex,
          complete: session.receivedBytes >= session.expectedSize,
        });
      } catch (error) {
        console.error('Chunk upload error:', error);
        res.status(500).json({
          error: extractApiErrorMessage(error, 'Failed to write video upload chunk.'),
        });
      }
    }
  );

  app.delete('/api/uploads/:uploadId', requireAuth, async (req: AuthRequest, res) => {
    const uploadId = String(req.params.uploadId ?? '').trim();
    const session = activeUploadSessions.get(uploadId);
    if (session && req.dbUser && session.userId === req.dbUser.id) {
      activeUploadSessions.delete(uploadId);
      await fsp.unlink(session.filePath).catch(() => {});
    }
    res.json({ aborted: true });
  });

  // --- Multimodal Video + Audio Walkthrough Analyzer + SQL Persistence ---
  // Accepts either a pre-uploaded chunked session (`uploadId` via JSON or form field)
  // OR a direct `multipart/form-data` video file upload.
  app.post(
    '/api/inspections/analyze-walkthrough',
    requireAuth,
    (req, res, next) => {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('multipart/form-data')) {
        return uploadVideo.single('video')(req, res, next);
      }
      return next();
    },
    async (req: AuthRequest, res) => {
      const uploadedFile = req.file;
      let targetFilePath: string | null = uploadedFile?.path ?? null;
      let targetOriginalName: string = uploadedFile?.originalname ?? 'walkthrough.mp4';
      let targetMimeType: string = uploadedFile?.mimetype ?? 'video/mp4';
      let targetFileSize: number = uploadedFile?.size ?? 0;
      let consumedUploadId: string | null = null;

      try {
        if (!req.dbUser) {
          return res.status(401).json({ error: 'User session missing.' });
        }

        const uploadId = String(req.body?.uploadId ?? '').trim();
        if (!uploadedFile && uploadId) {
          const session = activeUploadSessions.get(uploadId);
          if (!session || session.userId !== req.dbUser.id) {
            return res.status(404).json({
              error: 'Uploaded video session expired or was not found. Please try running analysis again.',
            });
          }
          if (session.receivedBytes <= 0 || session.receivedBytes < session.expectedSize) {
            return res.status(400).json({
              error: `Video upload is incomplete (${formatBytesToMb(session.receivedBytes)} of ${formatBytesToMb(session.expectedSize)} received). Please retry.`,
            });
          }
          session.consuming = true;
          consumedUploadId = uploadId;
          targetFilePath = session.filePath;
          targetOriginalName = session.originalName;
          targetMimeType = session.mimeType;
          targetFileSize = session.receivedBytes;
        }

        if (!targetFilePath) {
          return res.status(400).json({
            error: 'Please upload or record a site walkthrough video (MP4, MOV, or WebM).',
          });
        }

        const projectName = String(req.body?.projectName ?? '').trim();
        const siteLocation = String(req.body?.siteLocation ?? '').trim();
        const inspectorName = String(req.body?.inspectorName ?? '').trim();
        const inspectionDate = String(req.body?.inspectionDate ?? '').trim();
        const rawCategory = String(req.body?.category ?? 'General Property').trim() as InspectionCategory;
        const category: InspectionCategory = VALID_CATEGORIES.has(rawCategory)
          ? rawCategory
          : 'General Property';
        const checklistTitle =
          String(req.body?.checklistTitle ?? 'OSHA General Safety Baseline').trim();
        const liveTranscript = String(req.body?.liveTranscript ?? '').trim();

        if (!projectName || !siteLocation || !inspectorName || !inspectionDate) {
          if (consumedUploadId) {
            activeUploadSessions.delete(consumedUploadId);
          }
          await fsp.unlink(targetFilePath).catch(() => {});
          return res.status(400).json({
            error: 'Project Name, Site Location, Inspector Name, and Inspection Date are required.',
          });
        }

        let complianceRules: ComplianceRule[] = [];
        try {
          const rawRules = req.body?.complianceRules;
          const parsedRules =
            typeof rawRules === 'string'
              ? JSON.parse(rawRules || '[]')
              : Array.isArray(rawRules)
              ? rawRules
              : [];
          if (Array.isArray(parsedRules)) {
            complianceRules = parsedRules;
          }
        } catch {
          complianceRules = [];
        }

        const mimeType = resolveVideoMimeType(targetOriginalName, targetMimeType);

        const analysis = await analyzeWalkthroughVideo({
          filePath: targetFilePath,
          mimeType,
          fileSize: targetFileSize,
          projectName,
          siteLocation,
          category,
          checklistTitle,
          rules: complianceRules,
          externalTranscript: liveTranscript || undefined,
        });

        if (consumedUploadId) {
          activeUploadSessions.delete(consumedUploadId);
        }

        const storedFilename = path.basename(targetFilePath);
        const inspectionDetail = await createInspectionWithFindings(
          {
            userId: req.dbUser.id,
            projectName,
            siteLocation,
            inspectorName,
            inspectionDate,
            category,
            checklistTitle,
            complianceRules,
            videoFilename: targetOriginalName || storedFilename,
            videoMimeType: mimeType,
            videoPath: storedFilename,
            transcript: analysis.transcript,
            findings: analysis.findings.map((f) => ({
              findingCode: f.id,
              timestamp: f.timestamp,
              timestampSeconds: f.timestamp_seconds,
              issueTitle: f.issue_title,
              severity: f.severity,
              visualEvidence: f.visual_evidence,
              audioTranscriptQuote: f.audio_transcript_quote,
              violatedRule: f.violated_rule,
              recommendedRemediation: f.recommended_remediation,
              reviewStatus: f.severity === 'Compliant' ? 'Verified' : 'Pending',
              inspectorNotes: '',
            })),
          },
          (videoPath) => createSignedMediaUrl(videoPath, req.dbUser!.id),
          (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
        );

        res.status(201).json(inspectionDetail);
      } catch (error) {
        if (consumedUploadId) {
          activeUploadSessions.delete(consumedUploadId);
        }
        if (targetFilePath) {
          await fsp.unlink(targetFilePath).catch(() => {});
        }
        console.error('Walkthrough analysis failed:', error);
        res.status(500).json({
          error: extractApiErrorMessage(
            error,
            'Failed to analyze site walkthrough video.'
          ),
        });
      }
    }
  );

  // --- Inspections SQL CRUD ---
  app.get('/api/inspections', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await listInspectionsByUser(req.dbUser!.id);
      res.json(list);
    } catch (error) {
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to fetch inspections.'),
      });
    }
  });

  app.get('/api/inspections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inspectionId = Number(req.params.id);
      if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
        return res.status(400).json({ error: 'Invalid inspection ID.' });
      }
      const detail = await getInspectionWithFindings(
        inspectionId,
        req.dbUser!.id,
        (videoPath) => createSignedMediaUrl(videoPath, req.dbUser!.id),
        (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
      );
      if (!detail) {
        return res.status(404).json({ error: 'Inspection not found.' });
      }
      res.json(detail);
    } catch (error) {
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to load inspection.'),
      });
    }
  });

  app.patch('/api/inspections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inspectionId = Number(req.params.id);
      if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
        return res.status(400).json({ error: 'Invalid inspection ID.' });
      }

      const updates: Record<string, unknown> = {};
      if (
        typeof req.body.status === 'string' &&
        VALID_INSPECTION_STATUSES.has(req.body.status as InspectionStatus)
      ) {
        updates.status = req.body.status;
      }
      if (
        typeof req.body.sheetUrl === 'string' &&
        req.body.sheetUrl.startsWith('https://docs.google.com/spreadsheets/')
      ) {
        updates.sheetUrl = req.body.sheetUrl;
      }
      if (
        typeof req.body.docUrl === 'string' &&
        req.body.docUrl.startsWith('https://docs.google.com/document/')
      ) {
        updates.docUrl = req.body.docUrl;
      }
      if (typeof req.body.projectName === 'string' && req.body.projectName.trim()) {
        updates.projectName = req.body.projectName.trim();
      }
      if (typeof req.body.siteLocation === 'string' && req.body.siteLocation.trim()) {
        updates.siteLocation = req.body.siteLocation.trim();
      }

      const updated = await updateInspectionRecord(
        inspectionId,
        req.dbUser!.id,
        updates as Parameters<typeof updateInspectionRecord>[2]
      );
      if (!updated) {
        return res.status(404).json({ error: 'Inspection not found.' });
      }
      res.json(updated);
    } catch (error) {
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to update inspection.'),
      });
    }
  });

  // --- Normalize Non-English (e.g. French) Transcript & Audio Quotes to English ---
  app.post(
    '/api/inspections/:id/normalize-english',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const inspectionId = Number(req.params.id);
        if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
          return res.status(400).json({ error: 'Invalid inspection ID.' });
        }
        const detail = await getInspectionWithFindings(
          inspectionId,
          req.dbUser!.id,
          (videoPath) => createSignedMediaUrl(videoPath, req.dbUser!.id),
          (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
        );
        if (!detail) {
          return res.status(404).json({ error: 'Inspection not found.' });
        }

        const translated = await translateInspectionTranscriptToEnglish({
          transcript: detail.transcript,
          findings: detail.findings.map((f) => ({
            findingId: f.id,
            audioTranscriptQuote: f.audioTranscriptQuote,
          })),
        });

        const updatedDetail = await updateInspectionTranscriptAndQuotes(
          inspectionId,
          req.dbUser!.id,
          translated.transcript,
          translated.quotes,
          (videoPath) => createSignedMediaUrl(videoPath, req.dbUser!.id),
          (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
        );

        res.json(updatedDetail);
      } catch (error) {
        console.error('Failed to normalize transcript language:', error);
        res.status(500).json({
          error: extractApiErrorMessage(
            error,
            'Failed to translate transcript and quotes to English.'
          ),
        });
      }
    }
  );

  app.delete('/api/inspections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inspectionId = Number(req.params.id);
      if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
        return res.status(400).json({ error: 'Invalid inspection ID.' });
      }
      const { deleted, videoPath } = await deleteInspectionRecord(
        inspectionId,
        req.dbUser!.id
      );
      if (!deleted) {
        return res.status(404).json({ error: 'Inspection not found.' });
      }
      if (videoPath) {
        const confined = resolveConfinedUploadPath(videoPath);
        if (confined) {
          await fsp.unlink(confined).catch(() => {});
        }
      }
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to delete inspection.'),
      });
    }
  });

  // --- Findings SQL CRUD ---
  app.post('/api/inspections/:id/findings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inspectionId = Number(req.params.id);
      if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
        return res.status(400).json({ error: 'Invalid inspection ID.' });
      }

      const severity = req.body.severity as FindingSeverity;
      if (!VALID_SEVERITIES.has(severity)) {
        return res.status(400).json({ error: 'Invalid severity level.' });
      }

      const issueTitle = String(req.body.issueTitle ?? '').trim();
      if (!issueTitle) {
        return res.status(400).json({ error: 'Issue title is required.' });
      }

      const thumbnailDataUrl = validateThumbnailDataUrl(req.body.thumbnailDataUrl);

      const created = await createManualFindingRecord(
        inspectionId,
        req.dbUser!.id,
        {
          timestamp: String(req.body.timestamp ?? '00:00').trim() || '00:00',
          issueTitle,
          severity,
          visualEvidence:
            String(req.body.visualEvidence ?? '').trim() || 'Manual field observation.',
          audioTranscriptQuote:
            String(req.body.audioTranscriptQuote ?? '').trim() ||
            'Logged manually during review.',
          violatedRule:
            String(req.body.violatedRule ?? '').trim() || 'General Field Safety Standard',
          recommendedRemediation:
            String(req.body.recommendedRemediation ?? '').trim() ||
            'Remediate per site safety protocol.',
          inspectorNotes: String(req.body.inspectorNotes ?? '').trim(),
          thumbnailDataUrl: thumbnailDataUrl ?? null,
        },
        (findingId, hasThumb) => createSignedThumbnailUrl(req, findingId, hasThumb)
      );

      if (!created) {
        return res.status(404).json({ error: 'Inspection not found.' });
      }
      res.status(201).json(created);
    } catch (error) {
      res.status(400).json({
        error: extractApiErrorMessage(error, 'Failed to create finding.'),
      });
    }
  });

  app.patch('/api/findings/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const findingId = Number(req.params.id);
      if (!Number.isInteger(findingId) || findingId <= 0) {
        return res.status(400).json({ error: 'Invalid finding ID.' });
      }

      const updates: Record<string, unknown> = {};
      if (typeof req.body.issueTitle === 'string' && req.body.issueTitle.trim()) {
        updates.issueTitle = req.body.issueTitle.trim();
      }
      if (
        typeof req.body.severity === 'string' &&
        VALID_SEVERITIES.has(req.body.severity as FindingSeverity)
      ) {
        updates.severity = req.body.severity;
      }
      if (typeof req.body.visualEvidence === 'string') {
        updates.visualEvidence = req.body.visualEvidence.trim();
      }
      if (typeof req.body.audioTranscriptQuote === 'string') {
        updates.audioTranscriptQuote = req.body.audioTranscriptQuote.trim();
      }
      if (typeof req.body.violatedRule === 'string') {
        updates.violatedRule = req.body.violatedRule.trim();
      }
      if (typeof req.body.recommendedRemediation === 'string') {
        updates.recommendedRemediation = req.body.recommendedRemediation.trim();
      }
      if (
        typeof req.body.reviewStatus === 'string' &&
        VALID_REVIEW_STATUSES.has(req.body.reviewStatus as ReviewStatus)
      ) {
        updates.reviewStatus = req.body.reviewStatus;
      }
      if (typeof req.body.inspectorNotes === 'string') {
        updates.inspectorNotes = req.body.inspectorNotes;
      }
      if ('thumbnailDataUrl' in req.body) {
        updates.thumbnailDataUrl = validateThumbnailDataUrl(req.body.thumbnailDataUrl);
      }

      const result = await updateFindingRecord(
        findingId,
        req.dbUser!.id,
        updates as Parameters<typeof updateFindingRecord>[2],
        (id, hasThumb) => createSignedThumbnailUrl(req, id, hasThumb)
      );
      if (!result) {
        return res.status(404).json({ error: 'Finding not found.' });
      }
      res.json(result);
    } catch (error) {
      res.status(400).json({
        error: extractApiErrorMessage(error, 'Failed to update finding.'),
      });
    }
  });

  app.delete('/api/findings/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const findingId = Number(req.params.id);
      if (!Number.isInteger(findingId) || findingId <= 0) {
        return res.status(400).json({ error: 'Invalid finding ID.' });
      }
      const result = await deleteFindingRecord(findingId, req.dbUser!.id);
      if (!result) {
        return res.status(404).json({ error: 'Finding not found.' });
      }
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error: extractApiErrorMessage(error, 'Failed to delete finding.'),
      });
    }
  });

  // --- Signed Finding Thumbnail Endpoint (for Google Docs insertInlineImage) ---
  app.get('/api/findings/:id/thumbnail', async (req, res) => {
    const findingId = Number(req.params.id);
    const exp = typeof req.query.exp === 'string' ? req.query.exp : undefined;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : undefined;

    if (!Number.isInteger(findingId) || findingId <= 0) {
      return res.status(400).json({ error: 'Invalid finding ID.' });
    }
    if (!verifyThumbnailSignature(findingId, exp, sig)) {
      return res.status(403).json({ error: 'Invalid or expired thumbnail signature.' });
    }

    try {
      const dataUrl = await getFindingThumbnailById(findingId);
      if (!dataUrl) {
        return res.status(404).json({ error: 'Thumbnail not found.' });
      }
      const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png));base64,(.+)$/);
      if (!match) {
        return res.status(415).json({ error: 'Unsupported thumbnail image encoding.' });
      }
      const contentType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      res.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': buffer.length,
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(buffer);
    } catch (error) {
      console.error('Thumbnail stream error:', error);
      res.status(500).json({ error: 'Unable to load thumbnail.' });
    }
  });

  // --- Signed Video Range Streaming ---
  app.get('/api/media/:filename', async (req, res) => {
    const filename = req.params.filename;
    const uid = typeof req.query.uid === 'string' ? req.query.uid : undefined;
    const exp = typeof req.query.exp === 'string' ? req.query.exp : undefined;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : undefined;

    if (!verifyMediaSignature(filename, uid, exp, sig)) {
      return res.status(403).json({ error: 'Invalid or expired media link.' });
    }

    const filePath = resolveConfinedUploadPath(filename);
    if (!filePath) {
      return res.status(400).json({ error: 'Invalid media filename.' });
    }

    try {
      const stat = await fsp.stat(filePath);
      const fileSize = stat.size;
      const ext = path.extname(filePath).toLowerCase();
      const contentType =
        ext === '.webm'
          ? 'video/webm'
          : ext === '.mov'
          ? 'video/quicktime'
          : 'video/mp4';

      const range = req.headers.range;
      if (range) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
        if (Number.isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
          return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        }
        const chunkSize = end - start + 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=3600',
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': fileSize,
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, max-age=3600',
        });
        fs.createReadStream(filePath).pipe(res);
      }
    } catch {
      res.status(404).json({ error: 'Video file not found on server.' });
    }
  });

  // Catch unmatched /api/* routes with clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global Express error handler (always JSON for API routes)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const isDocRoute = req.path.includes('analyze-document');
          return res.status(413).json({
            error: isDocRoute
              ? 'Compliance document exceeds the 25 MB maximum file size limit.'
              : `Video file exceeds the ${MAX_VIDEO_UPLOAD_MB} MB maximum size limit. Please trim or compress the walkthrough video and try again.`,
          });
        }
        return res.status(400).json({ error: `File upload error: ${err.message}` });
      }
      if (err instanceof Error) {
        const statusCandidate = (err as { status?: number; statusCode?: number }).status ||
          (err as { status?: number; statusCode?: number }).statusCode;
        const errType = (err as { type?: string }).type;
        if (statusCandidate === 413 || errType === 'entity.too.large') {
          return res.status(413).json({
            error: `Request payload exceeds the maximum allowed size (${MAX_VIDEO_UPLOAD_MB} MB for walkthrough videos). Try trimming or compressing the video and retrying.`,
          });
        }
        const status = req.path.startsWith('/api') ? 400 : 500;
        return res.status(status).json({ error: err.message });
      }
      res.status(500).json({ error: 'An unexpected server error occurred.' });
    }
  );

  // --- Live Audio Transcription WebSocket (`gemini-3.5-transcribe-live`) ---
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws/transcribe') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let authenticated = false;
    let session: Awaited<ReturnType<ReturnType<typeof getLiveAiClient>['live']['connect']>> | null = null;
    let connecting = false;

    const cleanup = () => {
      if (session) {
        try {
          session.close();
        } catch {
          // ignore
        }
        session = null;
      }
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          audio?: string;
        };

        if (msg.type === 'auth') {
          if (!msg.token) {
            clientWs.send(JSON.stringify({ error: 'Missing authentication token.' }));
            clientWs.close();
            return;
          }
          try {
            await adminAuth.verifyIdToken(msg.token);
            authenticated = true;
          } catch {
            clientWs.send(JSON.stringify({ error: 'Invalid authentication token.' }));
            clientWs.close();
            return;
          }

          if (!connecting && !session) {
            connecting = true;
            try {
              const liveAi = getLiveAiClient();
              session = await liveAi.live.connect({
                model: 'gemini-3.5-transcribe-live',
                config: {
                  responseModalities: [Modality.TEXT],
                  inputAudioTranscription: {
                    languageCodes: [],
                  },
                },
                callbacks: {
                  onmessage: (message: LiveServerMessage) => {
                    const content = message.serverContent;
                    if (content?.interimInputTranscription?.text) {
                      clientWs.send(
                        JSON.stringify({
                          interimTranscript: content.interimInputTranscription.text,
                        })
                      );
                    }
                    if (content?.inputTranscription?.text) {
                      clientWs.send(
                        JSON.stringify({
                          transcript: content.inputTranscription.text,
                        })
                      );
                    }
                  },
                  onerror: (err) => {
                    console.error('Live transcribe session error:', err);
                    if (clientWs.readyState === clientWs.OPEN) {
                      clientWs.send(
                        JSON.stringify({
                          error: 'Live transcription interrupted.',
                        })
                      );
                    }
                  },
                },
              });
              if (clientWs.readyState === clientWs.OPEN) {
                clientWs.send(JSON.stringify({ ready: true }));
              }
            } catch (err) {
              console.error('Failed to connect gemini-3.5-transcribe-live:', err);
              if (clientWs.readyState === clientWs.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    error: extractApiErrorMessage(err, 'Unable to start live transcription.'),
                  })
                );
              }
            } finally {
              connecting = false;
            }
          }
          return;
        }

        if (!authenticated) {
          return;
        }

        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        }
      } catch (err) {
        console.error('WS transcribe message error:', err);
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  // --- Vite Dev Middleware / Production Static Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (id.includes('vite/dist/client/client.mjs')) {
                  return code
                    .replace(
                      'await wsTransport.connect(handlers);',
                      '/* HMR WebSocket connect disabled via DISABLE_HMR=true */'
                    )
                    .replace(
                      'await wsTransport.disconnect();',
                      '/* HMR WebSocket disconnect disabled via DISABLE_HMR=true */'
                    )
                    .replace(
                      'wsTransport.send(data);',
                      '/* HMR WebSocket send disabled via DISABLE_HMR=true */'
                    );
                }
                return null;
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: hmrDisabled
          ? false
          : {
              server,
              path: '/__vite_hmr',
            },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SiteCheck AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
