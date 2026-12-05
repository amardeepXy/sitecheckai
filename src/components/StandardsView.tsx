import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  FileCheck2,
  FileUp,
  HardHat,
  Info,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CustomRulesMode,
  StandardPresetId,
} from '../data/defaultChecklists.ts';
import type { DocumentExtractionClientProgress } from '../lib/api.ts';
import type { ComplianceRule, FindingSeverity } from '../types/inspection.ts';

interface StandardsViewProps {
  checklistTitle: string;
  standardSummary?: string;
  rules: ComplianceRule[];
  presetId: StandardPresetId;
  onSelectPreset: (preset: StandardPresetId) => void;
  useDefaultChecklist: boolean;
  onToggleDefaultChecklist: (useDefault: boolean) => void;
  customRulesMode: CustomRulesMode;
  onChangeCustomRulesMode: (mode: CustomRulesMode) => void;
  customRulesCount: number;
  presetRulesCount: number;
  sourceModeLabel: string;
  uploadedDocName: string | null;
  parsingDoc: boolean;
  docProgress: DocumentExtractionClientProgress | null;
  docError: string | null;
  canRetryDoc: boolean;
  onUploadDocument: (file: File) => void;
  onRetryDocumentUpload: () => void;
  onAddRule: (rule: ComplianceRule) => void;
  onUpdateRule: (index: number, updated: ComplianceRule) => void;
  onDeleteRule: (index: number) => void;
  onResetDefaultRules: () => void;
  hasCustomModifications: boolean;
}

const RULE_CATEGORIES = [
  'Electrical',
  'Fire Safety',
  'Structural',
  'General Property',
  'PPE & Access',
];

const SEVERITIES: FindingSeverity[] = ['Critical', 'Major', 'Minor', 'Compliant'];

function SeverityInlineLabel({ severity }: { severity: FindingSeverity }) {
  if (severity === 'Critical') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400 whitespace-nowrap shrink-0">
        <AlertOctagon className="h-3.5 w-3.5" />
        Critical
      </span>
    );
  }
  if (severity === 'Major') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
        <AlertTriangle className="h-3.5 w-3.5" />
        Major
      </span>
    );
  }
  if (severity === 'Minor') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap shrink-0">
        <Info className="h-3.5 w-3.5" />
        Minor
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
      <CheckCircle2 className="h-3.5 w-3.5" />
      Compliant
    </span>
  );
}

const EMPTY_DRAFT: ComplianceRule = {
  code: '',
  category: 'Structural',
  title: '',
  requirement: '',
  defaultSeverity: 'Major',
};

