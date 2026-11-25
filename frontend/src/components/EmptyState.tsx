import React from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="card-editorial p-10 text-center flex flex-col items-center justify-center">
      <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark flex items-center justify-center text-slate-400 dark:text-slate-500 mb-3">
        {icon ?? <Inbox className="w-5 h-5" />}
      </div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">{title}</h3>
      {description && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  title = 'Không thể tải dữ liệu',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="card-editorial border-rose-200 dark:border-rose-500/30 p-5 flex items-start gap-3">
      <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">{title}</h3>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 break-words">{message}</p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="btn-secondary mt-3 text-xs py-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            Thử lại
          </button>
        )}
      </div>
    </div>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="card-editorial p-5 animate-pulse space-y-3">
      <div className="h-4 w-1/3 bg-slate-200/80 dark:bg-[#21262D] rounded" />
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className="h-3 bg-slate-200/60 dark:bg-[#21262D]/80 rounded"
          style={{ width: `${92 - idx * 14}%` }}
        />
      ))}
    </div>
  );
}
