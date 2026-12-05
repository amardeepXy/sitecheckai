import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Building2,
  Camera,
  CheckCircle2,
  FileCheck2,
  FileUp,
  FlaskConical,
  HardHat,
  Layers,
  Loader2,
  Mic,
  RefreshCw,
  Square,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  CustomRulesMode,
  StandardPresetId,
} from '../data/defaultChecklists.ts';
import {
  MAX_VIDEO_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_MB,
  loadSampleWalkthrough,
  submitWalkthroughAnalysis,
  transcribeAudioFile,
  updateFinding,
  type DocumentExtractionClientProgress,
} from '../lib/api.ts';
import { getFirebaseIdToken } from '../lib/firebase.ts';
import { captureFindingsThumbnailsFromFile } from '../lib/frameCapture.ts';
import {
  formatSecondsToTimestamp,
  getLocalTodayIsoDate,
  type ComplianceRule,
  type InspectionCategory,
  type InspectionDetail,
} from '../types/inspection.ts';
import { RulesSidebar } from './RulesSidebar.tsx';

interface NewInspectionViewProps {
  defaultInspectorName: string;
  category: InspectionCategory;
  onCategoryChange: (cat: InspectionCategory) => void;
  presetId: StandardPresetId;
  onSelectPreset: (preset: StandardPresetId) => void;
  useDefaultChecklist: boolean;
  onToggleDefaultChecklist: (val: boolean) => void;
  customRulesMode: CustomRulesMode;
  onChangeCustomRulesMode: (mode: CustomRulesMode) => void;
  customRulesCount: number;
  presetRulesCount: number;
  sourceModeLabel: string;
  activeChecklistTitle: string;
  activeStandardSummary: string;
  activeRules: ComplianceRule[];
  uploadedDocName: string | null;
  parsingDoc: boolean;
  docProgress: DocumentExtractionClientProgress | null;
  docError: string | null;
  canRetryDoc: boolean;
  onUploadDocument: (file: File) => void;
  onRetryDocumentUpload: () => void;
  onInspectionCreated: (detail: InspectionDetail, localVideoUrl?: string) => void;
}

const CATEGORIES: InspectionCategory[] = [
  'Electrical',
  'Fire Safety',
  'Structural',
  'General Property',
];

