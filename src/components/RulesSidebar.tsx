import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Search,
} from 'lucide-react';
import type { ComplianceRule, FindingSeverity } from '../types/inspection.ts';

interface RulesSidebarProps {
  checklistTitle: string;
  standardSummary?: string;
  rules: ComplianceRule[];
  isDefaultChecklist?: boolean;
  sourceModeLabel?: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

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

export const RulesSidebar: React.FC<RulesSidebarProps> = ({
  checklistTitle,
  standardSummary,
  rules,
  isDefaultChecklist = false,
  sourceModeLabel,
  collapsed,
  onToggleCollapse,
}) => {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  const categories = useMemo(() => {
    const set = new Set<string>();
    rules.forEach((r) => set.add(r.category));
    return ['All', ...Array.from(set)];
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (selectedCategory !== 'All' && r.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.requirement.toLowerCase().includes(q)
      );
    });
  }, [rules, search, selectedCategory]);

  const resolvedSourceLabel =
    sourceModeLabel ||
    (isDefaultChecklist ? 'Default OSHA Baseline' : 'Uploaded Standard');

  return (
    <aside className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <button
        type="button"
        onClick={onToggleCollapse}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
      >
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
            Active Compliance Rules
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span className="font-mono tabular-nums">{rules.length}</span> rules
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{resolvedSourceLabel}</span>
          </p>
        </div>
        <span className="text-slate-500 dark:text-slate-400 shrink-0">
          {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </span>
      </button>

      {!collapsed && (
        <div className="border-t border-slate-200 dark:border-slate-800">
          <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {checklistTitle}
              </p>
              {standardSummary && (
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {standardSummary}
                </p>
              )}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter rules or clause codes..."
                className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-600"
              />
            </div>

            {categories.length > 2 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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

          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
            {filteredRules.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No compliance rules match your filter.
              </div>
            ) : (
              filteredRules.map((rule, index) => (
                <div key={`${rule.code}-${index}`} className="px-5 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                      {rule.code}
                    </span>
                    <SeverityInlineLabel severity={rule.defaultSeverity} />
                  </div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {rule.title}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {rule.requirement}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-500">
                    Category: {rule.category}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