export const StandardsView: React.FC<StandardsViewProps> = ({
  checklistTitle,
  standardSummary,
  rules,
  presetId,
  onSelectPreset,
  useDefaultChecklist,
  onToggleDefaultChecklist,
  customRulesMode,
  onChangeCustomRulesMode,
  customRulesCount,
  presetRulesCount,
  sourceModeLabel,
  uploadedDocName,
  parsingDoc,
  docProgress,
  docError,
  canRetryDoc,
  onUploadDocument,
  onRetryDocumentUpload,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onResetDefaultRules,
  hasCustomModifications,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  // Create rule state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newRule, setNewRule] = useState<ComplianceRule>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);

  // Inline edit state (tracks original index in `rules`)
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<ComplianceRule | null>(null);

  // Brief confirmation feedback
  const [notice, setNotice] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    rules.forEach((r) => set.add(r.category));
    return ['All', ...Array.from(set)];
  }, [rules]);

  const indexedRules = useMemo(
    () => rules.map((rule, index) => ({ rule, index })),
    [rules]
  );

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return indexedRules.filter(({ rule }) => {
      if (selectedCategory !== 'All' && rule.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        rule.code.toLowerCase().includes(q) ||
        rule.title.toLowerCase().includes(q) ||
        rule.requirement.toLowerCase().includes(q) ||
        rule.category.toLowerCase().includes(q)
      );
    });
  }, [indexedRules, search, selectedCategory]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const code = newRule.code.trim();
    const title = newRule.title.trim();
    const requirement = newRule.requirement.trim();
    const category = newRule.category.trim() || 'General Property';

    if (!code || !requirement) {
      setFormError('Clause code and rule description are required.');
      return;
    }

    onAddRule({
      code,
      category,
      title: title || code,
      requirement,
      defaultSeverity: newRule.defaultSeverity,
    });

    setNewRule(EMPTY_DRAFT);
    setShowAddForm(false);
    setNotice(`Added compliance rule "${code}" to your active standard.`);
  };

  const startEditing = (index: number, rule: ComplianceRule) => {
    setEditingIndex(index);
    setEditDraft({ ...rule });
    setNotice(null);
  };

  const handleSaveEdit = (index: number) => {
    if (!editDraft) return;
    const code = editDraft.code.trim();
    const requirement = editDraft.requirement.trim();
    if (!code || !requirement) return;

    onUpdateRule(index, {
      code,
      category: editDraft.category.trim() || 'General Property',
      title: editDraft.title.trim() || code,
      requirement,
      defaultSeverity: editDraft.defaultSeverity,
    });
    setEditingIndex(null);
    setEditDraft(null);
    setNotice(`Updated compliance rule "${code}".`);
  };

  const handleDelete = (index: number, code: string) => {
    if (editingIndex === index) {
      setEditingIndex(null);
      setEditDraft(null);
    }
    onDeleteRule(index);
    setNotice(`Removed compliance rule "${code}" from active standard.`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Compliance Standards
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Choose a built-in safety or residential building code preset, upload a large building code PDF (400+ pages supported), or manage individual clauses directly.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((prev) => !prev);
            setFormError(null);
          }}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Add Compliance Rule
        </button>
      </div>

      {/* Built-in Preset Selector + Custom Document Ingestion */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-5">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. Built-In Baseline Preset
            </h2>
            {hasCustomModifications && (
              <button
                type="button"
                onClick={() => {
                  onResetDefaultRules();
                  setEditingIndex(null);
                  setEditDraft(null);
                  setNotice(
                    `Restored built-in ${
                      presetId === 'irc'
                        ? 'IRC Residential Building Code'
                        : 'OSHA 29 CFR 1926'
                    } baseline.`
                  );
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Custom Rules to Preset
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onSelectPreset('osha');
                setNotice(
                  'Switched baseline preset to OSHA 29 CFR 1926 Construction & Field Safety.'
                );
              }}
              className={`rounded-lg border p-4 text-left transition-colors flex items-start gap-3.5 ${
                presetId === 'osha'
                  ? 'border-slate-900 dark:border-amber-500 bg-slate-50 dark:bg-slate-950/80 ring-1 ring-slate-900/10 dark:ring-amber-500/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
              }`}
            >
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                  presetId === 'osha'
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-500 dark:bg-amber-600'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <HardHat className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    OSHA Construction &amp; Field Safety
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    12 Rules
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  OSHA 29 CFR 1926, NFPA 101 &amp; IBC job-site rules: electrical panels, GFCI, fall protection, scaffolding, egress, housekeeping, and PPE.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectPreset('irc');
                setNotice(
                  'Switched baseline preset to Residential Building Code / Home Inspection (IRC / CBC / CEBC).'
                );
              }}
              className={`rounded-lg border p-4 text-left transition-colors flex items-start gap-3.5 ${
                presetId === 'irc'
                  ? 'border-slate-900 dark:border-amber-500 bg-slate-50 dark:bg-slate-950/80 ring-1 ring-slate-900/10 dark:ring-amber-500/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
              }`}
            >
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
                  presetId === 'irc'
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-amber-500 dark:bg-amber-600'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Building2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Residential Building Code (IRC / Home Inspection)
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    16 Rules
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  IRC, California Building &amp; Existing Building Code (CBC/CEBC), IFGC &amp; NEC: roof sheathing, flashing/drip edge, siding/window trim, gas meters, insulation, framing, plumbing, and HVAC.
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Section 2: Large Building Code PDF / Document Extraction + Replace vs Merge Mode */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                2. Custom Building Code / Checklist Document (400+ Page PDFs Supported)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Upload a state or municipal building code PDF (e.g., 2025 California Existing Building Code), DOCX, XLSX, or TXT up to 25 MB. Multi-hundred-page PDFs are automatically sectioned and extracted with live progress.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <label
                className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  parsingDoc
                    ? 'border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 cursor-wait'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'
                }`}
              >
                {parsingDoc ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-amber-600 dark:text-amber-400" />
                    {docProgress && docProgress.totalChunks > 1
                      ? `Extracting (${docProgress.currentChunk}/${docProgress.totalChunks}) · ${docProgress.extractedRulesCount} rules...`
                      : 'Extracting Rules...'}
                  </>
                ) : (
                  <>
                    <FileUp className="h-4 w-4" />
                    {uploadedDocName
                      ? 'Replace Standard File'
                      : 'Upload PDF / DOCX / TXT'}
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
          </div>

          {/* Real-Time Extraction Progress Panel with Live Partial-Rule Stream */}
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

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-amber-800/90 dark:text-amber-300/90">
                {docProgress?.pageCount ? (
                  <span>Document Length: {docProgress.pageCount} pages</span>
                ) : null}
                {docProgress && (docProgress.totalSections ?? docProgress.totalChunks) > 1 ? (
                  <span>
                    Section: {docProgress.completedSections ?? docProgress.currentChunk} of{' '}
                    {docProgress.totalSections ?? docProgress.totalChunks}
                  </span>
                ) : null}
                <span className="font-bold">
                  Extracted so far: {docProgress?.extractedRulesCount ?? 0} rules
                </span>
              </div>

              {docProgress?.partialRules && docProgress.partialRules.length > 0 && (
                <div className="pt-2 border-t border-amber-200/70 dark:border-amber-900/60 space-y-1.5">
                  <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    Live Extracted Clauses (streaming into active checklist):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {docProgress.partialRules.slice(-6).map((r) => (
                      <span
                        key={r.code}
                        className="inline-flex items-center gap-1 rounded border border-amber-300/80 dark:border-amber-800 bg-white/90 dark:bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-800 dark:text-slate-200"
                      >
                        <strong className="font-mono text-amber-700 dark:text-amber-400">
                          {r.code}
                        </strong>
                        <span className="truncate max-w-[180px]">{r.title}</span>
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
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-300 hover:bg-red-100/60 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Extraction
                </button>
              )}
            </div>
          )}

          {/* Clear Rule Application Mode Selector (Replace Preset vs Merge with Preset vs Preset Only) */}
          {customRulesCount > 0 && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs">
                <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Active Rule Mode: <span className="text-amber-700 dark:text-amber-400">{sourceModeLabel}</span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    {useDefaultChecklist
                      ? `Using only the ${presetRulesCount} built-in ${
                          presetId === 'irc' ? 'IRC Residential' : 'OSHA'
                        } preset rules (${customRulesCount} custom rules paused).`
                      : customRulesMode === 'replace'
                      ? `Custom extracted rules REPLACE the built-in preset (${customRulesCount} custom rules active${
                          uploadedDocName ? ` from ${uploadedDocName}` : ''
                        }).`
                      : `Custom extracted rules MERGE with the built-in ${
                          presetId === 'irc' ? 'IRC Residential' : 'OSHA'
                        } preset (${customRulesCount} custom + ${presetRulesCount} preset = ${rules.length} active rules).`}
                  </p>
                </div>
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onToggleDefaultChecklist(false);
                    onChangeCustomRulesMode('replace');
                    setNotice(
                      `Saved to Standards: Custom rules now replace the built-in preset (${customRulesCount} active rules).`
                    );
                  }}
                  className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !useDefaultChecklist && customRulesMode === 'replace'
                      ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Replace Preset ({customRulesCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleDefaultChecklist(false);
                    onChangeCustomRulesMode('merge');
                    setNotice(
                      `Saved to Standards: Merged ${customRulesCount} custom rules with ${presetRulesCount} built-in preset rules.`
                    );
                  }}
                  className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !useDefaultChecklist && customRulesMode === 'merge'
                      ? 'bg-slate-900 text-white dark:bg-amber-600 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Merge with Preset ({customRulesCount} + {presetRulesCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleDefaultChecklist(true);
                    setNotice(
                      `Switched to Built-In Preset Only (${presetRulesCount} rules).`
                    );
                  }}
                  className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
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

          {uploadedDocName && customRulesCount > 0 && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Extracted <strong>{customRulesCount} rules</strong> from{' '}
                  <strong>{uploadedDocName}</strong> (
                  {useDefaultChecklist
                    ? 'Currently paused while Preset Only is selected'
                    : customRulesMode === 'replace'
                    ? `Active · Replaces built-in preset`
                    : `Active · Merged with ${
                        presetId === 'irc' ? 'IRC Residential' : 'OSHA'
                      } preset · ${rules.length} total rules`}
                  )
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  onToggleDefaultChecklist(false);
                  setNotice(
                    `Saved ${customRulesCount} rules from "${uploadedDocName}" as your active Compliance Standard (${
                      customRulesMode === 'merge' ? 'Merged with Preset' : 'Replaces Preset'
                    }).`
                  );
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] rounded-md bg-emerald-700 hover:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Check className="h-3.5 w-3.5" />
                {useDefaultChecklist ? 'Activate & Save to Standards' : 'Saved to Active Standards'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Inline Status Feedback */}
      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-3 flex items-center justify-between gap-3 text-xs font-medium text-emerald-900 dark:text-emerald-200">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notice"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Manual Create Rule Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateSubmit}
          className="rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Create New Compliance Rule
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Added rules are saved to your active checklist and checked during walkthrough analysis.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Close add rule form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="new-rule-code"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Clause Code
              </label>
              <input
                id="new-rule-code"
                type="text"
                required
                value={newRule.code}
                onChange={(e) => setNewRule({ ...newRule, code: e.target.value })}
                placeholder="e.g., CEBC-503.1 or IRC-R803.1"
                className="w-full min-h-[42px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-rule-title"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Rule Title
              </label>
              <input
                id="new-rule-title"
                type="text"
                value={newRule.title}
                onChange={(e) => setNewRule({ ...newRule, title: e.target.value })}
                placeholder="e.g., Roof Decking & Sheathing Continuity"
                className="w-full min-h-[42px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-rule-category"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Category
              </label>
              <select
                id="new-rule-category"
                value={newRule.category}
                onChange={(e) => setNewRule({ ...newRule, category: e.target.value })}
                className="w-full min-h-[42px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              >
                {RULE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="new-rule-severity"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Default Severity
              </label>
              <select
                id="new-rule-severity"
                value={newRule.defaultSeverity}
                onChange={(e) =>
                  setNewRule({
                    ...newRule,
                    defaultSeverity: e.target.value as FindingSeverity,
                  })
                }
                className="w-full min-h-[42px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              >
                {SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="new-rule-requirement"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Requirement Description
            </label>
            <textarea
              id="new-rule-requirement"
              rows={2}
              required
              value={newRule.requirement}
              onChange={(e) =>
                setNewRule({ ...newRule, requirement: e.target.value })
              }
              placeholder="Describe the required building code condition, clearance distance, or physical standard to enforce..."
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
          </div>

          {formError && (
            <p className="text-xs text-red-700 dark:text-red-400">{formError}</p>
          )}

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-[40px] rounded-md border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500"
            >
              <Check className="h-3.5 w-3.5" />
              Save Rule
            </button>
          </div>
        </form>
      )}

      {/* Searchable, Editable Compliance Rules Table/Directory */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {checklistTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-mono font-semibold tabular-nums">
                  {rules.length}
                </span>{' '}
                active rule{rules.length === 1 ? '' : 's'}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{sourceModeLabel}</span>
              </p>
              {standardSummary && (
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {standardSummary}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by clause code, title, or description..."
                className="w-full min-h-[38px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
              />
            </div>

            {categories.length > 2 && (
              <div className="flex flex-wrap gap-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      selectedCategory === cat
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {filteredRules.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <p>
                {rules.length === 0
                  ? 'No compliance rules configured yet. Add a custom rule or restore a built-in preset.'
                  : 'No compliance rules match your current filter.'}
              </p>
            </div>
          ) : (
            filteredRules.map(({ rule, index }) => {
              const isEditing = editingIndex === index && editDraft !== null;

              if (isEditing && editDraft) {
                return (
                  <div
                    key={`edit-${index}`}
                    className="p-5 bg-amber-50/30 dark:bg-amber-950/15 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Clause Code
                        </label>
                        <input
                          type="text"
                          value={editDraft.code}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, code: e.target.value })
                          }
                          className="w-full min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Rule Title
                        </label>
                        <input
                          type="text"
                          value={editDraft.title}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, title: e.target.value })
                          }
                          className="w-full min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Category
                        </label>
                        <input
                          type="text"
                          list="rule-category-suggestions"
                          value={editDraft.category}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, category: e.target.value })
                          }
                          className="w-full min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <datalist id="rule-category-suggestions">
                          {RULE_CATEGORIES.map((c) => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Default Severity
                        </label>
                        <select
                          value={editDraft.defaultSeverity}
                          onChange={(e) =>
                            setEditDraft({
                              ...editDraft,
                              defaultSeverity: e.target.value as FindingSeverity,
                            })
                          }
                          className="w-full min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100"
                        >
                          {SEVERITIES.map((sev) => (
                            <option key={sev} value={sev}>
                              {sev}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        Requirement Description
                      </label>
                      <textarea
                        rows={2}
                        value={editDraft.requirement}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            requirement: e.target.value,
                          })
                        }
                        className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIndex(null);
                          setEditDraft(null);
                        }}
                        className="min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(index)}
                        disabled={!editDraft.code.trim() || !editDraft.requirement.trim()}
                        className="inline-flex items-center gap-1.5 min-h-[36px] rounded-md bg-slate-900 dark:bg-amber-600 px-3.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Save Changes
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={`${rule.code}-${index}`}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {rule.code}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <SeverityInlineLabel severity={rule.defaultSeverity} />
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {rule.category}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rule.title}
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {rule.requirement}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditing(index, rule)}
                      className="inline-flex items-center gap-1 min-h-[36px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      aria-label={`Edit rule ${rule.code}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(index, rule.code)}
                      className="inline-flex items-center gap-1 min-h-[36px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:border-red-300 hover:text-red-700 dark:hover:border-red-800 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      aria-label={`Delete rule ${rule.code}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
