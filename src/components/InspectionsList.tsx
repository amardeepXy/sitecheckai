import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  InspectionCategory,
  InspectionSummary,
} from '../types/inspection.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface InspectionsListProps {
  inspections: InspectionSummary[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenInspection: (id: number) => void;
  onCreateNew: () => void;
  onDeleteInspection: (id: number) => Promise<void>;
}

const CATEGORIES: Array<'All' | InspectionCategory> = [
  'All',
  'Electrical',
  'Fire Safety',
  'Structural',
  'General Property',
];

function scoreTone(score: number): { text: string; label: string } {
  if (score >= 85) {
    return {
      text: 'text-emerald-700 dark:text-emerald-400',
      label: 'Pass',
    };
  }
  if (score >= 65) {
    return {
      text: 'text-amber-700 dark:text-amber-400',
      label: 'Caution',
    };
  }
  return {
    text: 'text-red-700 dark:text-red-400',
    label: 'Action Required',
  };
}

export const InspectionsList: React.FC<InspectionsListProps> = ({
  inspections,
  loading,
  error,
  onRetry,
  onOpenInspection,
  onCreateNew,
  onDeleteInspection,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | InspectionCategory>('All');
  const [deleteTarget, setDeleteTarget] = useState<InspectionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inspections.filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.projectName.toLowerCase().includes(q) ||
        item.siteLocation.toLowerCase().includes(q) ||
        item.inspectorName.toLowerCase().includes(q) ||
        `ins-${String(item.id).padStart(4, '0')}`.includes(q)
      );
    });
  }, [inspections, search, categoryFilter]);

  const metrics = useMemo(() => {
    const total = inspections.length;
    const avgScore =
      total > 0
        ? Math.round(
            inspections.reduce((acc, item) => acc + item.complianceScore, 0) / total
          )
        : 0;
    const openCritical = inspections.reduce(
      (acc, item) => acc + item.findingCounts.critical,
      0
    );
    const openMajor = inspections.reduce(
      (acc, item) => acc + item.findingCounts.major,
      0
    );
    return { total, avgScore, openCritical, openMajor };
  }, [inspections]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteInspection(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Field Inspection Log
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Review multimodal walkthrough audits, verify compliance findings, and export executive reports.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          New Inspection
        </button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Recorded Inspections
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.total}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Average Compliance Score
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.total > 0 ? `${metrics.avgScore}%` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Critical Hazards
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-red-700 dark:text-red-400">
            {metrics.openCritical}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Major Hazards
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {metrics.openMajor}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by project, site location, inspector, or ID..."
            className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-md bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === cat
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-5 py-4 flex items-center justify-between gap-4">
          <p className="text-sm text-red-800 dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md border border-red-300 dark:border-red-800 px-3 py-1.5 text-xs font-semibold text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Table / Data View */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                className="px-6 py-4 flex items-center justify-between gap-4 animate-pulse"
              >
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-72 rounded bg-slate-100 dark:bg-slate-800/70" />
                </div>
                <div className="h-6 w-20 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {inspections.length === 0
                ? 'No inspections logged yet'
                : 'No inspections match your current filter'}
            </h3>
            <p className="mx-auto max-w-md text-sm text-slate-600 dark:text-slate-400">
              {inspections.length === 0
                ? 'Start a new inspection by uploading or recording a narrated site walkthrough video alongside a compliance checklist.'
                : 'Try adjusting your search query or switching back to All categories.'}
            </p>
            {inspections.length === 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onCreateNew}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 dark:bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-amber-500 transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  Start First Inspection
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-3 pl-5 pr-3 whitespace-nowrap">ID</th>
                  <th className="py-3 px-3">Project & Site</th>
                  <th className="py-3 px-3 whitespace-nowrap">Category & Date</th>
                  <th className="py-3 px-3 whitespace-nowrap">Active Findings</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Score</th>
                  <th className="py-3 px-3 whitespace-nowrap">Exports</th>
                  <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filtered.map((item) => {
                  const tone = scoreTone(item.complianceScore);
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 pl-5 pr-3 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        INS-{String(item.id).padStart(4, '0')}
                      </td>
                      <td className="py-3.5 px-3 min-w-[220px]">
                        <button
                          type="button"
                          onClick={() => onOpenInspection(item.id)}
                          className="text-left group"
                        >
                          <p className="font-semibold text-slate-900 dark:text-slate-100 group-hover:text-amber-700 dark:group-hover:text-amber-400 transition-colors">
                            {item.projectName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.siteLocation} · {item.inspectorName}
                          </p>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {item.category}
                        </p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.inspectionDate} · {item.status}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                          <span className="text-red-700 dark:text-red-400 font-semibold">
                            {item.findingCounts.critical} Crit
                          </span>
                          <span className="text-amber-700 dark:text-amber-400 font-semibold">
                            {item.findingCounts.major} Maj
                          </span>
                          <span className="text-blue-700 dark:text-blue-400 font-medium">
                            {item.findingCounts.minor} Min
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <p className={`font-mono text-sm font-bold tabular-nums ${tone.text}`}>
                          {item.complianceScore}%
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {tone.label}
                        </p>
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2 text-xs">
                          {item.sheetUrl ? (
                            <a
                              href={item.sheetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              Sheet
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-600">—</span>
                          )}
                          {item.docUrl && (
                            <a
                              href={item.docUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Doc
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenInspection(item.id)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            Review
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            className="rounded-md p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            aria-label={`Delete ${item.projectName}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Inspection Record?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.projectName}" and all ${deleteTarget.findingCounts.total} associated findings from your inspection database?`
            : ''
        }
        confirmLabel="Delete Inspection"
        variant="danger"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
