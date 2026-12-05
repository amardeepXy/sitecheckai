import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  History,
  Loader2,
  LogOut,
  Moon,
  PlusCircle,
  Sun,
} from 'lucide-react';
import {
  getPresetChecklistTitle,
  getPresetRulesForCategory,
  getPresetStandardSummary,
  type CustomRulesMode,
  type StandardPresetId,
} from './data/defaultChecklists.ts';
import {
  analyzeComplianceDocumentFile,
  deleteInspection,
  fetchInspectionById,
  fetchInspections,
  loadSampleWalkthrough,
  type DocumentExtractionClientProgress,
} from './lib/api.ts';
import { googleSignIn, initAuth, logout } from './lib/firebase.ts';
import {
  getLocalTodayIsoDate,
  type ComplianceRule,
  type InspectionCategory,
  type InspectionDetail,
  type InspectionSummary,
} from './types/inspection.ts';
import { GoogleSignInButton } from './components/GoogleSignInButton.tsx';
import { InspectionsList } from './components/InspectionsList.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { NewInspectionView } from './components/NewInspectionView.tsx';
import {
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAInstallButton.tsx';
import { ReviewWorkspace } from './components/ReviewWorkspace.tsx';
import { StandardsView } from './components/StandardsView.tsx';

type ActiveTab = 'landing' | 'inspections' | 'new' | 'review' | 'standards';

const CUSTOM_RULES_STORAGE_KEY = 'sitecheck_custom_rules_v1';

interface PersistedCustomStandard {
  presetId: StandardPresetId;
  useDefaultChecklist: boolean;
  customRulesMode: CustomRulesMode;
  checklistTitle: string;
  standardSummary: string;
  rules: ComplianceRule[];
  uploadedDocName: string | null;
}

function loadPersistedStandard(): PersistedCustomStandard | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_RULES_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedCustomStandard>;
    if (!Array.isArray(parsed.rules)) return null;
    return {
      presetId: parsed.presetId === 'irc' ? 'irc' : 'osha',
      useDefaultChecklist:
        typeof parsed.useDefaultChecklist === 'boolean'
          ? parsed.useDefaultChecklist
          : true,
      customRulesMode:
        parsed.customRulesMode === 'merge' ? 'merge' : 'replace',
      checklistTitle:
        typeof parsed.checklistTitle === 'string' ? parsed.checklistTitle : '',
      standardSummary:
        typeof parsed.standardSummary === 'string'
          ? parsed.standardSummary
          : '',
      rules: parsed.rules,
      uploadedDocName:
        typeof parsed.uploadedDocName === 'string'
          ? parsed.uploadedDocName
          : null,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('sitecheck_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
    } catch {
      // ignore storage restrictions
    }
    return false;
  });

  // Dedicated Landing Page is the default entry view at root URL
  const [activeTab, setActiveTab] = useState<ActiveTab>('landing');
  const [inspections, setInspections] = useState<InspectionSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [activeInspection, setActiveInspection] =
    useState<InspectionDetail | null>(null);
  const [localVideoUrls, setLocalVideoUrls] = useState<Record<number, string>>(
    {}
  );
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadingQuickSample, setLoadingQuickSample] = useState(false);

  // Strip any leftover hash (such as #live-demo or #capabilities) whenever navigating tabs
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
  }, [activeTab]);

  const scrollToLandingSection = useCallback((sectionId: string) => {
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
  }, []);

  // Shared Compliance Standard state (synced between New Inspection desktop sidebar & Standards tab)
  const initialStandard = useMemo(() => loadPersistedStandard(), []);
  const [category, setCategory] = useState<InspectionCategory>('Electrical');
  const [presetId, setPresetId] = useState<StandardPresetId>(
    initialStandard ? initialStandard.presetId : 'osha'
  );
  const [useDefaultChecklist, setUseDefaultChecklist] = useState<boolean>(
    initialStandard ? initialStandard.useDefaultChecklist : true
  );
  const [customRulesMode, setCustomRulesMode] = useState<CustomRulesMode>(
    initialStandard ? initialStandard.customRulesMode : 'replace'
  );
  const [customChecklistTitle, setCustomChecklistTitle] = useState<string>(
    initialStandard ? initialStandard.checklistTitle : ''
  );
  const [customStandardSummary, setCustomStandardSummary] = useState<string>(
    initialStandard ? initialStandard.standardSummary : ''
  );
  const [customRules, setCustomRules] = useState<ComplianceRule[]>(
    initialStandard ? initialStandard.rules : []
  );
  const [uploadedDocName, setUploadedDocName] = useState<string | null>(
    initialStandard ? initialStandard.uploadedDocName : null
  );
  const [parsingDoc, setParsingDoc] = useState(false);
  const [docProgress, setDocProgress] =
    useState<DocumentExtractionClientProgress | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [lastAttemptedDocFile, setLastAttemptedDocFile] = useState<File | null>(
    null
  );

  // Persist custom rules & toggle state locally
  useEffect(() => {
    try {
      const payload: PersistedCustomStandard = {
        presetId,
        useDefaultChecklist,
        customRulesMode,
        checklistTitle: customChecklistTitle,
        standardSummary: customStandardSummary,
        rules: customRules,
        uploadedDocName,
      };
      window.localStorage.setItem(
        CUSTOM_RULES_STORAGE_KEY,
        JSON.stringify(payload)
      );
    } catch {
      // ignore storage restrictions
    }
  }, [
    presetId,
    useDefaultChecklist,
    customRulesMode,
    customChecklistTitle,
    customStandardSummary,
    customRules,
    uploadedDocName,
  ]);

  const presetRules = useMemo(
    () => getPresetRulesForCategory(presetId, category),
    [presetId, category]
  );

  const activeRules = useMemo(() => {
    if (useDefaultChecklist || customRules.length === 0) {
      return presetRules;
    }
    if (customRulesMode === 'merge') {
      const seenCodes = new Set(customRules.map((r) => r.code.toLowerCase()));
      const nonDuplicatePreset = presetRules.filter(
        (r) => !seenCodes.has(r.code.toLowerCase())
      );
      return [...customRules, ...nonDuplicatePreset];
    }
    return customRules;
  }, [useDefaultChecklist, customRulesMode, customRules, presetRules]);

  const activeChecklistTitle = useMemo(() => {
    if (useDefaultChecklist || customRules.length === 0) {
      return getPresetChecklistTitle(presetId);
    }
    const baseCustomTitle =
      customChecklistTitle ||
      uploadedDocName ||
      'Custom Safety & Building Code Checklist';
    if (customRulesMode === 'merge') {
      return `${baseCustomTitle} + ${
        presetId === 'irc' ? 'IRC Residential Baseline' : 'OSHA 1926 Baseline'
      }`;
    }
    return baseCustomTitle;
  }, [
    useDefaultChecklist,
    customRules.length,
    presetId,
    customChecklistTitle,
    uploadedDocName,
    customRulesMode,
  ]);

  const activeStandardSummary = useMemo(() => {
    if (useDefaultChecklist || customRules.length === 0) {
      return getPresetStandardSummary(presetId, category);
    }
    if (customRulesMode === 'merge') {
      return `${
        customStandardSummary || 'Extracted custom building code clauses'
      } Combined with ${
        presetId === 'irc'
          ? 'IRC / Residential Building Code'
          : 'OSHA 29 CFR 1926'
      } preset rules.`;
    }
    return (
      customStandardSummary ||
      'Customized compliance rules configured for your inspection team.'
    );
  }, [
    useDefaultChecklist,
    customRules.length,
    presetId,
    category,
    customRulesMode,
    customStandardSummary,
  ]);

  const sourceModeLabel = useMemo(() => {
    if (useDefaultChecklist || customRules.length === 0) {
      return presetId === 'irc'
        ? 'IRC Residential Baseline'
        : 'Default OSHA Baseline';
    }
    if (customRulesMode === 'merge') {
      return `Merged (${
        uploadedDocName ? uploadedDocName : 'Custom'
      } + ${presetId === 'irc' ? 'IRC' : 'OSHA'})`;
    }
    return uploadedDocName
      ? `Replaces Preset (${uploadedDocName})`
      : 'Custom Standard (Replaces Preset)';
  }, [
    useDefaultChecklist,
    customRules.length,
    presetId,
    customRulesMode,
    uploadedDocName,
  ]);

  const hasCustomModifications =
    !useDefaultChecklist || customRules.length > 0 || Boolean(uploadedDocName);

  const handleSelectPreset = useCallback((nextPreset: StandardPresetId) => {
    setPresetId(nextPreset);
    setUseDefaultChecklist(true);
  }, []);

  const handleToggleDefaultChecklist = useCallback(
    (useDefault: boolean) => {
      if (!useDefault && customRules.length === 0) {
        setCustomRules(getPresetRulesForCategory(presetId, category));
        if (!customChecklistTitle) {
          setCustomChecklistTitle(
            presetId === 'irc'
              ? 'Custom Residential Building Code Checklist'
              : 'Custom Safety Standards Checklist'
          );
        }
      }
      setUseDefaultChecklist(useDefault);
    },
    [presetId, category, customRules.length, customChecklistTitle]
  );

  const handleUploadDocument = useCallback(async (file: File) => {
    setLastAttemptedDocFile(file);
    setParsingDoc(true);
    setDocError(null);
    setDocProgress({
      phase: 'uploading',
      message: `Uploading "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB)...`,
      percent: 4,
      pageCount: null,
      currentChunk: 0,
      totalChunks: 1,
      completedSections: 0,
      totalSections: 1,
      extractedRulesCount: 0,
      partialRules: [],
    });
    try {
      const parsed = await analyzeComplianceDocumentFile(file, (progress) => {
        setDocProgress(progress);
        if (progress.partialRules && progress.partialRules.length > 0) {
          setCustomRules(progress.partialRules);
          setUploadedDocName(file.name);
          setUseDefaultChecklist(false);
        }
      });
      setCustomChecklistTitle(parsed.checklistTitle);
      setCustomStandardSummary(parsed.standardSummary);
      setCustomRules(parsed.rules);
      setUploadedDocName(file.name);
      setCustomRulesMode('replace');
      setUseDefaultChecklist(false);
    } catch (err) {
      setDocError(
        err instanceof Error
          ? err.message
          : 'Failed to parse compliance document.'
      );
    } finally {
      setParsingDoc(false);
    }
  }, []);

  const handleRetryDocumentUpload = useCallback(() => {
    if (lastAttemptedDocFile && !parsingDoc) {
      void handleUploadDocument(lastAttemptedDocFile);
    }
  }, [lastAttemptedDocFile, parsingDoc, handleUploadDocument]);

  const handleAddRule = useCallback(
    (rule: ComplianceRule) => {
      const base =
        useDefaultChecklist || customRules.length === 0
          ? getPresetRulesForCategory(presetId, category)
          : customRules;
      setCustomRules([rule, ...base]);
      if (useDefaultChecklist) {
        setUseDefaultChecklist(false);
        setCustomRulesMode('replace');
        if (!customChecklistTitle) {
          setCustomChecklistTitle(
            presetId === 'irc'
              ? 'Custom Residential Building Code Standard'
              : 'Custom OSHA & Field Safety Standard'
          );
        }
      }
    },
    [
      useDefaultChecklist,
      presetId,
      category,
      customRules,
      customChecklistTitle,
    ]
  );

  const handleUpdateRule = useCallback(
    (index: number, updated: ComplianceRule) => {
      if (useDefaultChecklist || customRules.length === 0) {
        const base = getPresetRulesForCategory(presetId, category);
        setCustomRules(base.map((item, i) => (i === index ? updated : item)));
        setUseDefaultChecklist(false);
        setCustomRulesMode('replace');
        if (!customChecklistTitle) {
          setCustomChecklistTitle(
            presetId === 'irc'
              ? 'Custom Residential Building Code Standard'
              : 'Custom OSHA & Field Safety Standard'
          );
        }
        return;
      }

      if (customRulesMode === 'merge' && index >= customRules.length) {
        // User edited one of the merged preset rules; promote the full merged list to customRules
        const merged = activeRules.map((item, i) =>
          i === index ? updated : item
        );
        setCustomRules(merged);
        setCustomRulesMode('replace');
        return;
      }

      setCustomRules(
        customRules.map((item, i) => (i === index ? updated : item))
      );
    },
    [
      useDefaultChecklist,
      presetId,
      category,
      customRules,
      customRulesMode,
      activeRules,
      customChecklistTitle,
    ]
  );

  const handleDeleteRule = useCallback(
    (index: number) => {
      if (useDefaultChecklist || customRules.length === 0) {
        const base = getPresetRulesForCategory(presetId, category);
        setCustomRules(base.filter((_, i) => i !== index));
        setUseDefaultChecklist(false);
        setCustomRulesMode('replace');
        if (!customChecklistTitle) {
          setCustomChecklistTitle(
            presetId === 'irc'
              ? 'Custom Residential Building Code Standard'
              : 'Custom OSHA & Field Safety Standard'
          );
        }
        return;
      }

      if (customRulesMode === 'merge' && index >= customRules.length) {
        const merged = activeRules.filter((_, i) => i !== index);
        setCustomRules(merged);
        setCustomRulesMode('replace');
        return;
      }

      setCustomRules(customRules.filter((_, i) => i !== index));
    },
    [
      useDefaultChecklist,
      presetId,
      category,
      customRules,
      customRulesMode,
      activeRules,
      customChecklistTitle,
    ]
  );

  const handleResetDefaultRules = useCallback(() => {
    setUseDefaultChecklist(true);
    setCustomRules([]);
    setCustomChecklistTitle('');
    setCustomStandardSummary('');
    setUploadedDocName(null);
    setDocError(null);
    setDocProgress(null);
  }, []);

  // Sync `.dark` class on documentElement cleanly
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem(
        'sitecheck_theme',
        darkMode ? 'dark' : 'light'
      );
    } catch {
      // ignore
    }
  }, [darkMode]);

  const loadInspections = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const data = await fetchInspections();
      setInspections(data);
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : 'Unable to load inspection records.'
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth((currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        loadInspections();
      } else {
        setInspections([]);
        setActiveInspection(null);
      }
    });
    return () => unsubscribe();
  }, [loadInspections]);

  const handleSignIn = async (openWorkspaceAfterSignIn = true) => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      await loadInspections();
      if (openWorkspaceAfterSignIn) {
        setActiveTab('inspections');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google sign-in could not be completed. Please try again.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleLaunchWorkspace = () => {
    if (user) {
      setActiveTab('inspections');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      handleSignIn(true);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setInspections([]);
    setActiveInspection(null);
    setActiveTab('landing');
  };

  const handleOpenInspection = async (id: number) => {
    setLoadingDetail(true);
    setListError(null);
    try {
      const detail = await fetchInspectionById(id);
      setActiveInspection(detail);
      setActiveTab('review');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : 'Unable to open inspection workspace.'
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  // Smart Review Workspace navigation: opens active inspection, or auto-loads most recent, or shows helpful empty state
  const handleOpenReviewWorkspace = () => {
    if (activeInspection) {
      setActiveTab('review');
      return;
    }
    if (inspections.length > 0) {
      handleOpenInspection(inspections[0].id);
      return;
    }
    setActiveTab('review');
  };

  const reviewNavTooltip = activeInspection
    ? `Review "${activeInspection.projectName}"`
    : inspections.length > 0
    ? 'Open the most recent inspection in Review Workspace'
    : 'Select an inspection from the log to review';

  const handleInspectionCreated = (
    detail: InspectionDetail,
    localVideoUrl?: string
  ) => {
    if (localVideoUrl) {
      setLocalVideoUrls((prev) => ({
        ...prev,
        [detail.id]: localVideoUrl,
      }));
    }
    setActiveInspection(detail);
    setActiveTab('review');
    loadInspections();
  };

  const handleQuickSampleFromReviewTab = async () => {
    setLoadingQuickSample(true);
    setListError(null);
    try {
      const detail = await loadSampleWalkthrough(
        user?.displayName || user?.email || undefined,
        getLocalTodayIsoDate()
      );
      handleInspectionCreated(detail);
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : 'Unable to load sample walkthrough.'
      );
    } finally {
      setLoadingQuickSample(false);
    }
  };

  const handleInspectionUpdated = (updated: InspectionDetail) => {
    setActiveInspection(updated);
    setInspections((prev) =>
      prev.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              complianceScore: updated.complianceScore,
              status: updated.status,
              sheetUrl: updated.sheetUrl,
              docUrl: updated.docUrl,
              findingCounts: {
                critical: updated.findings.filter(
                  (f) =>
                    f.severity === 'Critical' && f.reviewStatus !== 'Dismissed'
                ).length,
                major: updated.findings.filter(
                  (f) =>
                    f.severity === 'Major' && f.reviewStatus !== 'Dismissed'
                ).length,
                minor: updated.findings.filter(
                  (f) =>
                    f.severity === 'Minor' && f.reviewStatus !== 'Dismissed'
                ).length,
                compliant: updated.findings.filter(
                  (f) =>
                    f.severity === 'Compliant' && f.reviewStatus !== 'Dismissed'
                ).length,
                total: updated.findings.filter(
                  (f) => f.reviewStatus !== 'Dismissed'
                ).length,
              },
            }
          : item
      )
    );
  };

  const handleDeleteInspection = async (id: number) => {
    await deleteInspection(id);
    setInspections((prev) => prev.filter((item) => item.id !== id));
    if (activeInspection?.id === id) {
      setActiveInspection(null);
      setActiveTab('inspections');
    }
  };

  const isInWorkspace = Boolean(user && activeTab !== 'landing');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop 3-Zone Top Bar / Compact Mobile Top Bar */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 h-14 md:h-16 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Single-line Brand Wordmark (Always returns to Landing Page) */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('landing');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-display text-lg font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
            title="Return to SiteCheck AI Home"
          >
            SiteCheck AI
          </button>

          {/* Zone 2: Desktop Single-Line Nav Links */}
          {user ? (
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-6 text-sm font-medium"
            >
              <button
                type="button"
                onClick={() => setActiveTab('landing')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'landing'
                    ? 'border-amber-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Home
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('inspections')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'inspections'
                    ? 'border-amber-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Inspections
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('new')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'new'
                    ? 'border-amber-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                New Inspection
              </button>
              <button
                type="button"
                onClick={handleOpenReviewWorkspace}
                title={reviewNavTooltip}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'review'
                    ? 'border-amber-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Review Workspace
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('standards')}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'standards'
                    ? 'border-amber-600 text-slate-900 dark:text-slate-100 font-semibold'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Standards
              </button>
            </nav>
          ) : (
            <nav
              aria-label="Landing page navigation"
              className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400"
            >
              <button
                type="button"
                onClick={() => scrollToLandingSection('live-demo')}
                className="py-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                Live Demo
              </button>
              <button
                type="button"
                onClick={() => scrollToLandingSection('capabilities')}
                className="py-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                Capabilities
              </button>
              <button
                type="button"
                onClick={handleLaunchWorkspace}
                className="py-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                Inspections
              </button>
            </nav>
          )}

          {/* Zone 3: Single Primary Account / Workspace CTA */}
          <div className="flex items-center shrink-0">
            {user ? (
              activeTab === 'landing' ? (
                <button
                  type="button"
                  onClick={handleLaunchWorkspace}
                  className="inline-flex items-center gap-1.5 min-h-[40px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0"
                >
                  Open Workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  aria-label="Sign out"
                >
                  <span className="hidden sm:inline max-w-[160px] truncate">
                    {user.displayName || user.email}
                  </span>
                  <LogOut className="h-3.5 w-3.5 shrink-0" />
                </button>
              )
            ) : (
              <GoogleSignInButton
                onClick={() => handleSignIn(true)}
                disabled={signingIn || !authReady}
                label={signingIn ? 'Signing in...' : 'Sign in with Google'}
              />
            )}
          </div>
        </div>
      </header>

      {/* Workspace Utility Strip (PWA Install Button + Light/Dark Slate Toggle) */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 h-10 flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2 truncate">
            <span className="font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
              Field Compliance Co-Pilot
            </span>
            <span className="hidden sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline truncate">
              Multimodal Walkthrough Analysis &amp; Workspace Reporting
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              aria-label={
                darkMode ? 'Switch to light theme' : 'Switch to dark theme'
              }
            >
              {darkMode ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden xs:inline">Light Slate</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-600" />
                  <span className="hidden xs:inline">Dark Slate</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area (Extra bottom padding on mobile when inside workspace for fixed bottom nav bar) */}
      <main
        className={`flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 pt-6 md:py-8 ${
          isInWorkspace ? 'pb-24' : 'pb-12'
        }`}
      >
        {activeTab === 'landing' ? (
          <LandingPage
            isAuthenticated={Boolean(user)}
            signingIn={signingIn}
            authError={authError}
            onLaunchWorkspace={handleLaunchWorkspace}
          />
        ) : !authReady ? (
          <div className="py-24 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading workspace...
          </div>
        ) : !user ? (
          <LandingPage
            isAuthenticated={false}
            signingIn={signingIn}
            authError={authError}
            onLaunchWorkspace={handleLaunchWorkspace}
          />
        ) : loadingDetail ? (
          <div className="py-20 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading inspection workspace...
          </div>
        ) : activeTab === 'new' ? (
          <NewInspectionView
            defaultInspectorName={user.displayName || user.email || ''}
            category={category}
            onCategoryChange={setCategory}
            presetId={presetId}
            onSelectPreset={handleSelectPreset}
            useDefaultChecklist={useDefaultChecklist}
            onToggleDefaultChecklist={handleToggleDefaultChecklist}
            customRulesMode={customRulesMode}
            onChangeCustomRulesMode={setCustomRulesMode}
            customRulesCount={customRules.length}
            presetRulesCount={presetRules.length}
            sourceModeLabel={sourceModeLabel}
            activeChecklistTitle={activeChecklistTitle}
            activeStandardSummary={activeStandardSummary}
            activeRules={activeRules}
            uploadedDocName={uploadedDocName}
            parsingDoc={parsingDoc}
            docProgress={docProgress}
            docError={docError}
            canRetryDoc={Boolean(lastAttemptedDocFile)}
            onUploadDocument={handleUploadDocument}
            onRetryDocumentUpload={handleRetryDocumentUpload}
            onInspectionCreated={handleInspectionCreated}
          />
        ) : activeTab === 'standards' ? (
          <StandardsView
            checklistTitle={activeChecklistTitle}
            standardSummary={activeStandardSummary}
            rules={activeRules}
            presetId={presetId}
            onSelectPreset={handleSelectPreset}
            useDefaultChecklist={useDefaultChecklist}
            onToggleDefaultChecklist={handleToggleDefaultChecklist}
            customRulesMode={customRulesMode}
            onChangeCustomRulesMode={setCustomRulesMode}
            customRulesCount={customRules.length}
            presetRulesCount={presetRules.length}
            sourceModeLabel={sourceModeLabel}
            uploadedDocName={uploadedDocName}
            parsingDoc={parsingDoc}
            docProgress={docProgress}
            docError={docError}
            canRetryDoc={Boolean(lastAttemptedDocFile)}
            onUploadDocument={handleUploadDocument}
            onRetryDocumentUpload={handleRetryDocumentUpload}
            onAddRule={handleAddRule}
            onUpdateRule={handleUpdateRule}
            onDeleteRule={handleDeleteRule}
            onResetDefaultRules={handleResetDefaultRules}
            hasCustomModifications={hasCustomModifications}
          />
        ) : activeTab === 'review' ? (
          activeInspection ? (
            <ReviewWorkspace
              inspection={activeInspection}
              localVideoUrl={localVideoUrls[activeInspection.id] ?? null}
              onBack={() => {
                setActiveTab('inspections');
                loadInspections();
              }}
              onInspectionUpdated={handleInspectionUpdated}
            />
          ) : (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                No Active Inspection Selected
              </h2>
              <p className="mx-auto max-w-md text-sm text-slate-600 dark:text-slate-400">
                Select a saved inspection from the Field Inspection Log, start a new walkthrough, or load a sample walkthrough to open the Review Workspace immediately.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('inspections')}
                  className="min-h-[44px] rounded-md border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  Browse Inspection Log
                </button>
                <button
                  type="button"
                  disabled={loadingQuickSample}
                  onClick={handleQuickSampleFromReviewTab}
                  className="inline-flex items-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {loadingQuickSample ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FlaskConical className="h-4 w-4" />
                  )}
                  Load Sample Walkthrough
                </button>
              </div>
            </div>
          )
        ) : (
          <InspectionsList
            inspections={inspections}
            loading={loadingList}
            error={listError}
            onRetry={loadInspections}
            onOpenInspection={handleOpenInspection}
            onCreateNew={() => setActiveTab('new')}
            onDeleteInspection={handleDeleteInspection}
          />
        )}
      </main>

      {/* Mobile-First Fixed Bottom Navigation Bar (<= 768px) with >= 44px Touch Targets */}
      {isInWorkspace && (
        <nav
          aria-label="Mobile navigation"
          className="fixed bottom-0 left-0 right-0 z-40 md:hidden border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-4 items-center">
            <button
              type="button"
              onClick={() => setActiveTab('new')}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                activeTab === 'new'
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <PlusCircle className="h-5 w-5" />
              <span className="text-[11px] leading-none whitespace-nowrap">
                New Walk
              </span>
            </button>

            <button
              type="button"
              onClick={handleOpenReviewWorkspace}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                activeTab === 'review'
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <ClipboardCheck className="h-5 w-5" />
              <span className="text-[11px] leading-none whitespace-nowrap">
                Review
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('inspections')}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                activeTab === 'inspections'
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <History className="h-5 w-5" />
              <span className="text-[11px] leading-none whitespace-nowrap">
                History
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('standards')}
              className={`min-h-[56px] flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                activeTab === 'standards'
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <BookOpen className="h-5 w-5" />
              <span className="text-[11px] leading-none whitespace-nowrap">
                Standards
              </span>
            </button>
          </div>
        </nav>
      )}

      <OfflineIndicator />
    </div>
  );
}
