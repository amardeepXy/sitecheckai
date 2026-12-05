import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Info,
  Languages,
  Loader2,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  createManualFinding,
  deleteFinding,
  normalizeInspectionToEnglish,
  updateFinding,
  updateInspection,
} from '../lib/api.ts';
import {
  getWorkspaceAccessToken,
  refreshWorkspaceAccessToken,
} from '../lib/firebase.ts';
import {
  captureFindingsThumbnailsFromFile,
  drawVideoFrameToDataUrl,
  looksLikeNonEnglishInspection,
  seekAndCaptureVideoFrame,
} from '../lib/frameCapture.ts';
import {
  exportInspectionToGoogleDocs,
  exportInspectionToGoogleSheets,
} from '../lib/workspaceExport.ts';
import {
  formatSecondsToTimestamp,
  type FindingRecord,
  type FindingSeverity,
  type InspectionDetail,
  type InspectionStatus,
  type ReviewStatus,
} from '../types/inspection.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { RulesSidebar } from './RulesSidebar.tsx';

interface ReviewWorkspaceProps {
  inspection: InspectionDetail;
  localVideoUrl?: string | null;
  onBack: () => void;
  onInspectionUpdated: (updated: InspectionDetail) => void;
}

const SEVERITIES: Array<'All' | FindingSeverity> = [
  'All',
  'Critical',
  'Major',
  'Minor',
  'Compliant',
];

const STATUS_FILTERS: Array<'All' | ReviewStatus> = [
  'All',
  'Pending',
  'Verified',
  'Dismissed',
];

function markerColorClass(severity: FindingSeverity, dismissed: boolean): string {
  if (dismissed) return 'bg-slate-400 dark:bg-slate-600';
  if (severity === 'Critical') return 'bg-red-600';
  if (severity === 'Major') return 'bg-amber-500';
  if (severity === 'Minor') return 'bg-blue-500';
  return 'bg-emerald-500';
}

function SeverityTag({ severity }: { severity: FindingSeverity }) {
  if (severity === 'Critical') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-red-700 dark:text-red-400 whitespace-nowrap shrink-0">
        <AlertOctagon className="h-3.5 w-3.5" />
        Critical
      </span>
    );
  }
  if (severity === 'Major') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
        <AlertTriangle className="h-3.5 w-3.5" />
        Major
      </span>
    );
  }
  if (severity === 'Minor') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-400 whitespace-nowrap shrink-0">
        <Info className="h-3.5 w-3.5" />
        Minor
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
      <CheckCircle2 className="h-3.5 w-3.5" />
      Compliant
    </span>
  );
}

