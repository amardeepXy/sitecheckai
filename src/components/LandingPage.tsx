import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Info,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import heroSiteInspectionImg from '../assets/images/hero_site_inspection_1796486183697.jpg';
import demoElectricalImg from '../assets/images/demo_frame_electrical_1796486183675.jpg';
import demoEgressImg from '../assets/images/demo_frame_egress_1796486185071.jpg';
import demoCordImg from '../assets/images/demo_frame_cord_1796486185536.jpg';
import demoExtinguisherImg from '../assets/images/demo_frame_extinguisher_1796486185852.jpg';
import {
  computeComplianceScore,
  type FindingSeverity,
  type ReviewStatus,
  type TranscriptSegment,
} from '../types/inspection.ts';

interface LandingPageProps {
  isAuthenticated: boolean;
  signingIn: boolean;
  authError: string | null;
  onLaunchWorkspace: () => void;
}

interface DemoFinding {
  id: string;
  findingCode: string;
  timestamp: string;
  timestampSeconds: number;
  issueTitle: string;
  severity: FindingSeverity;
  penaltyPoints: number;
  violatedRule: string;
  visualEvidence: string;
  recommendedRemediation: string;
  reviewStatus: ReviewStatus;
  imageUrl: string;
  imageAlt: string;
}

const DEMO_DURATION_SECONDS = 100;

const INITIAL_DEMO_FINDINGS: DemoFinding[] = [
  {
    id: 'demo-1',
    findingCode: 'FND-001',
    timestamp: '00:18',
    timestampSeconds: 18,
    issueTitle: 'Exposed live busbars on distribution panel MDP-2',
    severity: 'Critical',
    penaltyPoints: 20,
    violatedRule: 'OSHA-1926.405(b) — Electrical Panel Enclosure & Cover Integrity',
    visualEvidence:
      'Main electrical distribution cabinet MDP-2 has an unsecured dead-front cover with open breaker slots exposing energized 277V internal copper busbars.',
    recommendedRemediation:
      'Install UL-listed breaker filler plates, bolt dead-front cover securely, and restrict access until verified by a licensed electrician.',
    reviewStatus: 'Pending',
    imageUrl: demoElectricalImg,
    imageAlt:
      'Captured walkthrough frame showing electrical distribution panel MDP-2 with cover removed and exposed copper busbars',
  },
  {
    id: 'demo-2',
    findingCode: 'FND-002',
    timestamp: '00:42',
    timestampSeconds: 42,
    issueTitle: 'Stacked drywall pallets obstructing East Corridor fire exit',
    severity: 'Major',
    penaltyPoints: 10,
    violatedRule: 'NFPA-101-7.1.10 — Egress Corridors & Exit Door Clearance',
    visualEvidence:
      'Three stacked drywall pallets and packaging cartons block approximately 70% of the egress doorway width directly beneath the illuminated EXIT sign.',
    recommendedRemediation:
      'Relocate all pallets and staging stock to the loading bay immediately and maintain a 36-inch minimum unobstructed egress clearance.',
    reviewStatus: 'Pending',
    imageUrl: demoEgressImg,
    imageAlt:
      'Captured walkthrough frame showing stacked drywall pallets and supply cartons blocking a commercial fire exit door',
  },
  {
    id: 'demo-3',
    findingCode: 'FND-003',
    timestamp: '01:07',
    timestampSeconds: 67,
    issueTitle: 'Unprotected temporary extension cord crossing main walkway',
    severity: 'Minor',
    penaltyPoints: 4,
    violatedRule: 'OSHA-1926.25(a) — Housekeeping & Trip Hazard Prevention',
    visualEvidence:
      'A 12-gauge yellow temporary power cord lies loosely across the raw concrete service corridor with no beveled cable ramp or overhead hooks.',
    recommendedRemediation:
      'Elevate the temporary power cord overhead using insulated J-hooks at least 7 feet above floor level or install a high-visibility cable ramp.',
    reviewStatus: 'Pending',
    imageUrl: demoCordImg,
    imageAlt:
      'Captured walkthrough frame showing a yellow temporary extension cord snaking across a concrete service corridor walkway',
  },
  {
    id: 'demo-4',
    findingCode: 'FND-004',
    timestamp: '01:28',
    timestampSeconds: 88,
    issueTitle: 'Stairwell C fire extinguisher mounted, pressurized, and tagged',
    severity: 'Compliant',
    penaltyPoints: 0,
    violatedRule: 'OSHA-1926.150(c) — Fire Extinguisher Accessibility & Tag',
    visualEvidence:
      '10-lb ABC dry chemical fire extinguisher is securely bracket-mounted beside the clear stairwell door with green pressure gauge and current inspection tag.',
    recommendedRemediation:
      'No corrective action required. Continue monthly visual checks and scheduled annual professional servicing.',
    reviewStatus: 'Verified',
    imageUrl: demoExtinguisherImg,
    imageAlt:
      'Captured walkthrough frame showing a wall-mounted red ABC fire extinguisher with inspection tag beside an unobstructed stairwell door',
  },
];

