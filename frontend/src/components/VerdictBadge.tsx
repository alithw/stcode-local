import { BookOpen, CheckCircle2, Circle, Clock, Code2, Database, FileText, FolderOpen, Sparkles } from 'lucide-react';
import type { Difficulty, InputMode, LessonType, ProblemStatus, Subject, Verdict } from '../types/api';

const VERDICT_STYLES: Record<string, string> = {
  AC: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25',
  WA: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/25',
  MLE: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/10 dark:text-purple-300 dark:border-purple-500/30',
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
  MLE: 'MLE',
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
  warmup: {
    label: 'Khởi động',
    cls: 'text-sky-700 bg-sky-50/90 border-sky-200/90 dark:text-sky-300 dark:bg-sky-500/15 dark:border-sky-500/30',
  },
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
    <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 text-[11px] font-medium border rounded ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

export function resolveLessonType(
  lessonType?: LessonType | string | null,
  problemCount?: number | null
): LessonType {
  if (problemCount === 0) return 'reading';
  const key = lessonType?.toLowerCase();
  if (key === 'reading' || key === 'guided' || key === 'practice') {
    return key;
  }
  return 'practice';
}

const LESSON_TYPE_META: Record<
  LessonType,
  { label: string; cls: string; Icon: typeof BookOpen }
> = {
  reading: {
    label: 'Đọc hiểu',
    cls: 'text-sky-700 bg-sky-50/85 border-sky-200/80 dark:text-sky-300 dark:bg-sky-500/10 dark:border-sky-500/25',
    Icon: BookOpen,
  },
  guided: {
    label: 'Thực hành cú pháp',
    cls: 'text-emerald-700 bg-emerald-50/85 border-emerald-200/80 dark:text-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/25',
    Icon: Sparkles,
  },
  practice: {
    label: 'Thực chiến',
    cls: 'text-amber-700 bg-amber-50/85 border-amber-200/80 dark:text-amber-300 dark:bg-amber-500/10 dark:border-amber-500/25',
    Icon: Code2,
  },
};

export function LessonTypeBadge({
  lessonType,
  problemCount,
  size = 'sm',
}: {
  lessonType?: LessonType | string | null;
  problemCount?: number | null;
  size?: 'xs' | 'sm';
}) {
  const resolved = resolveLessonType(lessonType, problemCount);
  const { label, cls, Icon } = LESSON_TYPE_META[resolved];
  const sizeCls =
    size === 'xs' ? 'px-1.5 py-0.5 text-[10.5px] gap-1' : 'px-2 py-0.5 text-[11px] gap-1';
  const iconCls = size === 'xs' ? 'w-2.5 h-2.5 shrink-0' : 'w-3 h-3 shrink-0';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap font-medium border rounded ${sizeCls} ${cls}`}
    >
      <Icon className={iconCls} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

const SUBJECT_META: Record<Subject, { label: string; short: string }> = {
  python: { label: 'Python', short: 'PY' },
  java: { label: 'Java OOP', short: 'JAVA' },
  sql: { label: 'SQL', short: 'SQL' },
  dsa: { label: 'CTDL & GT', short: 'DSA' },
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
  if (inputMode === 'multi_file') {
    return (
      <span
        title={inputFilename ? `Nhiều tệp / tệp nhị phân (${inputFilename})` : 'Nhiều tệp / tệp nhị phân'}
        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium rounded border border-violet-200/80 dark:border-violet-500/25 bg-violet-50/70 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300"
      >
        <FolderOpen className="w-3 h-3" />
        {inputFilename ? `nhiều file · ${inputFilename}` : 'nhiều file / nhị phân'}
      </span>
    );
  }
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

export function getProblemRowTone(status: ProblemStatus): { rowClass: string; firstCellClass: string } {
  if (status === 'ac') {
    return {
      rowClass:
        'bg-emerald-500/[0.08] hover:bg-emerald-500/[0.14] dark:bg-emerald-500/[0.12] dark:hover:bg-emerald-500/[0.18]',
      firstCellClass: 'border-l-[3px] border-l-emerald-500',
    };
  }
  if (status === 'attempted') {
    return {
      rowClass:
        'bg-rose-500/[0.07] hover:bg-rose-500/[0.13] dark:bg-rose-500/[0.11] dark:hover:bg-rose-500/[0.17]',
      firstCellClass: 'border-l-[3px] border-l-rose-500',
    };
  }
  return {
    rowClass: 'hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.025]',
    firstCellClass: 'border-l-[3px] border-l-transparent',
  };
}

export function ProblemStatusBadge({
  status,
  lastVerdict,
  size = 'xs',
}: {
  status: ProblemStatus;
  lastVerdict?: Verdict | string | null;
  size?: 'xs' | 'sm';
}) {
  if (status === 'ac') {
    return <VerdictBadge verdict="AC" size={size} />;
  }
  if (status === 'attempted') {
    return <VerdictBadge verdict={lastVerdict || 'WA'} size={size} />;
  }
  return (
    <span title="Chưa làm" className="inline-flex items-center text-slate-300 dark:text-slate-600">
      <Circle className="w-4 h-4" aria-hidden="true" />
      <span className="sr-only">Chưa làm</span>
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