function floatTo16BitPcmBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export const NewInspectionView: React.FC<NewInspectionViewProps> = ({
  defaultInspectorName,
  category,
  onCategoryChange,
  presetId,
  onSelectPreset,
  useDefaultChecklist,
  onToggleDefaultChecklist,
  customRulesMode,
  onChangeCustomRulesMode,
  customRulesCount,
  presetRulesCount,
  sourceModeLabel,
  activeChecklistTitle,
  activeStandardSummary,
  activeRules,
  uploadedDocName,
  parsingDoc,
  docProgress,
  docError,
  canRetryDoc,
  onUploadDocument,
  onRetryDocumentUpload,
  onInspectionCreated,
}) => {
  // Feature A: Inspection metadata
  const [projectName, setProjectName] = useState('');
  const [siteLocation, setSiteLocation] = useState('');
  const [inspectorName, setInspectorName] = useState(defaultInspectorName);
  const [inspectionDate, setInspectionDate] = useState(() =>
    getLocalTodayIsoDate()
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Sample Walkthrough E2E state
  const [loadingSample, setLoadingSample] = useState(false);

  // Feature B: Video + Audio Capture / Upload
  const [mediaMode, setMediaMode] = useState<'upload' | 'record'>('upload');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Optional separate audio narration file transcription (`gemini-3.5-transcribe`)
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [audioTranscriptNotes, setAudioTranscriptNotes] = useState('');
  const [audioFileName, setAudioFileName] = useState<string | null>(null);

  // Live Recording + Real-Time Transcription (`gemini-3.5-transcribe-live`)
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveTranscriptLines, setLiveTranscriptLines] = useState<string[]>([]);
  const [liveInterim, setLiveInterim] = useState('');
  const [liveStatusError, setLiveStatusError] = useState<string | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const timerRef = useRef<number | null>(null);
  const recordingStartRef = useRef<number>(0);

  // Analysis submission state
  const [submitting, setSubmitting] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<string>('');
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultInspectorName && !inspectorName) {
      setInspectorName(defaultInspectorName);
    }
  }, [defaultInspectorName, inspectorName]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
      stopLiveCaptureResources();
    };
  }, []);

  const setSelectedVideoFile = (file: File | null) => {
    if (videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
    }
    if (!file) {
      setVideoFile(null);
      setVideoPreviewUrl(null);
      setUploadPercent(null);
      return;
    }
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setUploadPercent(null);
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      const fileMb = (file.size / (1024 * 1024)).toFixed(1);
      setSubmitError(
        `Selected video (${fileMb} MB) exceeds the ${MAX_VIDEO_UPLOAD_MB} MB maximum size limit. Please trim or compress the walkthrough video and select the trimmed file.`
      );
    } else {
      setSubmitError(null);
    }
  };

  const handleLoadSampleWalkthrough = async () => {
    setLoadingSample(true);
    setSubmitError(null);
    try {
      const detail = await loadSampleWalkthrough(
        inspectorName.trim() || defaultInspectorName,
        getLocalTodayIsoDate()
      );
      onInspectionCreated(detail);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Failed to load sample walkthrough into the database.'
      );
    } finally {
      setLoadingSample(false);
    }
  };

  const handleSeparateAudioUpload = async (file: File) => {
    setTranscribingAudio(true);
    setSubmitError(null);
    try {
      const result = await transcribeAudioFile(file);
      setAudioFileName(file.name);
      const formatted =
        result.segments.length > 0
          ? result.segments.map((s) => `[${s.timestamp}] ${s.text}`).join('\n')
          : result.fullText;
      setAudioTranscriptNotes(formatted);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Failed to transcribe audio file.'
      );
    } finally {
      setTranscribingAudio(false);
    }
  };

  const stopLiveCaptureResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const handleStartLiveRecording = async () => {
    setLiveStatusError(null);
    setLiveTranscriptLines([]);
    setLiveInterim('');
    setRecordingSeconds(0);
    recordedChunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      mediaStreamRef.current = stream;

      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        liveVideoRef.current.muted = true;
        await liveVideoRef.current.play().catch(() => {});
      }

      const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const recordedFile = new File(
          [blob],
          `site-walkthrough-${Date.now()}.webm`,
          { type: 'video/webm' }
        );
        setSelectedVideoFile(recordedFile);
        stopLiveCaptureResources();
      };

      recorder.start(1000);
      recordingStartRef.current = Date.now();
      setIsRecording(true);

      timerRef.current = window.setInterval(() => {
        setRecordingSeconds(
          Math.floor((Date.now() - recordingStartRef.current) / 1000)
        );
      }, 500);

      try {
        const idToken = await getFirebaseIdToken();
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${wsProtocol}//${window.location.host}/ws/transcribe`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'auth', token: idToken }));
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data) as {
              interimTranscript?: string;
              transcript?: string;
              error?: string;
            };
            if (payload.interimTranscript) {
              setLiveInterim(payload.interimTranscript);
            }
            if (payload.transcript) {
              const elapsedSec = Math.floor(
                (Date.now() - recordingStartRef.current) / 1000
              );
              const ts = formatSecondsToTimestamp(elapsedSec);
              setLiveTranscriptLines((prev) => [
                ...prev,
                `[${ts}] ${payload.transcript}`,
              ]);
              setLiveInterim('');
            }
          } catch {
            // ignore malformed frame
          }
        };

        const audioCtx = new AudioContext({ sampleRate: 16000 });
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            const channelData = event.inputBuffer.getChannelData(0);
            const pcmBase64 = floatTo16BitPcmBase64(channelData);
            wsRef.current.send(JSON.stringify({ audio: pcmBase64 }));
          }
        };

        source.connect(processor);
        processor.connect(audioCtx.destination);
      } catch {
        // Live caption streaming is optional enhancement; video recording continues smoothly
      }
    } catch (err) {
      setLiveStatusError(
        err instanceof Error
          ? err.message
          : 'Camera or microphone permission was denied. Switch to Upload File instead.'
      );
      stopLiveCaptureResources();
      setIsRecording(false);
    }
  };

  const handleStopLiveRecording = () => {
    setIsRecording(false);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    } else {
      stopLiveCaptureResources();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (parsingDoc) {
      setSubmitError(
        'Compliance rule extraction is still in progress. Please wait a few seconds for rule extraction to complete so your walkthrough is audited against your uploaded standard.'
      );
      return;
    }

    if (!projectName.trim() || !siteLocation.trim() || !inspectorName.trim()) {
      setSubmitError('Please fill in Project Name, Site Location, and Inspector Name.');
      return;
    }
    if (!videoFile) {
      setSubmitError(
        'Please upload an MP4, MOV, or WebM walkthrough video (or click Load Sample Walkthrough to test immediately).'
      );
      return;
    }
    if (videoFile.size > MAX_VIDEO_UPLOAD_BYTES) {
      const fileMb = (videoFile.size / (1024 * 1024)).toFixed(1);
      setSubmitError(
        `Video file size (${fileMb} MB) exceeds the ${MAX_VIDEO_UPLOAD_MB} MB maximum allowed size. Please trim or compress the walkthrough video and try again.`
      );
      return;
    }

    setSubmitting(true);
    setUploadPercent(0);
    setAnalysisStage('Initializing chunked walkthrough video upload...');

    let stageTimer1: number | null = null;
    let stageTimer2: number | null = null;

    try {
      const combinedTranscript = [
        ...liveTranscriptLines,
        audioTranscriptNotes.trim(),
      ]
        .filter(Boolean)
        .join('\n');

      const createdInspection = await submitWalkthroughAnalysis(
        {
          videoFile,
          projectName: projectName.trim(),
          siteLocation: siteLocation.trim(),
          inspectorName: inspectorName.trim(),
          inspectionDate,
          category,
          checklistTitle: activeChecklistTitle,
          complianceRules: activeRules,
          liveTranscript: combinedTranscript || undefined,
        },
        (progress) => {
          if (progress.phase === 'uploading') {
            setUploadPercent(progress.percent);
            const sentMb = (progress.uploadedBytes / (1024 * 1024)).toFixed(1);
            const totalMb = (progress.totalBytes / (1024 * 1024)).toFixed(1);
            setAnalysisStage(
              `Uploading video chunks (${progress.percent}% · ${sentMb} / ${totalMb} MB)...`
            );
          } else if (progress.phase === 'analyzing') {
            setUploadPercent(100);
            setAnalysisStage(
              'Indexing video via Gemini Files API & transcribing spoken observations...'
            );
            stageTimer1 = window.setTimeout(() => {
              setAnalysisStage(
                'Inspecting video frames & cross-referencing hazards against compliance rules...'
              );
            }, 6000);
            stageTimer2 = window.setTimeout(() => {
              setAnalysisStage(
                'Finalizing structured compliance findings & persisting to SQL database...'
              );
            }, 15000);
          }
        }
      );

      let hydratedInspection = createdInspection;
      if (createdInspection.findings.length > 0) {
        let updatedFindings = [...createdInspection.findings];
        setAnalysisStage(
          `Capturing frame snapshots from video (0 / ${createdInspection.findings.length})...`
        );
        await captureFindingsThumbnailsFromFile(
          videoFile,
          createdInspection.findings,
          async (finding, dataUrl, completedCount, totalCount) => {
            setAnalysisStage(
              `Capturing frame snapshots from video (${completedCount} / ${totalCount})...`
            );
            try {
              const saved = await updateFinding(finding.id, {
                thumbnailDataUrl: dataUrl,
              });
              updatedFindings = updatedFindings.map((item) =>
                item.id === finding.id ? saved.finding : item
              );
            } catch {
              updatedFindings = updatedFindings.map((item) =>
                item.id === finding.id
                  ? { ...item, thumbnailDataUrl: dataUrl }
                  : item
              );
            }
          }
        );
        hydratedInspection = {
          ...createdInspection,
          findings: updatedFindings,
        };
      }

      const persistentVideoUrl = URL.createObjectURL(videoFile);
      onInspectionCreated(hydratedInspection, persistentVideoUrl);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to complete multimodal walkthrough analysis.'
      );
    } finally {
      if (stageTimer1) window.clearTimeout(stageTimer1);
      if (stageTimer2) window.clearTimeout(stageTimer2);
      setSubmitting(false);
      setAnalysisStage('');
      setUploadPercent(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            New Site Inspection
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure site details, load a reference compliance standard, and submit your narrated walkthrough video — or test immediately with sample walkthrough data.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadSampleWalkthrough}
          disabled={loadingSample || submitting}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md border border-amber-600/40 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 px-4 py-2 text-xs font-semibold text-amber-900 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {loadingSample ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Creating Sample...
            </>
          ) : (
            <>
              <FlaskConical className="h-4 w-4" />
              Load Sample Walkthrough
            </>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main Setup & Media Upload Column */}
        <form onSubmit={handleSubmit} className="lg:col-span-8 space-y-6">
          {/* Section 1: Inspection Metadata */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                01. Inspection Metadata
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Logged to your SQL compliance record and included in exported client reports.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="projectName"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Project Name
                </label>
                <input
                  id="projectName"
                  type="text"
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g., Harborview Tower — Mechanical Floor 4"
                  className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="siteLocation"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Site Location
                </label>
                <input
                  id="siteLocation"
                  type="text"
                  required
                  value={siteLocation}
                  onChange={(e) => setSiteLocation(e.target.value)}
                  placeholder="e.g., 420 Pier Ave, Building B, Seattle WA"
                  className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inspectorName"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Inspector Name
                </label>
                <input
                  id="inspectorName"
                  type="text"
                  required
                  value={inspectorName}
                  onChange={(e) => setInspectorName(e.target.value)}
                  placeholder="Full name"
                  className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="inspectionDate"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Inspection Date
                </label>
                <input
                  id="inspectionDate"
                  type="date"
                  required
                  value={inspectionDate}
                  onChange={(e) => setInspectionDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Inspection Category
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onCategoryChange(cat)}
                    className={`min-h-[44px] rounded-md border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      category === cat
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-500 dark:bg-amber-600 dark:text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Section 2: Reference Compliance Checklist Ingestion */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  02. Compliance Standard &amp; Rules
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Select a built-in safety or residential building code preset, or upload a custom building code PDF (400+ page code books supported up to 25 MB).
                </p>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                <span className="font-mono font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                  {activeRules.length}
                </span>{' '}
                active rules · {sourceModeLabel}
              </span>
            </div>

            {/* Built-in Preset Selector (OSHA vs IRC Residential Building Code) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onSelectPreset('osha')}
                className={`rounded-lg border p-3.5 text-left transition-colors flex items-start gap-3 ${
                  presetId === 'osha'
                    ? 'border-slate-900 dark:border-amber-500 bg-slate-50 dark:bg-slate-950/80 ring-1 ring-slate-900/10 dark:ring-amber-500/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                    presetId === 'osha'
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-500 dark:bg-amber-600'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <HardHat className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      OSHA Construction Safety
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      12 rules
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                    OSHA 29 CFR 1926, NFPA 101 &amp; IBC commercial job-site safety baseline.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSelectPreset('irc')}
                className={`rounded-lg border p-3.5 text-left transition-colors flex items-start gap-3 ${
                  presetId === 'irc'
                    ? 'border-slate-900 dark:border-amber-500 bg-slate-50 dark:bg-slate-950/80 ring-1 ring-slate-900/10 dark:ring-amber-500/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                    presetId === 'irc'
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-500 dark:bg-amber-600'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Building2 className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Residential Building Code (IRC)
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      16 rules
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                    IRC, CBC/CEBC, IFGC &amp; NEC home inspection: roof sheathing, flashing, trim/siding, gas meters, insulation, plumbing &amp; HVAC.
                  </p>
                </div>
              </button>
            </div>

            {/* Smart suggestion when Project Name / Site Location mentions Home / Residential / Real Estate while on OSHA preset */}
            {presetId === 'osha' &&
              useDefaultChecklist &&
              /\b(home|house|residential|real estate|real state|property|condo|apartment|townhouse|dwelling)\b/i.test(
                `${projectName} ${siteLocation}`
              ) && (
                <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                  <span className="text-amber-900 dark:text-amber-200">
                    Inspecting a residential home or property? Switch to the{' '}
                    <strong>Residential Building Code (IRC)</strong> preset for accurate roof, siding/trim, flashing, insulation, and gas meter clause matching.
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectPreset('irc')}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[34px] rounded bg-amber-600 hover:bg-amber-500 px-3 py-1 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Use Residential IRC Preset
                  </button>
                </div>
              )}

            {/* Custom Document Upload Dropbar */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-md border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/40 px-4 py-4">
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {uploadedDocName
                    ? `Uploaded standard: ${uploadedDocName}`
                    : 'Upload Custom Building Code or Compliance Document'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports large 400+ page building code PDFs (.pdf), Word (.docx), Excel (.xlsx), PowerPoint (.pptx), TXT, or CSV up to 25 MB.
                </p>
              </div>

              <label
                className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  parsingDoc
                    ? 'border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 cursor-wait'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'
                }`}
              >
                {parsingDoc ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600 dark:text-amber-400" />
                    {docProgress && docProgress.totalChunks > 1
                      ? `Extracting (${docProgress.currentChunk}/${docProgress.totalChunks}) · ${docProgress.extractedRulesCount} rules...`
                      : 'Extracting Rules...'}
                  </>
                ) : (
                  <>
                    <FileUp className="h-3.5 w-3.5" />
                    {uploadedDocName ? 'Replace Document' : 'Upload Standard'}
                  </>
                )}
                <input
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.docx,.xlsx,.pptx"
                  disabled={parsingDoc}
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onUploadDocument(file);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {/* Real-Time Extraction Progress Card with Live Partial-Rule Stream */}
            {parsingDoc && (
              <div className="rounded-lg border border-amber-300 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
                    <Loader2 className="h-4 w-4 animate-spin shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      {docProgress?.message ||
                        'Analyzing document structure and extracting compliance clauses...'}
                    </span>
                  </span>
                  <span className="font-mono font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                    {docProgress?.percent ?? 15}%
                  </span>
                </div>

                <div className="w-full h-2 rounded-full bg-amber-200/80 dark:bg-amber-950 overflow-hidden">
                  <div
                    className="h-full bg-amber-600 dark:bg-amber-500 transition-all duration-300"
                    style={{ width: `${Math.max(6, docProgress?.percent ?? 15)}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-amber-800/90 dark:text-amber-300/90">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {docProgress?.pageCount ? (
                      <span>{docProgress.pageCount} pages</span>
                    ) : null}
                    {docProgress && (docProgress.totalSections ?? docProgress.totalChunks) > 1 ? (
                      <span>
                        Section {docProgress.completedSections ?? docProgress.currentChunk} of{' '}
                        {docProgress.totalSections ?? docProgress.totalChunks}
                      </span>
                    ) : null}
                    <span className="font-bold">
                      {docProgress?.extractedRulesCount ?? 0} rules extracted so far
                    </span>
                  </div>
                  <span className="font-sans font-medium">
                    Walkthrough analysis unlocks when extraction finishes
                  </span>
                </div>

                {docProgress?.partialRules && docProgress.partialRules.length > 0 && (
                  <div className="pt-2 border-t border-amber-200/70 dark:border-amber-900/60 space-y-1.5">
                    <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                      Live Extracted Clauses (streaming into active checklist):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {docProgress.partialRules.slice(-5).map((r) => (
                        <span
                          key={r.code}
                          className="inline-flex items-center gap-1 rounded border border-amber-300/80 dark:border-amber-800 bg-white/90 dark:bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-800 dark:text-slate-200"
                        >
                          <strong className="font-mono text-amber-700 dark:text-amber-400">
                            {r.code}
                          </strong>
                          <span className="truncate max-w-[160px]">{r.title}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Actionable Extraction Error State with Retry Button */}
            {docError && !parsingDoc && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-red-800 dark:text-red-300">
                    Rule Extraction Failed
                  </p>
                  <p className="text-xs text-red-700 dark:text-red-400">{docError}</p>
                </div>
                {canRetryDoc && (
                  <button
                    type="button"
                    onClick={onRetryDocumentUpload}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100/60 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Extraction
                  </button>
                )}
              </div>
            )}

            {/* Replace vs Merge vs Preset Only Mode Control */}
            {customRulesCount > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs">
                  <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Rule Application Mode:{' '}
                      <span className="text-amber-700 dark:text-amber-400">
                        {sourceModeLabel}
                      </span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">
                      {useDefaultChecklist
                        ? `Using only built-in ${
                            presetId === 'irc' ? 'IRC Residential' : 'OSHA'
                          } preset rules (${customRulesCount} custom rules paused).`
                        : customRulesMode === 'replace'
                        ? `Uploaded/custom rules REPLACE the built-in preset (${customRulesCount} active rules).`
                        : `Uploaded/custom rules MERGE with the built-in ${
                            presetId === 'irc' ? 'IRC Residential' : 'OSHA'
                          } preset (${activeRules.length} total active rules).`}
                    </p>
                  </div>
                </div>

                <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onToggleDefaultChecklist(false);
                      onChangeCustomRulesMode('replace');
                    }}
                    className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      !useDefaultChecklist && customRulesMode === 'replace'
                        ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Replace ({customRulesCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleDefaultChecklist(false);
                      onChangeCustomRulesMode('merge');
                    }}
                    className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      !useDefaultChecklist && customRulesMode === 'merge'
                        ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Merge ({customRulesCount} + {presetRulesCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleDefaultChecklist(true)}
                    className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      useDefaultChecklist
                        ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Preset Only ({presetRulesCount})
                  </button>
                </div>
              </div>
            )}

            {uploadedDocName && customRulesCount > 0 && !parsingDoc && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                  <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Active standard: <strong>{activeChecklistTitle}</strong> (
                    <strong className="font-mono">{activeRules.length}</strong> rules ·{' '}
                    {useDefaultChecklist
                      ? 'Preset Only active'
                      : customRulesMode === 'replace'
                      ? 'Replaces preset'
                      : `Merged with ${presetId === 'irc' ? 'IRC Residential' : 'OSHA'} preset`}
                    )
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleDefaultChecklist(false)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[32px] rounded-md bg-emerald-700 hover:bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {useDefaultChecklist ? 'Activate & Save to Standards' : 'Saved to Active Standards'}
                </button>
              </div>
            )}
          </section>

          {/* Section 3: Multimodal Video + Audio Walkthrough Dropzone */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  03. Site Walkthrough Video & Narration
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Upload MP4, MOV, or WebM walkthrough footage, or record live from your job-site camera with real-time audio transcription.
                </p>
              </div>

              <div className="inline-flex items-center p-1 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setMediaMode('upload')}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] rounded px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    mediaMode === 'upload'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setMediaMode('record')}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] rounded px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    mediaMode === 'record'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" />
                  Live Record
                </button>
              </div>
            </div>

            {mediaMode === 'upload' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped && dropped.type.startsWith('video/')) {
                    setSelectedVideoFile(dropped);
                  } else {
                    setSubmitError('Please drop a valid MP4, MOV, or WebM video file.');
                  }
                }}
                className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
                  dragActive
                    ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
                }`}
              >
                {videoFile && videoPreviewUrl ? (
                  <div className="space-y-4 text-left">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Video className="h-4 w-4 text-amber-600 shrink-0" />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {videoFile.name}
                        </span>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                          {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedVideoFile(null)}
                        className="inline-flex items-center gap-1 min-h-[36px] rounded px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                    <video
                      src={videoPreviewUrl}
                      controls
                      className="w-full max-h-[320px] rounded-md bg-slate-950 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                ) : (
                  <div className="py-6 space-y-3">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300">
                      <Upload className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Drop your narrated site walkthrough video here
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        MP4, MOV, or WebM up to {MAX_VIDEO_UPLOAD_MB} MB (4 MB chunked streaming) · Audio narration is transcribed and cross-referenced with video frames
                      </p>
                    </div>
                    <label className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors cursor-pointer">
                      Select Video File
                      <input
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm,video/*"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) setSelectedVideoFile(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="relative overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-video flex items-center justify-center">
                  <video
                    ref={liveVideoRef}
                    playsInline
                    muted
                    className={`h-full w-full object-cover ${isRecording ? 'block' : 'hidden'}`}
                  />
                  {!isRecording && videoPreviewUrl ? (
                    <video
                      src={videoPreviewUrl}
                      controls
                      className="h-full w-full object-contain"
                    />
                  ) : !isRecording ? (
                    <div className="text-center px-6 space-y-2">
                      <Camera className="mx-auto h-8 w-8 text-slate-500" />
                      <p className="text-sm font-medium text-slate-300">
                        Ready to record live camera & microphone walkthrough
                      </p>
                      <p className="text-xs text-slate-500">
                        Live speech-to-text captions stream in real time while recording.
                      </p>
                    </div>
                  ) : null}

                  {isRecording && (
                    <div className="absolute top-3 left-3 inline-flex items-center gap-2 rounded bg-slate-950/85 px-3 py-1.5 text-xs font-mono font-semibold text-white tabular-nums">
                      <span className="h-2 w-2 rounded-full bg-red-500" />
                      REC {formatSecondsToTimestamp(recordingSeconds)}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={handleStartLiveRecording}
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-red-600 hover:bg-red-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
                    >
                      <Mic className="h-3.5 w-3.5" />
                      Start Live Recording
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopLiveRecording}
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Stop & Save Clip
                    </button>
                  )}

                  {videoFile && !isRecording && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Captured clip ready ({(videoFile.size / (1024 * 1024)).toFixed(1)} MB)
                    </span>
                  )}
                </div>

                {liveStatusError && (
                  <p className="text-xs text-red-700 dark:text-red-400">
                    {liveStatusError}
                  </p>
                )}

                {(liveTranscriptLines.length > 0 || liveInterim) && (
                  <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-1.5 max-h-40 overflow-y-auto">
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Live Audio Transcript
                    </p>
                    {liveTranscriptLines.map((line, i) => (
                      <p
                        key={i}
                        className="font-mono text-xs text-slate-700 dark:text-slate-300"
                      >
                        {line}
                      </p>
                    ))}
                    {liveInterim && (
                      <p className="font-mono text-xs italic text-slate-500 dark:text-slate-400">
                        {liveInterim}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Optional Separate Audio Voice Memo Transcriber (`gemini-3.5-transcribe`) */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <AudioLines className="h-4 w-4 text-slate-500 shrink-0" />
                  <span>
                    Optional: Have a separate voice memo? Transcribe audio notes to include with your walkthrough.
                  </span>
                </div>
                <label className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0">
                  {transcribingAudio ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Transcribing...
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      {audioFileName ? 'Replace Audio' : 'Transcribe Audio File'}
                    </>
                  )}
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={transcribingAudio}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleSeparateAudioUpload(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {audioTranscriptNotes && (
                <textarea
                  rows={3}
                  value={audioTranscriptNotes}
                  onChange={(e) => setAudioTranscriptNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              )}
            </div>
          </section>

          {submitError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-800 dark:text-red-300 space-y-1.5">
              <p className="font-semibold">{submitError}</p>
              {videoFile && (
                <p className="text-xs text-red-700/90 dark:text-red-300/80">
                  Selected video <strong className="font-mono">{videoFile.name}</strong> (
                  {(videoFile.size / (1024 * 1024)).toFixed(1)} MB) is still attached so you can retry immediately or replace it with a trimmed clip.
                </p>
              )}
            </div>
          )}

          {/* Primary Submit CTA */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 sm:px-6 py-4">
            <div className="text-xs text-slate-600 dark:text-slate-400 flex-1 min-w-0 space-y-1.5">
              {submitting ? (
                <>
                  <span className="inline-flex items-center gap-2 font-medium text-amber-700 dark:text-amber-400">
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                    <span className="truncate">{analysisStage}</span>
                  </span>
                  {uploadPercent !== null && (
                    <div className="w-full max-w-md h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-amber-600 dark:bg-amber-500 transition-all duration-200"
                        style={{ width: `${uploadPercent}%` }}
                      />
                    </div>
                  )}
                </>
              ) : parsingDoc ? (
                <span className="inline-flex items-center gap-2 font-medium text-amber-700 dark:text-amber-400">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>
                    Waiting for building code rule extraction to finish (
                    {docProgress?.extractedRulesCount ?? 0} rules found)...
                  </span>
                </span>
              ) : (
                <span>
                  Checking walkthrough video + audio against{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {activeRules.length}
                  </strong>{' '}
                  active rules ({sourceModeLabel}).
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || isRecording || loadingSample || parsingDoc}
              title={
                parsingDoc
                  ? 'Wait for compliance rule extraction to complete before running walkthrough analysis'
                  : undefined
              }
              className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analyzing Walkthrough...
                </>
              ) : parsingDoc ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting Standard Rules...
                </>
              ) : (
                'Run Multimodal Compliance Analysis'
              )}
            </button>
          </div>
        </form>

        {/* Collapsible Active Rules Sidebar (Desktop; mobile uses Standards tab) */}
        <div className="hidden lg:block lg:col-span-4 lg:sticky lg:top-6">
          <RulesSidebar
            checklistTitle={activeChecklistTitle}
            standardSummary={activeStandardSummary}
            rules={activeRules}
            isDefaultChecklist={useDefaultChecklist}
            sourceModeLabel={sourceModeLabel}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          />
        </div>
      </div>
    </div>
  );
};