const DEMO_TRANSCRIPT: Array<TranscriptSegment & { findingId?: string }> = [
  {
    timestamp: '00:08',
    seconds: 8,
    speaker: 'Inspector',
    text: 'Starting walkthrough in Building C East Electrical Room. Main distribution panel MDP-2 is straight ahead.',
  },
  {
    timestamp: '00:18',
    seconds: 18,
    speaker: 'Inspector',
    findingId: 'demo-1',
    text: 'Hold on — dead-front cover on panel MDP-2 is unbolted and missing breaker blanks, leaving live 277-volt busbars exposed.',
  },
  {
    timestamp: '00:42',
    seconds: 42,
    speaker: 'Inspector',
    findingId: 'demo-2',
    text: 'Moving toward the east egress corridor. Several drywall pallets are stacked directly in front of the fire exit door.',
  },
  {
    timestamp: '01:07',
    seconds: 67,
    speaker: 'Inspector',
    findingId: 'demo-3',
    text: 'Down the service hallway, a temporary yellow extension cord runs across the main walkway without a cable ramp.',
  },
  {
    timestamp: '01:28',
    seconds: 88,
    speaker: 'Inspector',
    findingId: 'demo-4',
    text: 'Checking the ABC fire extinguisher mounted by stairwell C. Gauge is in the green zone and the monthly inspection tag is signed.',
  },
];

function severityMarkerColor(severity: FindingSeverity, dismissed: boolean): string {
  if (dismissed) return 'bg-slate-400 dark:bg-slate-600';
  if (severity === 'Critical') return 'bg-red-600';
  if (severity === 'Major') return 'bg-amber-500';
  if (severity === 'Minor') return 'bg-blue-500';
  return 'bg-emerald-500';
}

