export function CodeDiffViewer({
  expected,
  actual,
  expectedLabel = 'Đầu ra chuẩn (Expected)',
  actualLabel = 'Đầu ra thực tế (Actual)',
}: {
  expected?: string;
  actual?: string;
  expectedLabel?: string;
  actualLabel?: string;
}) {
  const expLines = (expected ?? '').replace(/\r\n/g, '\n').split('\n');
  const actLines = (actual ?? '').replace(/\r\n/g, '\n').split('\n');
  const maxLines = Math.max(expLines.length, actLines.length);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <div className="rounded-md border border-slate-200/90 dark:border-[#30363D] overflow-hidden bg-surface-light dark:bg-canvas-dark">
        <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-recessed-light dark:bg-recessed-dark border-b border-slate-200/80 dark:border-[#30363D]">
          {expectedLabel}
        </div>
        <div className="p-2.5 overflow-x-auto max-h-56 font-mono text-xs leading-relaxed">
          {Array.from({ length: maxLines }).map((_, i) => {
            const eLine = expLines[i];
            const aLine = actLines[i];
            const differs = (eLine ?? '').trimEnd() !== (aLine ?? '').trimEnd();
            return (
              <div
                key={i}
                className={`flex gap-2 px-1.5 rounded-sm ${
                  differs ? 'bg-emerald-500/10 text-emerald-900 dark:text-emerald-300' : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="w-6 text-right text-[11px] text-slate-400 select-none shrink-0 tabular-nums-mono">
                  {i + 1}
                </span>
                <span className="whitespace-pre">{eLine ?? ''}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-md border border-slate-200/90 dark:border-[#30363D] overflow-hidden bg-surface-light dark:bg-canvas-dark">
        <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-recessed-light dark:bg-recessed-dark border-b border-slate-200/80 dark:border-[#30363D]">
          {actualLabel}
        </div>
        <div className="p-2.5 overflow-x-auto max-h-56 font-mono text-xs leading-relaxed">
          {Array.from({ length: maxLines }).map((_, i) => {
            const eLine = expLines[i];
            const aLine = actLines[i];
            const differs = (eLine ?? '').trimEnd() !== (aLine ?? '').trimEnd();
            return (
              <div
                key={i}
                className={`flex gap-2 px-1.5 rounded-sm ${
                  differs ? 'bg-rose-500/12 text-rose-900 dark:text-rose-300' : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="w-6 text-right text-[11px] text-slate-400 select-none shrink-0 tabular-nums-mono">
                  {i + 1}
                </span>
                <span className="whitespace-pre">{aLine ?? ''}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
