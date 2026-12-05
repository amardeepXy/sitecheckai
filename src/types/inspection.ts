export type InspectionCategory =
  | 'Electrical'
  | 'Fire Safety'
  | 'Structural'
  | 'General Property';

export type FindingSeverity = 'Critical' | 'Major' | 'Minor' | 'Compliant';

export type ReviewStatus = 'Pending' | 'Verified' | 'Dismissed';

export type InspectionStatus = 'Draft' | 'In Review' | 'Completed';

export interface ComplianceRule {
  code: string;
  category: string;
  title: string;
  requirement: string;
  defaultSeverity: FindingSeverity;
}

export interface TranscriptSegment {
  timestamp: string; // MM:SS
  seconds: number;
  speaker: string;
  text: string;
}

export interface FindingRecord {
  id: number;
  inspectionId: number;
  findingCode: string;
  timestamp: string;
  timestampSeconds: number;
  issueTitle: string;
  severity: FindingSeverity;
  visualEvidence: string;
  audioTranscriptQuote: string;
  violatedRule: string;
  recommendedRemediation: string;
  reviewStatus: ReviewStatus;
  inspectorNotes: string;
  thumbnailDataUrl?: string | null;
  thumbnailExportUrl?: string | null;
  createdAt: string;
}

export interface InspectionSummary {
  id: number;
  projectName: string;
  siteLocation: string;
  inspectorName: string;
  inspectionDate: string;
  category: InspectionCategory;
  checklistTitle: string;
  complianceScore: number;
  status: InspectionStatus;
  videoFilename: string | null;
  sheetUrl: string | null;
  docUrl: string | null;
  createdAt: string;
  updatedAt: string;
  findingCounts: {
    critical: number;
    major: number;
    minor: number;
    compliant: number;
    total: number;
  };
}

export interface InspectionDetail {
  id: number;
  projectName: string;
  siteLocation: string;
  inspectorName: string;
  inspectionDate: string;
  category: InspectionCategory;
  checklistTitle: string;
  complianceRules: ComplianceRule[];
  videoFilename: string | null;
  videoMimeType: string | null;
  mediaUrl: string | null;
  transcript: TranscriptSegment[];
  complianceScore: number;
  status: InspectionStatus;
  sheetUrl: string | null;
  docUrl: string | null;
  createdAt: string;
  updatedAt: string;
  findings: FindingRecord[];
}

export function parseTimestampToSeconds(ts: string): number {
  const cleaned = ts.trim();
  const parts = cleaned.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) {
    return Math.max(0, parts[0] * 60 + parts[1]);
  }
  if (parts.length === 3) {
    return Math.max(0, parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  return 0;
}

export function formatSecondsToTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeComplianceScore(
  findings: Array<{ severity: FindingSeverity; reviewStatus: ReviewStatus }>
): number {
  const activeFindings = findings.filter((f) => f.reviewStatus !== 'Dismissed');
  if (activeFindings.length === 0) {
    return 100;
  }

  let totalPenalty = 0;
  let compliantCount = 0;

  for (const item of activeFindings) {
    const isVerified = item.reviewStatus === 'Verified';
    if (item.severity === 'Critical') {
      totalPenalty += isVerified ? 17 : 20;
    } else if (item.severity === 'Major') {
      totalPenalty += isVerified ? 8 : 10;
    } else if (item.severity === 'Minor') {
      totalPenalty += isVerified ? 3 : 4;
    } else if (item.severity === 'Compliant') {
      compliantCount += 1;
      // Verified compliant items carry 0 penalty; unverified (Pending) compliant items carry a minor 2-pt pending deduction
      totalPenalty += isVerified ? 0 : 2;
    }
  }

  // For compact walkthroughs (<= 4 active findings), use a 100-point baseline so
  // 1 Critical (20) + 1 Major (10) + 1 Minor (4) + 1 Verified Compliant (0) = 66%,
  // and dismissing the Major finding lifts the score to 76%.
  // For longer walkthroughs (e.g. 15 findings across a 16-minute video), normalize
  // by total inspected checkpoints and compliant observations so scores never floor at 0%.
  const baseCapacity =
    activeFindings.length <= 4
      ? 100
      : Math.max(100, activeFindings.length * 16 + compliantCount * 8);

  const ratio = totalPenalty / baseCapacity;
  let rawScore: number;
  if (ratio <= 0.75) {
    rawScore = 100 * (1 - ratio);
  } else {
    // Smooth asymptotic curve for high-hazard-density inspections so non-dismissed sets never flatline at 0%
    const scoreAtThreshold = 25;
    const excessRatio = ratio - 0.75;
    rawScore = scoreAtThreshold / (1 + excessRatio * 2.2);
  }

  return Math.max(5, Math.min(100, Math.round(rawScore)));
}