export const ReviewWorkspace: React.FC<ReviewWorkspaceProps> = ({
  inspection,
  localVideoUrl,
  onBack,
  onInspectionUpdated,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const autoCaptureRanForInspectionRef = useRef<number | null>(null);
  const autoTranslateRanForInspectionRef = useRef<number | null>(null);

  const [currentTime, setCurrentTime] = useState(
    inspection.findings[0]?.timestampSeconds ?? 0
  );
  const [duration, setDuration] = useState(0);
  const [selectedFindingId, setSelectedFindingId] = useState<number | null>(
    inspection.findings[0]?.id ?? null
  );

  // Video source & error fallback state
  const [relinkedVideoUrl, setRelinkedVideoUrl] = useState<string | null>(null);
  const [videoLoadError, setVideoLoadError] = useState(false);

  // Filters & transcript search
  const [severityFilter, setSeverityFilter] = useState<'All' | FindingSeverity>('All');
  const [reviewStatusFilter, setReviewStatusFilter] = useState<'All' | ReviewStatus>('All');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);

  // Frame thumbnail capture & lightbox state
  const [capturingFindingId, setCapturingFindingId] = useState<number | null>(null);
  const [autoCapturingAll, setAutoCapturingAll] = useState(false);
  const [autoCaptureProgress, setAutoCaptureProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [translatingToEnglish, setTranslatingToEnglish] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    title: string;
    timestamp: string;
  } | null>(null);

  // Editing finding state
  const [editingFindingId, setEditingFindingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    violatedRule: string;
    recommendedRemediation: string;
    inspectorNotes: string;
  } | null>(null);
  const [savingFindingId, setSavingFindingId] = useState<number | null>(null);

  // Manual finding creation
  const [showAddFinding, setShowAddFinding] = useState(false);
  const [newFinding, setNewFinding] = useState({
    timestamp: '00:00',
    issueTitle: '',
    severity: 'Major' as FindingSeverity,
    visualEvidence: '',
    audioTranscriptQuote: '',
    violatedRule: '',
    recommendedRemediation: '',
    inspectorNotes: '',
    thumbnailDataUrl: null as string | null,
  });
  const [creatingFinding, setCreatingFinding] = useState(false);

  // Google Workspace Exports (with mandatory confirmation dialogs)
  const [confirmExportType, setConfirmExportType] = useState<'sheets' | 'docs' | null>(null);
  const [exportingType, setExportingType] = useState<'sheets' | 'docs' | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState<{
    tone: 'success' | 'error';
    message: string;
    url?: string;
    linkLabel?: string;
  } | null>(null);

  const activeVideoSrc =
    relinkedVideoUrl || localVideoUrl || inspection.mediaUrl || null;

  useEffect(() => {
    setSelectedFindingId(inspection.findings[0]?.id ?? null);
    setEditingFindingId(null);
    setEditDraft(null);
    setVideoLoadError(false);
    setCurrentTime(inspection.findings[0]?.timestampSeconds ?? 0);
  }, [inspection.id, localVideoUrl]);

  useEffect(() => {
    return () => {
      if (relinkedVideoUrl) {
        URL.revokeObjectURL(relinkedVideoUrl);
      }
    };
  }, [relinkedVideoUrl]);

  const hasNonEnglishText = useMemo(
    () => looksLikeNonEnglishInspection(inspection),
    [inspection]
  );

  const handleNormalizeToEnglish = async () => {
    setTranslatingToEnglish(true);
    try {
      const normalized = await normalizeInspectionToEnglish(inspection.id);
      onInspectionUpdated(normalized);
      setWorkspaceNotice({
        tone: 'success',
        message:
          'Translated inspection transcript and audio quotes into English.',
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to translate transcript to English.',
      });
    } finally {
      setTranslatingToEnglish(false);
    }
  };

  // Automatically normalize French / non-English transcript & quotes (e.g. INS-0004) on load
  useEffect(() => {
    if (
      hasNonEnglishText &&
      autoTranslateRanForInspectionRef.current !== inspection.id
    ) {
      autoTranslateRanForInspectionRef.current = inspection.id;
      handleNormalizeToEnglish();
    }
  }, [inspection.id, hasNonEnglishText]);

  const selectedFinding = useMemo(
    () =>
      inspection.findings.find((f) => f.id === selectedFindingId) ??
      inspection.findings[0] ??
      null,
    [inspection.findings, selectedFindingId]
  );

  const seekToTimestamp = (seconds: number, findingId?: number) => {
    if (findingId !== undefined) {
      setSelectedFindingId(findingId);
    } else {
      const nearest = inspection.findings.find(
        (f) => Math.abs(f.timestampSeconds - seconds) <= 4
      );
      if (nearest) setSelectedFindingId(nearest.id);
    }

    const video = videoRef.current;
    if (video && activeVideoSrc && !videoLoadError) {
      const target = Math.max(
        0.5,
        Math.min(seconds, video.duration || Math.max(seconds, 1))
      );
      video.currentTime = target;
      video.play().catch(() => {});
      setCurrentTime(target);
    } else {
      setCurrentTime(seconds);
    }
  };

  const handleCaptureFindingFrame = async (finding: FindingRecord) => {
    const video = videoRef.current;
    if (!video || !activeVideoSrc || videoLoadError) {
      setWorkspaceNotice({
        tone: 'error',
        message: 'Attach or load a walkthrough video to capture live video frames.',
      });
      return;
    }
    setCapturingFindingId(finding.id);
    setWorkspaceNotice(null);
    try {
      const dataUrl = await seekAndCaptureVideoFrame(
        video,
        finding.timestampSeconds
      );
      const res = await updateFinding(finding.id, { thumbnailDataUrl: dataUrl });
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: inspection.findings.map((f) =>
          f.id === finding.id ? res.finding : f
        ),
      });
      setSelectedFindingId(finding.id);
      setWorkspaceNotice({
        tone: 'success',
        message: `Captured video snapshot for ${finding.findingCode} at ${finding.timestamp}.`,
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to capture video frame snapshot.',
      });
    } finally {
      setCapturingFindingId(null);
    }
  };

  const handleAutoCaptureAllFrames = async (forceRecapture = false) => {
    const video = videoRef.current;
    if (!video || !activeVideoSrc || videoLoadError) return;

    const targets = forceRecapture
      ? inspection.findings
      : inspection.findings.filter((f) => !f.thumbnailDataUrl);

    if (targets.length === 0) {
      // Ensure the video player sits on a non-black frame at the selected finding
      const firstSec = Math.max(
        0.6,
        selectedFinding?.timestampSeconds ||
          inspection.findings[0]?.timestampSeconds ||
          1.0
      );
      if (video.currentTime < 0.4) {
        try {
          video.currentTime = Math.min(
            firstSec,
            Math.max(0.6, (video.duration || firstSec + 1) - 0.25)
          );
          setCurrentTime(video.currentTime);
        } catch {
          // ignore
        }
      }
      return;
    }

    setAutoCapturingAll(true);
    setAutoCaptureProgress({ done: 0, total: targets.length });
    let updatedFindings = [...inspection.findings];
    let latestScore = inspection.complianceScore;
    let capturedCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        const f = targets[i];
        setAutoCaptureProgress({ done: i + 1, total: targets.length });
        const dataUrl = await seekAndCaptureVideoFrame(video, f.timestampSeconds);
        const res = await updateFinding(f.id, { thumbnailDataUrl: dataUrl });
        latestScore = res.complianceScore;
        updatedFindings = updatedFindings.map((item) =>
          item.id === f.id ? res.finding : item
        );
        capturedCount += 1;
        onInspectionUpdated({
          ...inspection,
          complianceScore: latestScore,
          findings: updatedFindings,
        });
      }

      // Seek back to the selected or first finding so the video stage displays a clear frame
      const returnSec = Math.max(
        0.6,
        selectedFinding?.timestampSeconds ||
          inspection.findings[0]?.timestampSeconds ||
          1.0
      );
      try {
        video.currentTime = Math.min(
          returnSec,
          Math.max(0.6, (video.duration || returnSec + 1) - 0.25)
        );
        setCurrentTime(video.currentTime);
      } catch {
        // ignore
      }

      if (capturedCount > 0) {
        setWorkspaceNotice({
          tone: 'success',
          message: `Auto-captured ${capturedCount} video frame snapshot(s) across logged findings.`,
        });
      }
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Failed while capturing video frames.',
      });
    } finally {
      setAutoCapturingAll(false);
      setAutoCaptureProgress(null);
    }
  };

  const handleRelinkLocalVideoFile = async (file: File) => {
    if (relinkedVideoUrl) {
      URL.revokeObjectURL(relinkedVideoUrl);
    }
    const newBlobUrl = URL.createObjectURL(file);
    setRelinkedVideoUrl(newBlobUrl);
    setVideoLoadError(false);
    autoCaptureRanForInspectionRef.current = null;

    const missing = inspection.findings.filter((f) => !f.thumbnailDataUrl);
    if (missing.length > 0) {
      setAutoCapturingAll(true);
      setAutoCaptureProgress({ done: 0, total: missing.length });
      let updatedFindings = [...inspection.findings];
      let latestScore = inspection.complianceScore;
      try {
        await captureFindingsThumbnailsFromFile(
          file,
          inspection.findings,
          async (finding, dataUrl, completedCount, totalCount) => {
            setAutoCaptureProgress({ done: completedCount, total: totalCount });
            const res = await updateFinding(finding.id, {
              thumbnailDataUrl: dataUrl,
            });
            latestScore = res.complianceScore;
            updatedFindings = updatedFindings.map((item) =>
              item.id === finding.id ? res.finding : item
            );
            onInspectionUpdated({
              ...inspection,
              complianceScore: latestScore,
              findings: updatedFindings,
            });
          }
        );
        setWorkspaceNotice({
          tone: 'success',
          message: `Relinked walkthrough video and captured ${missing.length} frame snapshot(s).`,
        });
      } finally {
        setAutoCapturingAll(false);
        setAutoCaptureProgress(null);
      }
    }
  };

  const handleRemoveFindingThumbnail = async (finding: FindingRecord) => {
    setSavingFindingId(finding.id);
    try {
      const res = await updateFinding(finding.id, { thumbnailDataUrl: null });
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: inspection.findings.map((f) =>
          f.id === finding.id ? res.finding : f
        ),
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Unable to remove thumbnail.',
      });
    } finally {
      setSavingFindingId(null);
    }
  };

  const severityCounts = useMemo(() => {
    const counts = {
      All: inspection.findings.length,
      Critical: 0,
      Major: 0,
      Minor: 0,
      Compliant: 0,
    };
    for (const f of inspection.findings) {
      counts[f.severity] += 1;
    }
    return counts;
  }, [inspection.findings]);

  const capturedThumbnailsCount = useMemo(
    () => inspection.findings.filter((f) => Boolean(f.thumbnailDataUrl)).length,
    [inspection.findings]
  );

  const filteredFindings = useMemo(() => {
    return inspection.findings.filter((f) => {
      if (severityFilter !== 'All' && f.severity !== severityFilter) return false;
      if (reviewStatusFilter !== 'All' && f.reviewStatus !== reviewStatusFilter)
        return false;
      return true;
    });
  }, [inspection.findings, severityFilter, reviewStatusFilter]);

  const filteredTranscript = useMemo(() => {
    const q = transcriptSearch.trim().toLowerCase();
    if (!q) return inspection.transcript;
    return inspection.transcript.filter(
      (seg) =>
        seg.text.toLowerCase().includes(q) ||
        seg.timestamp.toLowerCase().includes(q)
    );
  }, [inspection.transcript, transcriptSearch]);

  const activeTranscriptIndex = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < inspection.transcript.length; i++) {
      if (inspection.transcript[i].seconds <= currentTime + 0.5) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [inspection.transcript, currentTime]);

  const scoreMeta = useMemo(() => {
    const s = inspection.complianceScore;
    if (s >= 85) {
      return {
        label: 'Pass',
        color: 'text-emerald-700 dark:text-emerald-400',
        border: 'border-emerald-300 dark:border-emerald-800',
        bg: 'bg-emerald-50/70 dark:bg-emerald-950/30',
      };
    }
    if (s >= 65) {
      return {
        label: 'Caution',
        color: 'text-amber-700 dark:text-amber-400',
        border: 'border-amber-300 dark:border-amber-800',
        bg: 'bg-amber-50/70 dark:bg-amber-950/30',
      };
    }
    return {
      label: 'Action Required',
      color: 'text-red-700 dark:text-red-400',
      border: 'border-red-300 dark:border-red-800',
      bg: 'bg-red-50/70 dark:bg-red-950/30',
    };
  }, [inspection.complianceScore]);

  const handleQuickReviewStatus = async (
    finding: FindingRecord,
    reviewStatus: ReviewStatus
  ) => {
    setSavingFindingId(finding.id);
    setWorkspaceNotice(null);
    try {
      const res = await updateFinding(finding.id, { reviewStatus });
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: inspection.findings.map((f) =>
          f.id === finding.id ? res.finding : f
        ),
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to update finding status.',
      });
    } finally {
      setSavingFindingId(null);
    }
  };

  const startEditingFinding = (f: FindingRecord) => {
    setEditingFindingId(f.id);
    setEditDraft({
      issueTitle: f.issueTitle,
      severity: f.severity,
      visualEvidence: f.visualEvidence,
      violatedRule: f.violatedRule,
      recommendedRemediation: f.recommendedRemediation,
      inspectorNotes: f.inspectorNotes,
    });
  };

  const handleSaveEdit = async (findingId: number) => {
    if (!editDraft) return;
    setSavingFindingId(findingId);
    setWorkspaceNotice(null);
    try {
      const res = await updateFinding(findingId, editDraft);
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: inspection.findings.map((f) =>
          f.id === findingId ? res.finding : f
        ),
      });
      setEditingFindingId(null);
      setEditDraft(null);
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to save finding edits.',
      });
    } finally {
      setSavingFindingId(null);
    }
  };

  const handleDeleteFinding = async (findingId: number) => {
    setSavingFindingId(findingId);
    setWorkspaceNotice(null);
    try {
      const res = await deleteFinding(findingId);
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: inspection.findings.filter((f) => f.id !== findingId),
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to remove finding.',
      });
    } finally {
      setSavingFindingId(null);
    }
  };

  const handleCaptureForManualFinding = () => {
    if (!videoRef.current || !activeVideoSrc || videoLoadError) return;
    try {
      const { dataUrl } = drawVideoFrameToDataUrl(videoRef.current);
      setNewFinding((prev) => ({
        ...prev,
        timestamp: formatSecondsToTimestamp(videoRef.current?.currentTime ?? currentTime),
        thumbnailDataUrl: dataUrl,
      }));
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message:
          err instanceof Error ? err.message : 'Unable to capture current video frame.',
      });
    }
  };

  const handleCreateManualFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFinding.issueTitle.trim()) return;
    setCreatingFinding(true);
    setWorkspaceNotice(null);
    try {
      const res = await createManualFinding(inspection.id, newFinding);
      const merged = [...inspection.findings, res.finding].sort(
        (a, b) => a.timestampSeconds - b.timestampSeconds
      );
      onInspectionUpdated({
        ...inspection,
        complianceScore: res.complianceScore,
        findings: merged,
      });
      setShowAddFinding(false);
      setNewFinding({
        timestamp: formatSecondsToTimestamp(currentTime),
        issueTitle: '',
        severity: 'Major',
        visualEvidence: '',
        audioTranscriptQuote: '',
        violatedRule: '',
        recommendedRemediation: '',
        inspectorNotes: '',
        thumbnailDataUrl: null,
      });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to log manual finding.',
      });
    } finally {
      setCreatingFinding(false);
    }
  };

  const handleStatusChange = async (status: InspectionStatus) => {
    try {
      await updateInspection(inspection.id, { status });
      onInspectionUpdated({ ...inspection, status });
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Failed to update inspection status.',
      });
    }
  };

  const executeWorkspaceExport = async (type: 'sheets' | 'docs') => {
    setExportingType(type);
    setWorkspaceNotice(null);
    try {
      let token = getWorkspaceAccessToken();
      if (!token) {
        token = await refreshWorkspaceAccessToken();
      }

      if (type === 'sheets') {
        const result = await exportInspectionToGoogleSheets(inspection, token);
        await updateInspection(inspection.id, { sheetUrl: result.spreadsheetUrl });
        onInspectionUpdated({
          ...inspection,
          sheetUrl: result.spreadsheetUrl,
        });
        setWorkspaceNotice({
          tone: 'success',
          message: `Google Sheet created with ${inspection.findings.length} compliance log row(s).`,
          url: result.spreadsheetUrl,
          linkLabel: 'Open Google Sheet',
        });
      } else {
        const result = await exportInspectionToGoogleDocs(inspection, token);
        await updateInspection(inspection.id, { docUrl: result.documentUrl });
        onInspectionUpdated({
          ...inspection,
          docUrl: result.documentUrl,
        });
        setWorkspaceNotice({
          tone: 'success',
          message:
            result.embeddedThumbnailsCount > 0
              ? `Executive compliance report compiled in Google Docs with ${result.embeddedThumbnailsCount} embedded frame snapshot(s).`
              : 'Executive compliance report compiled in Google Docs.',
          url: result.documentUrl,
          linkLabel: 'Open Google Doc Report',
        });
      }
      setConfirmExportType(null);
    } catch (err) {
      setWorkspaceNotice({
        tone: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Google Workspace export failed. Please try again.',
      });
      setConfirmExportType(null);
    } finally {
      setExportingType(null);
    }
  };

  const timelineDuration = useMemo(() => {
    if (duration > 0) return duration;
    const maxFindingSec = inspection.findings.reduce(
      (max, f) => Math.max(max, f.timestampSeconds),
      0
    );
    return Math.max(100, maxFindingSec + 12);
  }, [duration, inspection.findings]);

  return (
    <div className="space-y-5">
      {/* Top Workspace Header Bar */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-5 py-4 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1 min-h-[36px] text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Inspections
              </button>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
                INS-{String(inspection.id).padStart(4, '0')}
              </span>
            </div>

            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {inspection.projectName}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{inspection.siteLocation}</span>
              <span aria-hidden="true">·</span>
              <span>Inspector: {inspection.inspectorName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{inspection.inspectionDate}</span>
              <span aria-hidden="true">·</span>
              <span>{inspection.category}</span>
            </p>
          </div>

          {/* Live Compliance Score + Export Controls */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className={`flex items-center gap-3 rounded-md border px-3.5 py-2 ${scoreMeta.border} ${scoreMeta.bg}`}
            >
              <div>
                <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-none">
                  Compliance Score
                </p>
                <p className={`mt-1 text-xs font-semibold ${scoreMeta.color} leading-none`}>
                  {scoreMeta.label}
                </p>
              </div>
              <span
                className={`font-mono text-2xl font-bold tabular-nums leading-none ${scoreMeta.color}`}
              >
                {inspection.complianceScore}%
              </span>
            </div>

            <select
              aria-label="Inspection Status"
              value={inspection.status}
              onChange={(e) => handleStatusChange(e.target.value as InspectionStatus)}
              className="min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            >
              <option value="Draft">Status: Draft</option>
              <option value="In Review">Status: In Review</option>
              <option value="Completed">Status: Completed</option>
            </select>

            <button
              type="button"
              onClick={() => setShowRulesDrawer((v) => !v)}
              className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Rules ({inspection.complianceRules.length})
            </button>

            <button
              type="button"
              onClick={() => setConfirmExportType('sheets')}
              disabled={exportingType !== null}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-md border border-emerald-700/30 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export to Google Sheets
            </button>

            <button
              type="button"
              onClick={() => setConfirmExportType('docs')}
              disabled={exportingType !== null}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-md bg-slate-900 dark:bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <FileText className="h-3.5 w-3.5" />
              Generate Docs Report
            </button>
          </div>
        </div>

        {(inspection.sheetUrl || inspection.docUrl) && (
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
            <span className="font-medium text-slate-500 dark:text-slate-400">
              Saved Exports:
            </span>
            {inspection.sheetUrl && (
              <a
                href={inspection.sheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Google Sheets Inspection Log
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {inspection.docUrl && (
              <a
                href={inspection.docUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-blue-700 dark:text-blue-400 hover:underline"
              >
                <FileText className="h-3.5 w-3.5" />
                Google Docs Client Report
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Inline Feedback Banner */}
      {workspaceNotice && (
        <div
          className={`rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm ${
            workspaceNotice.tone === 'success'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
          }`}
        >
          <span>{workspaceNotice.message}</span>
          <div className="flex items-center gap-3">
            {workspaceNotice.url && (
              <a
                href={workspaceNotice.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline"
              >
                {workspaceNotice.linkLabel || 'Open'}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setWorkspaceNotice(null)}
              className="text-current opacity-70 hover:opacity-100"
              aria-label="Dismiss notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Rules Drawer */}
      {showRulesDrawer && (
        <RulesSidebar
          checklistTitle={inspection.checklistTitle}
          rules={inspection.complianceRules}
          collapsed={false}
          onToggleCollapse={() => setShowRulesDrawer(false)}
        />
      )}

      {/* Split-Screen Review Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT PANEL: Video Player / Frame Stage + Marker Scrub Bar + Synchronized Transcript */}
        <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-5">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="relative bg-slate-950 aspect-video flex items-center justify-center overflow-hidden">
              {activeVideoSrc && !videoLoadError ? (
                <video
                  ref={videoRef}
                  src={activeVideoSrc}
                  preload="auto"
                  playsInline
                  controls
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration || 0;
                    setDuration(dur);
                    const initialSec = Math.max(
                      0.6,
                      inspection.findings[0]?.timestampSeconds || 1.0
                    );
                    if (e.currentTarget.currentTime < 0.4 && dur > 0.6) {
                      try {
                        e.currentTarget.currentTime = Math.min(
                          initialSec,
                          Math.max(0.6, dur - 0.25)
                        );
                        setCurrentTime(e.currentTarget.currentTime);
                      } catch {
                        // ignore
                      }
                    }
                  }}
                  onLoadedData={() => {
                    const hasMissing = inspection.findings.some(
                      (f) => !f.thumbnailDataUrl
                    );
                    if (
                      hasMissing &&
                      autoCaptureRanForInspectionRef.current !== inspection.id
                    ) {
                      autoCaptureRanForInspectionRef.current = inspection.id;
                      handleAutoCaptureAllFrames(false);
                    }
                  }}
                  onError={() => {
                    setVideoLoadError(true);
                  }}
                  className="h-full w-full object-contain"
                />
              ) : selectedFinding?.thumbnailDataUrl ? (
                <div className="relative h-full w-full">
                  <img
                    src={selectedFinding.thumbnailDataUrl}
                    alt={`Frame snapshot for ${selectedFinding.issueTitle}`}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent px-4 py-3 text-white flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-amber-300 tabular-nums">
                        {selectedFinding.timestamp} · {selectedFinding.findingCode} · Captured Frame Snapshot
                      </p>
                      <p className="text-sm font-semibold truncate">
                        {selectedFinding.issueTitle}
                      </p>
                    </div>
                    {videoLoadError && (
                      <label className="inline-flex items-center gap-1.5 rounded bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-900 hover:bg-white cursor-pointer shrink-0">
                        <Upload className="h-3 w-3" />
                        Relink Video
                        <input
                          type="file"
                          accept="video/mp4,video/quicktime,video/webm,video/*"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleRelinkLocalVideoFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <div className="px-6 py-6 text-center space-y-3 max-w-md">
                  {selectedFinding ? (
                    <div className="space-y-1.5">
                      <p className="font-mono text-xs font-semibold text-amber-400 tabular-nums">
                        {selectedFinding.timestamp} · {selectedFinding.findingCode} · {selectedFinding.severity}
                      </p>
                      <p className="text-sm font-bold text-white">
                        {selectedFinding.issueTitle}
                      </p>
                      <p className="text-xs text-slate-300 line-clamp-2">
                        {selectedFinding.visualEvidence}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Select a finding marker below to inspect captured frame evidence.
                    </p>
                  )}

                  {videoLoadError && (
                    <div className="pt-1">
                      <label className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 hover:bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer transition-colors">
                        <Upload className="h-3.5 w-3.5" />
                        Attach Local Video to Play &amp; Auto-Capture {inspection.findings.length} Frames
                        <input
                          type="file"
                          accept="video/mp4,video/quicktime,video/webm,video/*"
                          className="sr-only"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleRelinkLocalVideoFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Timeline Scrub Bar with Severity Markers + Auto-Capture */}
            <div className="px-4 py-3.5 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Hazard Timeline Markers
                </span>
                <div className="flex items-center gap-3">
                  {activeVideoSrc && !videoLoadError && inspection.findings.length > 0 && (
                    <button
                      type="button"
                      disabled={autoCapturingAll}
                      onClick={() => handleAutoCaptureAllFrames(true)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                    >
                      {autoCapturingAll ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          {autoCaptureProgress
                            ? `Capturing (${autoCaptureProgress.done}/${autoCaptureProgress.total})...`
                            : 'Capturing...'}
                        </>
                      ) : (
                        <>
                          <Camera className="h-3 w-3" />
                          {capturedThumbnailsCount === inspection.findings.length
                            ? 'Recapture All Frames'
                            : 'Auto-Capture Frames'}
                        </>
                      )}
                    </button>
                  )}
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatSecondsToTimestamp(currentTime)} /{' '}
                    {formatSecondsToTimestamp(timelineDuration)}
                  </span>
                </div>
              </div>

              <div className="relative h-8 flex items-center">
                <div
                  className="relative w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 cursor-pointer"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(
                      0,
                      Math.min(1, (e.clientX - rect.left) / rect.width)
                    );
                    seekToTimestamp(ratio * timelineDuration);
                  }}
                >
                  <div
                    className="h-full rounded-full bg-slate-600 dark:bg-slate-400"
                    style={{
                      width: `${Math.min(100, (currentTime / timelineDuration) * 100)}%`,
                    }}
                  />

                  {inspection.findings.map((f) => {
                    const leftPct = Math.max(
                      2,
                      Math.min(98, (f.timestampSeconds / timelineDuration) * 100)
                    );
                    const isSelected = selectedFindingId === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          seekToTimestamp(f.timestampSeconds, f.id);
                        }}
                        title={`${f.timestamp} · ${f.severity} — ${f.issueTitle}`}
                        style={{ left: `${leftPct}%` }}
                        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform ${
                          isSelected
                            ? 'h-4 w-4 ring-2 ring-slate-900 dark:ring-white scale-110 z-10'
                            : 'h-3.5 w-3.5 hover:scale-125'
                        } ${markerColorClass(
                          f.severity,
                          f.reviewStatus === 'Dismissed'
                        )}`}
                        aria-label={`Jump to ${f.timestamp}: ${f.issueTitle}`}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-red-600" /> Critical
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-500" /> Major
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-blue-500" /> Minor
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" /> Compliant
                  </span>
                </div>
                <span className="font-mono tabular-nums">
                  {capturedThumbnailsCount}/{inspection.findings.length} frames
                </span>
              </div>
            </div>
          </div>

          {/* Synchronized Searchable Audio Transcript */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  Synchronized Transcript
                </h2>
                {(hasNonEnglishText || translatingToEnglish) && (
                  <button
                    type="button"
                    disabled={translatingToEnglish}
                    onClick={handleNormalizeToEnglish}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
                  >
                    {translatingToEnglish ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Translating to English...
                      </>
                    ) : (
                      <>
                        <Languages className="h-3 w-3" />
                        Translate to English
                      </>
                    )}
                  </button>
                )}
              </div>
              <div className="relative flex-1 max-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={transcriptSearch}
                  onChange={(e) => setTranscriptSearch(e.target.value)}
                  placeholder="Search narration..."
                  className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {filteredTranscript.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {inspection.transcript.length === 0
                    ? 'No spoken transcript segments were recorded for this walkthrough.'
                    : 'No transcript lines match your search.'}
                </div>
              ) : (
                filteredTranscript.map((seg, idx) => {
                  const isActive =
                    !transcriptSearch && idx === activeTranscriptIndex;
                  return (
                    <button
                      key={`${seg.timestamp}-${idx}`}
                      type="button"
                      onClick={() => seekToTimestamp(seg.seconds)}
                      className={`w-full min-h-[44px] text-left px-4 py-2.5 flex items-start gap-3 transition-colors ${
                        isActive
                          ? 'bg-amber-50/70 dark:bg-amber-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums shrink-0 pt-0.5">
                        {seg.timestamp}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                          {seg.text}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* RIGHT PANEL: Filterable Severity Cards + Captured Frame Thumbnails + Inline Editing */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {SEVERITIES.map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`min-h-[36px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      severityFilter === sev
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {sev} ({severityCounts[sev]})
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  setNewFinding((prev) => ({
                    ...prev,
                    timestamp: formatSecondsToTimestamp(currentTime),
                  }));
                  setShowAddFinding((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Manual Finding
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Review State:</span>
                {STATUS_FILTERS.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReviewStatusFilter(st)}
                    className={`rounded px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                      reviewStatusFilter === st
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Showing {filteredFindings.length} of {inspection.findings.length}
              </span>
            </div>
          </div>

          {/* Add Manual Finding Form */}
          {showAddFinding && (
            <form
              onSubmit={handleCreateManualFinding}
              className="rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Log Manual Compliance Finding
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAddFinding(false)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Issue Title
                  </label>
                  <input
                    type="text"
                    required
                    value={newFinding.issueTitle}
                    onChange={(e) =>
                      setNewFinding({ ...newFinding, issueTitle: e.target.value })
                    }
                    placeholder="e.g., Missing knockout plug on sub-panel B"
                    className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Timestamp
                    </label>
                    <input
                      type="text"
                      value={newFinding.timestamp}
                      onChange={(e) =>
                        setNewFinding({ ...newFinding, timestamp: e.target.value })
                      }
                      placeholder="00:00"
                      className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Severity
                    </label>
                    <select
                      value={newFinding.severity}
                      onChange={(e) =>
                        setNewFinding({
                          ...newFinding,
                          severity: e.target.value as FindingSeverity,
                        })
                      }
                      className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100"
                    >
                      <option value="Critical">Critical</option>
                      <option value="Major">Major</option>
                      <option value="Minor">Minor</option>
                      <option value="Compliant">Compliant</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Violated Rule / Clause
                  </label>
                  <input
                    type="text"
                    value={newFinding.violatedRule}
                    onChange={(e) =>
                      setNewFinding({ ...newFinding, violatedRule: e.target.value })
                    }
                    placeholder="e.g., OSHA-1926.405(b)"
                    className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Recommended Remediation
                  </label>
                  <input
                    type="text"
                    value={newFinding.recommendedRemediation}
                    onChange={(e) =>
                      setNewFinding({
                        ...newFinding,
                        recommendedRemediation: e.target.value,
                      })
                    }
                    placeholder="Action required to resolve issue"
                    className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Visual Evidence
                  </label>
                  <textarea
                    rows={2}
                    value={newFinding.visualEvidence}
                    onChange={(e) =>
                      setNewFinding({ ...newFinding, visualEvidence: e.target.value })
                    }
                    placeholder="What is visible in the frame..."
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Inspector Notes
                  </label>
                  <textarea
                    rows={2}
                    value={newFinding.inspectorNotes}
                    onChange={(e) =>
                      setNewFinding({ ...newFinding, inspectorNotes: e.target.value })
                    }
                    placeholder="Additional field context..."
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {activeVideoSrc && !videoLoadError && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleCaptureForManualFinding}
                    className="inline-flex items-center gap-1.5 min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {newFinding.thumbnailDataUrl
                      ? 'Recapture Current Frame'
                      : 'Capture Current Video Frame'}
                  </button>
                  {newFinding.thumbnailDataUrl && (
                    <img
                      src={newFinding.thumbnailDataUrl}
                      alt="Captured manual finding frame"
                      className="h-12 w-20 rounded border border-slate-200 dark:border-slate-700 object-cover"
                    />
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddFinding(false)}
                  className="min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingFinding}
                  className="min-h-[40px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 disabled:opacity-60"
                >
                  {creatingFinding ? 'Saving...' : 'Save Finding'}
                </button>
              </div>
            </form>
          )}

          {/* Findings List */}
          {filteredFindings.length === 0 ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-12 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No findings match the selected filter
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Switch severity or review status filters to view other logged items.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredFindings.map((finding) => {
                const isSelected = selectedFindingId === finding.id;
                const isEditing = editingFindingId === finding.id && editDraft !== null;
                const isDismissed = finding.reviewStatus === 'Dismissed';
                const isSaving = savingFindingId === finding.id;
                const isCapturing = capturingFindingId === finding.id;

                return (
                  <article
                    key={finding.id}
                    className={`rounded-lg border bg-white dark:bg-slate-900 p-4 sm:p-5 transition-colors ${
                      isSelected
                        ? 'border-slate-900 dark:border-amber-500'
                        : 'border-slate-200 dark:border-slate-800'
                    } ${isDismissed ? 'opacity-65' : ''}`}
                  >
                    {/* Card Header */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              seekToTimestamp(finding.timestampSeconds, finding.id)
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-400 transition-colors tabular-nums"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            {finding.timestamp}
                          </button>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {finding.findingCode}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                          <SeverityTag severity={finding.severity} />
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={`font-medium ${
                              finding.reviewStatus === 'Verified'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : finding.reviewStatus === 'Dismissed'
                                ? 'text-slate-500 dark:text-slate-500 line-through'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {finding.reviewStatus}
                          </span>
                        </div>

                        {!isEditing && (
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                            {finding.issueTitle}
                          </h3>
                        )}
                      </div>

                      {/* Quick Action Controls */}
                      {!isEditing && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {activeVideoSrc && !videoLoadError && (
                            <button
                              type="button"
                              disabled={isCapturing || isSaving}
                              onClick={() => handleCaptureFindingFrame(finding)}
                              className="inline-flex items-center gap-1 min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                              title="Capture frame snapshot at this timestamp"
                            >
                              {isCapturing ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Camera className="h-3.5 w-3.5" />
                              )}
                              {finding.thumbnailDataUrl ? 'Recapture' : 'Capture Frame'}
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              handleQuickReviewStatus(
                                finding,
                                finding.reviewStatus === 'Verified'
                                  ? 'Pending'
                                  : 'Verified'
                              )
                            }
                            className={`inline-flex items-center gap-1 min-h-[36px] rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              finding.reviewStatus === 'Verified'
                                ? 'border-emerald-600 bg-emerald-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                            {finding.reviewStatus === 'Verified' ? 'Verified' : 'Verify'}
                          </button>

                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              handleQuickReviewStatus(
                                finding,
                                finding.reviewStatus === 'Dismissed'
                                  ? 'Pending'
                                  : 'Dismissed'
                              )
                            }
                            className={`inline-flex items-center gap-1 min-h-[36px] rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              finding.reviewStatus === 'Dismissed'
                                ? 'border-slate-500 bg-slate-600 text-white'
                                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            {finding.reviewStatus === 'Dismissed' ? 'Restore' : 'Dismiss'}
                          </button>

                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => startEditingFinding(finding)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            aria-label="Edit finding"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleDeleteFinding(finding.id)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 p-1.5 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            aria-label="Delete finding"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Body: View vs Inline Edit */}
                    {isEditing && editDraft ? (
                      <div className="mt-4 space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="sm:col-span-2 space-y-1">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Issue Title
                            </label>
                            <input
                              type="text"
                              value={editDraft.issueTitle}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, issueTitle: e.target.value })
                              }
                              className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Severity
                            </label>
                            <select
                              value={editDraft.severity}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  severity: e.target.value as FindingSeverity,
                                })
                              }
                              className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-sm text-slate-900 dark:text-slate-100"
                            >
                              <option value="Critical">Critical</option>
                              <option value="Major">Major</option>
                              <option value="Minor">Minor</option>
                              <option value="Compliant">Compliant</option>
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Violated Rule
                          </label>
                          <input
                            type="text"
                            value={editDraft.violatedRule}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, violatedRule: e.target.value })
                            }
                            className="w-full min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Visual Evidence
                          </label>
                          <textarea
                            rows={2}
                            value={editDraft.visualEvidence}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, visualEvidence: e.target.value })
                            }
                            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Recommended Remediation
                          </label>
                          <textarea
                            rows={2}
                            value={editDraft.recommendedRemediation}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                recommendedRemediation: e.target.value,
                              })
                            }
                            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Manual Inspector Notes
                          </label>
                          <textarea
                            rows={2}
                            value={editDraft.inspectorNotes}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, inspectorNotes: e.target.value })
                            }
                            placeholder="Add contractor instructions, follow-up dates, or verification notes..."
                            className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFindingId(null);
                              setEditDraft(null);
                            }}
                            className="min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleSaveEdit(finding.id)}
                            className="min-h-[40px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 disabled:opacity-60"
                          >
                            {isSaving ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3.5 text-xs">
                        {/* Captured Frame Snapshot Row */}
                        {finding.thumbnailDataUrl && (
                          <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-1">
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxImage({
                                  src: finding.thumbnailDataUrl!,
                                  title: finding.issueTitle,
                                  timestamp: finding.timestamp,
                                })
                              }
                              className="group relative w-full sm:w-44 aspect-video rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 shrink-0 text-left"
                            >
                              <img
                                src={finding.thumbnailDataUrl}
                                alt={`Video frame at ${finding.timestamp} for ${finding.issueTitle}`}
                                className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform"
                              />
                              <span className="absolute bottom-1.5 right-1.5 rounded bg-slate-950/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums">
                                {finding.timestamp}
                              </span>
                            </button>

                            <div className="space-y-1 min-w-0">
                              <p className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                                <ImageIcon className="h-3.5 w-3.5 text-slate-400" />
                                Captured Frame Evidence
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Included automatically when exporting the executive report to Google Docs.
                              </p>
                              <div className="flex items-center gap-3 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxImage({
                                      src: finding.thumbnailDataUrl!,
                                      title: finding.issueTitle,
                                      timestamp: finding.timestamp,
                                    })
                                  }
                                  className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                                >
                                  Expand Frame
                                </button>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleRemoveFindingThumbnail(finding)}
                                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <p className="font-semibold text-slate-500 dark:text-slate-400">
                              Visual Evidence
                            </p>
                            <p className="mt-1 leading-relaxed text-slate-800 dark:text-slate-200">
                              {finding.visualEvidence}
                            </p>
                          </div>
                          <div>
                            <p className="font-semibold text-slate-500 dark:text-slate-400">
                              Audio Transcript Quote
                            </p>
                            <p className="mt-1 leading-relaxed italic text-slate-700 dark:text-slate-300">
                              &ldquo;{finding.audioTranscriptQuote}&rdquo;
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-3">
                          <div>
                            <p className="font-semibold text-slate-500 dark:text-slate-400">
                              Matched Compliance Rule
                            </p>
                            <p className="mt-1 font-mono text-slate-800 dark:text-slate-200">
                              {finding.violatedRule}
                            </p>
                          </div>
                          <div>
                            <p className="font-semibold text-slate-500 dark:text-slate-400">
                              Recommended Remediation
                            </p>
                            <p className="mt-1 leading-relaxed text-slate-800 dark:text-slate-200">
                              {finding.recommendedRemediation}
                            </p>
                          </div>
                        </div>

                        {finding.inspectorNotes && (
                          <div className="border-t border-slate-100 dark:border-slate-800/80 pt-2.5">
                            <p className="font-semibold text-slate-500 dark:text-slate-400">
                              Inspector Notes
                            </p>
                            <p className="mt-1 leading-relaxed text-slate-800 dark:text-slate-200">
                              {finding.inspectorNotes}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Modal for Captured Frame Snapshot */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="w-full max-w-3xl rounded-lg border border-slate-700 bg-slate-900 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 text-white">
              <div className="min-w-0">
                <p className="font-mono text-xs text-amber-400 tabular-nums">
                  Timestamp {lightboxImage.timestamp}
                </p>
                <p className="text-sm font-semibold truncate">{lightboxImage.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
                aria-label="Close snapshot preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center">
              <img
                src={lightboxImage.src}
                alt={lightboxImage.title}
                className="max-h-[75vh] w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Dialogs before Creating Google Sheets / Docs */}
      <ConfirmDialog
        open={confirmExportType === 'sheets'}
        title="Create Google Sheets Inspection Log?"
        description={`This will create a new formatted Google Sheet in your Google account containing all ${inspection.findings.length} logged finding(s) for "${inspection.projectName}".`}
        details={[
          `Spreadsheet title: SiteCheck AI Log — ${inspection.projectName} (${inspection.inspectionDate})`,
          'Columns: Inspection ID, Date, Site, Timestamp, Issue Title, Severity, Violated Rule, Audio Quote, Remediation, Status',
          'The generated Google Sheet link will also be saved to this inspection record.',
        ]}
        confirmLabel="Export to Google Sheets"
        loading={exportingType === 'sheets'}
        onConfirm={() => executeWorkspaceExport('sheets')}
        onCancel={() => setConfirmExportType(null)}
      />

      <ConfirmDialog
        open={confirmExportType === 'docs'}
        title="Generate Executive Report in Google Docs?"
        description={`This will create a new client-ready Google Doc compliance report in your Google account for "${inspection.projectName}".`}
        details={[
          `Document title: SiteCheck AI Compliance Report — ${inspection.projectName} (${inspection.inspectionDate})`,
          `Includes cover summary, overall Compliance Score (${inspection.complianceScore}%), Critical & Major hazard breakdown, and Contractor/Client sign-off block.`,
          capturedThumbnailsCount > 0
            ? `Embeds ${capturedThumbnailsCount} captured finding frame thumbnail(s) directly inside the report.`
            : 'Tip: Capture video frame thumbnails on findings to include visual snapshots inside your Google Doc.',
        ]}
        confirmLabel="Generate Google Doc"
        loading={exportingType === 'docs'}
        onConfirm={() => executeWorkspaceExport('docs')}
        onCancel={() => setConfirmExportType(null)}
      />
    </div>
  );
};