function DemoSeverityTag({ severity }: { severity: FindingSeverity }) {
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

export const LandingPage: React.FC<LandingPageProps> = ({
  isAuthenticated,
  signingIn,
  authError,
  onLaunchWorkspace,
}) => {
  const [demoFindings, setDemoFindings] = useState<DemoFinding[]>(
    INITIAL_DEMO_FINDINGS
  );
  const [selectedFindingId, setSelectedFindingId] = useState<string>(
    INITIAL_DEMO_FINDINGS[0].id
  );
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedDemoImages, setFailedDemoImages] = useState<Record<string, boolean>>({});

  const activeFinding = useMemo(
    () =>
      demoFindings.find((f) => f.id === selectedFindingId) ?? demoFindings[0],
    [demoFindings, selectedFindingId]
  );

  const liveScore = useMemo(
    () => computeComplianceScore(demoFindings),
    [demoFindings]
  );

  const scoreTone = useMemo(() => {
    if (liveScore >= 85) {
      return {
        label: 'Pass',
        color: 'text-emerald-700 dark:text-emerald-400',
        border: 'border-emerald-300 dark:border-emerald-800',
        bg: 'bg-emerald-50/70 dark:bg-emerald-950/30',
      };
    }
    if (liveScore >= 65) {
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
  }, [liveScore]);

  const activeCounts = useMemo(() => {
    const active = demoFindings.filter((f) => f.reviewStatus !== 'Dismissed');
    return {
      critical: active.filter((f) => f.severity === 'Critical').length,
      major: active.filter((f) => f.severity === 'Major').length,
      minor: active.filter((f) => f.severity === 'Minor').length,
      compliant: active.filter((f) => f.severity === 'Compliant').length,
      dismissed: demoFindings.filter((f) => f.reviewStatus === 'Dismissed').length,
    };
  }, [demoFindings]);

  const isModified = useMemo(
    () =>
      demoFindings.some(
        (item, i) => item.reviewStatus !== INITIAL_DEMO_FINDINGS[i].reviewStatus
      ),
    [demoFindings]
  );

  const toggleFindingStatus = (id: string, target: 'Verified' | 'Dismissed') => {
    setDemoFindings((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextStatus: ReviewStatus =
          item.reviewStatus === target ? 'Pending' : target;
        return { ...item, reviewStatus: nextStatus };
      })
    );
    setSelectedFindingId(id);
  };

  const resetDemo = () => {
    setDemoFindings(INITIAL_DEMO_FINDINGS);
    setSelectedFindingId(INITIAL_DEMO_FINDINGS[0].id);
  };

  const scrollToSection = (sectionId: string) => {
    if (window.location.hash) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const primaryCtaLabel = signingIn
    ? 'Opening Workspace...'
    : isAuthenticated
    ? 'Launch Full Workspace'
    : 'Launch Full Workspace';

  return (
    <div className="space-y-20 pb-8">
      {/* 1. HERO SECTION: Proposition + Editorial Field Photography */}
      <section className="pt-4 sm:pt-8 lg:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-6 space-y-6">
            <p className="font-mono text-xs font-medium tracking-wide text-slate-600 dark:text-slate-400">
              Multimodal Site Auditing
              <span className="mx-2 text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
              OSHA 29 CFR 1926 &amp; NFPA 101
              <span className="mx-2 text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
              Google Workspace
            </p>

            <h1 className="font-display text-[clamp(2.25rem,4vw,3.4rem)] leading-[1.08] font-extrabold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
              Turn job-site walkthrough videos into verified compliance reports.
            </h1>

            <p className="text-base sm:text-lg leading-relaxed text-slate-600 dark:text-slate-300 max-w-xl">
              Upload or record narrated inspections alongside your OSHA or custom building code checklist. SiteCheck AI cross-references visual frames with spoken audio, logs timestamped hazards, and exports audit-ready reports to Google Sheets and Docs.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onLaunchWorkspace}
                disabled={signingIn}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-md bg-slate-900 dark:bg-amber-600 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {primaryCtaLabel}
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => scrollToSection('live-demo')}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Try Interactive Demo
              </button>
            </div>

            {authError && (
              <p className="text-sm text-red-700 dark:text-red-400">{authError}</p>
            )}

            <div className="grid grid-cols-3 gap-4 border-t border-slate-200 dark:border-slate-800 pt-5 max-w-lg">
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  250 MB
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chunked video ingest
                </p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  12+ Rules
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  OSHA &amp; custom clauses
                </p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  1-Click
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sheets &amp; Docs export
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
              <div className="relative aspect-video bg-slate-900 overflow-hidden">
                {!heroImgFailed ? (
                  <img
                    src={heroSiteInspectionImg}
                    alt="Safety inspector holding a rugged tablet while walking through a commercial electrical and mechanical corridor"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="h-full w-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 px-6 text-center text-slate-300">
                    <ShieldCheck className="h-10 w-10 text-amber-500 mb-2" />
                    <p className="text-sm font-semibold">
                      Field Compliance Walkthrough Capture
                    </p>
                  </div>
                )}
              </div>

              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Walkthrough Video + Spoken Narration
                </span>
                <span className="font-mono tabular-nums">
                  Timestamped Clause Matching · Frame Capture
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. INTERACTIVE LIVE DEMO SECTION (No Login Required) */}
      <section id="live-demo" className="scroll-mt-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="space-y-1.5 max-w-2xl">
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Interactive Walkthrough Demo · No Sign-In Required
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
              Inspect sample findings and watch the Compliance Score recalculate live.
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Click any timestamped finding or transcript line to inspect the captured frame snapshot, then toggle <strong className="font-semibold text-slate-800 dark:text-slate-200">Verify</strong> or <strong className="font-semibold text-slate-800 dark:text-slate-200">Dismiss</strong> to test live scoring (for example, dismissing the 00:42 Major hazard lifts the score from 66% to 76%).
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isModified && (
              <button
                type="button"
                onClick={resetDemo}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Demo
              </button>
            )}
            <button
              type="button"
              onClick={onLaunchWorkspace}
              disabled={signingIn}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap disabled:opacity-60"
            >
              Go to Inspections
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Demo Inspection Header + Live Compliance Score Bar */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
              DEMO-0001 · Electrical &amp; Egress Walkthrough
            </p>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              Riverside Commercial Annex — East Electrical &amp; Fire Corridor
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>1420 Industrial Pkwy, Bldg C, Portland OR</span>
              <span aria-hidden="true">·</span>
              <span>OSHA 29 CFR 1926 &amp; NFPA 101</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeCounts.critical} Crit · {activeCounts.major} Maj ·{' '}
                {activeCounts.minor} Min · {activeCounts.compliant} Comp
                {activeCounts.dismissed > 0
                  ? ` · ${activeCounts.dismissed} Dismissed`
                  : ''}
              </span>
            </p>
          </div>

          <div
            className={`flex items-center justify-between sm:justify-start gap-4 rounded-md border px-4 py-2.5 shrink-0 transition-colors ${scoreTone.border} ${scoreTone.bg}`}
          >
            <div>
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 leading-none">
                Live Compliance Score
              </p>
              <p className={`mt-1 text-xs font-semibold leading-none ${scoreTone.color}`}>
                {scoreTone.label}
              </p>
            </div>
            <span
              data-testid="demo-compliance-score"
              className={`font-mono text-3xl font-extrabold tabular-nums leading-none ${scoreTone.color}`}
            >
              {liveScore}%
            </span>
          </div>
        </div>

        {/* Split-Screen Interactive Demo Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Captured Frame Snapshot + Timeline Markers + Synchronized Transcript */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="relative aspect-video bg-slate-950 overflow-hidden">
                {!failedDemoImages[activeFinding.id] ? (
                  <img
                    src={activeFinding.imageUrl}
                    alt={activeFinding.imageAlt}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedDemoImages((prev) => ({
                        ...prev,
                        [activeFinding.id]: true,
                      }))
                    }
                    className="h-full w-full object-cover transition-opacity duration-200"
                  />
                ) : (
                  <div className="h-full w-full flex flex-col items-center justify-center bg-slate-900 text-slate-400 px-6 text-center">
                    <Camera className="h-7 w-7 text-amber-500 mb-2" />
                    <p className="text-xs font-mono">{activeFinding.timestamp}</p>
                    <p className="text-xs mt-1">{activeFinding.issueTitle}</p>
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent px-4 py-3 text-white">
                  <p className="font-mono text-xs text-amber-300 tabular-nums">
                    {activeFinding.timestamp} · {activeFinding.findingCode} ·{' '}
                    {activeFinding.severity}
                    {activeFinding.reviewStatus === 'Dismissed' ? ' (Dismissed)' : ''}
                  </p>
                  <p className="text-sm font-semibold truncate">
                    {activeFinding.issueTitle}
                  </p>
                </div>
              </div>

              {/* Interactive Timeline Marker Bar */}
              <div className="px-4 py-3.5 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Hazard Timeline Markers
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {activeFinding.timestamp} / 01:40
                  </span>
                </div>

                <div className="relative h-7 flex items-center">
                  <div className="relative w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-slate-700 dark:bg-slate-400 transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          (activeFinding.timestampSeconds / DEMO_DURATION_SECONDS) * 100
                        )}%`,
                      }}
                    />
                    {demoFindings.map((f) => {
                      const leftPct = Math.max(
                        4,
                        Math.min(96, (f.timestampSeconds / DEMO_DURATION_SECONDS) * 100)
                      );
                      const isSelected = activeFinding.id === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setSelectedFindingId(f.id)}
                          title={`${f.timestamp} · ${f.severity} — ${f.issueTitle}`}
                          style={{ left: `${leftPct}%` }}
                          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform ${
                            isSelected
                              ? 'h-4 w-4 ring-2 ring-slate-900 dark:ring-white scale-110 z-10'
                              : 'h-3.5 w-3.5 hover:scale-125'
                          } ${severityMarkerColor(
                            f.severity,
                            f.reviewStatus === 'Dismissed'
                          )}`}
                          aria-label={`Jump to ${f.timestamp}: ${f.issueTitle}`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-red-600" /> Critical (−20)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-500" /> Major (−10)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-blue-500" /> Minor (−4)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" /> Compliant
                  </span>
                </div>
              </div>
            </div>

            {/* Synchronized Walkthrough Transcript */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Synchronized Walkthrough Transcript
                </h3>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  5 segments
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {DEMO_TRANSCRIPT.map((seg) => {
                  const isActive =
                    seg.findingId !== undefined &&
                    seg.findingId === activeFinding.id;
                  return (
                    <button
                      key={seg.timestamp}
                      type="button"
                      onClick={() => {
                        if (seg.findingId) setSelectedFindingId(seg.findingId);
                      }}
                      className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors ${
                        isActive
                          ? 'bg-amber-50/80 dark:bg-amber-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums shrink-0 pt-0.5">
                        {seg.timestamp}
                      </span>
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {seg.text}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT: 4 Interactive Timestamped Findings with Verify / Dismiss Toggles */}
          <div className="lg:col-span-7 space-y-3">
            {demoFindings.map((finding) => {
              const isSelected = activeFinding.id === finding.id;
              const isDismissed = finding.reviewStatus === 'Dismissed';
              const isVerified = finding.reviewStatus === 'Verified';

              return (
                <article
                  key={finding.id}
                  onClick={() => setSelectedFindingId(finding.id)}
                  className={`rounded-lg border p-4 sm:p-5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-slate-900 dark:border-amber-500 bg-white dark:bg-slate-900 ring-1 ring-slate-900/10 dark:ring-amber-500/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  } ${isDismissed ? 'opacity-70' : ''}`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                        <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                          {finding.timestamp}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {finding.findingCode}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <DemoSeverityTag severity={finding.severity} />
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`font-medium ${
                            isVerified
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : isDismissed
                              ? 'text-slate-500 dark:text-slate-400 line-through'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {finding.reviewStatus}
                        </span>
                      </div>

                      <h4
                        className={`text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 ${
                          isDismissed ? 'line-through text-slate-500 dark:text-slate-400' : ''
                        }`}
                      >
                        {finding.issueTitle}
                      </h4>

                      <p className="font-mono text-xs text-slate-700 dark:text-slate-300">
                        {finding.violatedRule}
                      </p>

                      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        {finding.visualEvidence}
                      </p>
                    </div>

                    {/* Verify / Dismiss Interactive Controls */}
                    <div
                      className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => toggleFindingStatus(finding.id, 'Verified')}
                        className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] min-w-[96px] rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          isVerified
                            ? 'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-600 dark:bg-emerald-600'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-400'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {isVerified ? 'Verified' : 'Verify'}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleFindingStatus(finding.id, 'Dismissed')}
                        className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] min-w-[96px] rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          isDismissed
                            ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-red-500 hover:text-red-700 dark:hover:text-red-400'
                        }`}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        {isDismissed ? 'Dismissed' : 'Dismiss'}
                      </button>

                      {finding.penaltyPoints > 0 && (
                        <span className="hidden sm:inline font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {isDismissed
                            ? `+${finding.penaltyPoints} pts waived`
                            : `−${finding.penaltyPoints} pts impact`}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

            {/* Demo Footer Launch CTA */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/70 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Test the full inspection log, SQL history, and Google Workspace exports
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Load sample walkthroughs, customize OSHA clauses, capture video frames, and export live Sheets &amp; Docs.
                </p>
              </div>
              <button
                type="button"
                onClick={onLaunchWorkspace}
                disabled={signingIn}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-amber-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {primaryCtaLabel}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 3. CORE CAPABILITIES — Asymmetric Bento Grid (Human Editorial Numbering) */}
      <section id="capabilities" className="scroll-mt-8 space-y-6">
        <div className="max-w-2xl space-y-1.5">
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            End-to-End Field Inspection Architecture
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-slate-100">
            Built for safety engineers, site superintendents, and property compliance teams.
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <p className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
              01. Multimodal Video &amp; Audio Audit
            </p>
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Cross-reference visual hazards with spoken field narration
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Upload up to 250 MB MP4, MOV, or WebM walkthrough videos using 4 MB chunked streaming, or record live from your job-site device. SiteCheck AI transcribes narration with timestamps while inspecting frames for both spoken and unmentioned code violations.
            </p>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <p className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
              02. OSHA &amp; Custom Rule Matching
            </p>
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Enforce exact regulatory clauses
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Start immediately with built-in OSHA 29 CFR 1926, NFPA 101, and IBC safety checklists, upload your own PDF/DOCX/XLSX standards, or manually add, edit, and delete individual rules in the Standards tab.
            </p>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <p className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
              03. Frame Capture &amp; SQL Audit Trail
            </p>
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Every finding backed by frame evidence
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Jump directly to any hazard marker on the timeline, capture high-contrast frame snapshots, log inspector notes, and keep a persistent SQL history searchable by project, category, and site location.
            </p>
          </div>

          <div className="lg:col-span-7 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <p className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
              04. Direct Google Workspace Reporting
            </p>
            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Compile client-ready Sheets logs and Docs reports in one click
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Stop copying timestamps and screenshots into spreadsheets manually. Export structured hazard registers straight to Google Sheets and generate formatted executive Google Docs reports complete with embedded frame thumbnails and sign-off blocks.
            </p>
            <div className="flex flex-wrap items-center gap-5 pt-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <FileSpreadsheet className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                Structured Google Sheets Register
              </span>
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-4 w-4 text-blue-700 dark:text-blue-400" />
                Executive Google Docs Report with Snapshots
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 4. CONVERSION BAND + QUIET FOOTER */}
      <section className="rounded-xl border border-slate-800 bg-slate-900 dark:bg-slate-900/90 text-white px-6 sm:px-10 py-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-xl">
          <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Ready to audit your next site walkthrough?
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Open the full Field Inspection Log to upload walkthrough footage, customize your compliance standards, or load multi-scenario sample walkthroughs into your database.
          </p>
        </div>

        <button
          type="button"
          onClick={onLaunchWorkspace}
          disabled={signingIn}
          className="inline-flex items-center justify-center gap-2 min-h-[48px] rounded-md bg-amber-600 hover:bg-amber-500 px-6 py-3 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {primaryCtaLabel}
          <ArrowRight className="h-4 w-4" />
        </button>
      </section>

      <footer className="border-t border-slate-200 dark:border-slate-800 pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-display font-bold text-slate-900 dark:text-slate-100">
            SiteCheck AI
          </span>
          <span aria-hidden="true">·</span>
          <span>Multimodal Field Inspection &amp; Compliance Co-Pilot</span>
        </div>

        <div className="flex flex-wrap items-center gap-5 font-medium">
          <button
            type="button"
            onClick={() => scrollToSection('live-demo')}
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            Interactive Demo
          </button>
          <button
            type="button"
            onClick={() => scrollToSection('capabilities')}
            className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            Capabilities
          </button>
          <button
            type="button"
            onClick={onLaunchWorkspace}
            className="text-slate-800 dark:text-slate-200 font-semibold hover:text-amber-700 dark:hover:text-amber-400 transition-colors"
          >
            Go to Inspections
          </button>
        </div>
      </footer>
    </div>
  );
};
