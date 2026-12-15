import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Rows3, Timer } from 'lucide-react';
import { formatRuntimeSec } from '../lib/codeExplanation';

interface SqlResultGridProps {
  columns: string[];
  rows: unknown[][];
  rowCount?: number;
  runtimeMs?: number;
  emptyMessage?: string;
  maxHeightClass?: string;
}

export function SqlResultGrid({
  columns,
  rows,
  rowCount,
  runtimeMs,
  emptyMessage = 'Truy vấn thực thi thành công nhưng không có dòng kết quả nào.',
  maxHeightClass = 'max-h-[380px]',
}: SqlResultGridProps) {
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const sortedRows = useMemo(() => {
    if (sortCol === null) return rows;
    return [...rows].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      if (av == null && bv == null) return 0;
      if (av == null) return sortDir === 'asc' ? 1 : -1;
      if (bv == null) return sortDir === 'asc' ? -1 : 1;
      const an = Number(av);
      const bn = Number(bv);
      if (!Number.isNaN(an) && !Number.isNaN(bn) && String(av).trim() !== '' && String(bv).trim() !== '') {
        return sortDir === 'asc' ? an - bn : bn - an;
      }
      return sortDir === 'asc'
        ? String(av).localeCompare(String(bv), 'vi')
        : String(bv).localeCompare(String(av), 'vi');
    });
  }, [rows, sortCol, sortDir]);

  const toggleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      if (sortDir === 'asc') setSortDir('desc');
      else {
        setSortCol(null);
        setSortDir('asc');
      }
    } else {
      setSortCol(colIdx);
      setSortDir('asc');
    }
  };

  const count = rowCount ?? rows.length;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {(rowCount !== undefined || runtimeMs !== undefined) && (
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70 text-xs text-slate-600 dark:text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1.5 tabular-nums-mono">
            <Rows3 className="w-3.5 h-3.5 text-slate-400" />
            {count} dòng · {columns.length} cột
          </span>
          {runtimeMs !== undefined && (
            <span className="inline-flex items-center gap-1 tabular-nums-mono">
              <Timer className="w-3.5 h-3.5 text-slate-400" />
              {formatRuntimeSec(runtimeMs)}
            </span>
          )}
        </div>
      )}

      {columns.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {emptyMessage}
        </div>
      ) : (
        <div className={`overflow-auto ${maxHeightClass}`}>
          <table className="w-full text-left border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-recessed-light dark:bg-recessed-dark border-b border-slate-200 dark:border-[#30363D]">
              <tr>
                <th className="w-10 px-2.5 py-2 text-[11px] font-mono text-slate-400 border-r border-slate-200/70 dark:border-[#30363D] text-right select-none">
                  #
                </th>
                {columns.map((col, idx) => (
                  <th
                    key={`${col}-${idx}`}
                    className="px-3 py-2 font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 border-r border-slate-200/60 dark:border-[#30363D] last:border-r-0 whitespace-nowrap select-none cursor-pointer hover:bg-slate-200/50 dark:hover:bg-white/[0.04]"
                    onClick={() => toggleSort(idx)}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {col}
                      {sortCol === idx ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-accent dark:text-blue-400" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-accent dark:text-blue-400" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-[#30363D]/70 font-mono text-xs">
              {sortedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + 1}
                    className="px-4 py-6 text-center font-sans text-sm text-slate-500 dark:text-slate-400"
                  >
                    {emptyMessage}
                  </td>
                </tr>
              ) : (
                sortedRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-2.5 py-1.5 text-[11px] text-slate-400 border-r border-slate-200/60 dark:border-[#30363D] text-right select-none tabular-nums-mono">
                      {rIdx + 1}
                    </td>
                    {columns.map((_, cIdx) => {
                      const cell = row[cIdx];
                      const isNull = cell === null || cell === undefined;
                      return (
                        <td
                          key={cIdx}
                          className="px-3 py-1.5 border-r border-slate-200/50 dark:border-[#30363D]/60 last:border-r-0 whitespace-pre max-w-[360px] truncate"
                          title={isNull ? 'NULL' : String(cell)}
                        >
                          {isNull ? (
                            <span className="italic text-slate-400 dark:text-slate-500">NULL</span>
                          ) : (
                            <span className="text-slate-800 dark:text-slate-200">{String(cell)}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
