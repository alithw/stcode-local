import { CheckCircle2, Circle, Clock, FileText, Database } from 'lucide-react';
import type { Difficulty, InputMode, ProblemStatus, Subject, Verdict } from '../types/api';

const VERDICT_STYLES: Record<string, string> = {
  AC: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
  WA: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25',
  RE: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25',
  ERR: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25',
  TLE: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25',
  CE: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25',
  PENDING: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
};

const VERDICT_LABELS: Record<string, string> = {
  AC: 'AC',
  WA: 'WA',
  TLE: 'TLE',
  RE: 'RE',
  CE: 'CE',
  ERR: 'ERR',
  PENDING: '...',
};

export function VerdictBadge({ verdict, size = 'sm' }: { verdict: Verdict | string; size?: 'xs' | 'sm' }) {
  const key = verdict?.toUpperCase() || 'PENDING';
  const cls = VERDICT_STYLES[key] ?? VERDICT_STYLES.PENDING;
  const sizeCls = size === 'xs' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs';
  return (
    <span className={`inline-flex items-center font-mono font-semibold border rounded ${sizeCls} ${cls}`}>
      {VERDICT_LABELS[key] ?? key}
    </span>
  );
}

const DIFFICULTY_META: Record<Difficulty, { label: string; cls: string }> = {
  easy: {
    label: 'Cơ bản',
    cls: 'text-emerald-700 bg-emerald-50/80 border-emerald-200/80 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/20',
  },
  medium: {
    label: 'Trung bình',
    cls: 'text-amber-700 bg-amber-50/80 border-amber-200/80 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/20',
  },
  hard: {
    label: 'Nâng cao',
    cls: 'text-rose-700 bg-rose-50/80 border-rose-200/80 dark:text-rose-400 dark:bg-rose-500/10 dark:border-rose-500/20',
  },
};

export function DifficultyBadge({ difficulty }: { difficulty?: Difficulty | string }) {
  const key = (difficulty?.toLowerCase() as Difficulty) || 'easy';
  const meta = DIFFICULTY_META[key] ?? DIFFICULTY_META.easy;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

const SUBJECT_META: Record<Subject, { label: string; short: string }> = {
  python: { label: 'Python', short: 'PY' },
  java: { label: 'Java OOP', short: 'JAVA' },
  sql: { label: 'SQL', short: 'SQL' },
};

export function SubjectBadge({ subject }: { subject: Subject | string }) {
  const key = (subject?.toLowerCase() as Subject) || 'python';
  const meta = SUBJECT_META[key] ?? { label: subject, short: subject.toUpperCase() };
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-medium rounded border border-slate-200 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark text-slate-700 dark:text-slate-300">
      {meta.label}
    </span>
  );
}

export function InputModeBadge({
  inputMode,
  inputFilename,
  sqlType,
}: {
  inputMode: InputMode;
  inputFilename?: string | null;
  sqlType?: string | null;
}) {
  if (inputMode === 'file') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium rounded border border-blue-200/80 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-500/10 text-accent dark:text-blue-400">
        <FileText className="w-3 h-3" />
        {inputFilename || 'DATA.in'}
      </span>
    );
  }
  if (inputMode === 'sql') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium rounded border border-blue-200/80 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-500/10 text-accent dark:text-blue-400">
        <Database className="w-3 h-3" />
        {sqlType || 'SQL'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-400">
      stdin
    </span>
  );
}

export function StatusIcon({ status }: { status: ProblemStatus }) {
  if (status === 'ac') {
    return (
      <span title="Đã giải (AC)" className="inline-flex items-center text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="w-4 h-4" />
      </span>
    );
  }
  if (status === 'attempted') {
    return (
      <span title="Đang làm" className="inline-flex items-center text-amber-600 dark:text-amber-400">
        <Clock className="w-4 h-4" />
      </span>
    );
  }
  return (
    <span title="Chưa làm" className="inline-flex items-center text-slate-300 dark:text-slate-600">
      <Circle className="w-4 h-4" />
    </span>
  );
}
