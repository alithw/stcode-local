import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

function useIsLargeScreen(): boolean {
  const [isLg, setIsLg] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsLg(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isLg;
}

function readStoredNumber(key: string | undefined, fallback: number, min: number, max: number): number {
  if (!key) return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  } catch {
    return fallback;
  }
}

interface HorizontalSplitPaneProps {
  left: React.ReactNode;
  right: React.ReactNode;
  storageKey?: string;
  defaultLeftPct?: number;
  minLeftPct?: number;
  maxLeftPct?: number;
  className?: string;
}

export function HorizontalSplitPane({
  left,
  right,
  storageKey,
  defaultLeftPct = 46,
  minLeftPct = 28,
  maxLeftPct = 68,
  className = '',
}: HorizontalSplitPaneProps) {
  const isLg = useIsLargeScreen();
  const containerRef = useRef<HTMLDivElement>(null);
  const [leftPct, setLeftPct] = useState(() =>
    readStoredNumber(storageKey, defaultLeftPct, minLeftPct, maxLeftPct)
  );
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(maxLeftPct, Math.max(minLeftPct, pct));
      setLeftPct(clamped);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, clamped.toFixed(2));
        } catch {
          // ignore storage quota errors
        }
      }
    };
    const onUp = () => setIsDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging, minLeftPct, maxLeftPct, storageKey]);

  return (
    <div
      ref={containerRef}
      className={`flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden ${className}`}
    >
      {isDragging && <div className="fixed inset-0 z-50 cursor-col-resize select-none" />}

      {/* Left Pane */}
      <div
        className="w-full h-[42%] lg:h-full shrink-0 flex flex-col min-h-0 overflow-hidden border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark"
        style={isLg ? { width: `${leftPct}%` } : undefined}
      >
        {left}
      </div>

      {/* Horizontal Draggable Splitter (lg+) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Thay đổi kích thước hai khung"
        onMouseDown={() => setIsDragging(true)}
        className={`hidden lg:flex w-1.5 cursor-col-resize items-center justify-center bg-recessed-light dark:bg-recessed-dark hover:bg-accent/30 transition-colors shrink-0 ${
          isDragging ? 'bg-accent/50' : ''
        }`}
        title="Kéo để thay đổi kích thước hai khung"
      >
        <div className="w-0.5 h-8 rounded-full bg-slate-300 dark:bg-slate-600" />
      </div>

      {/* Right Pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-canvas-light dark:bg-canvas-dark">
        {right}
      </div>
    </div>
  );
}

interface VerticalEditorSplitProps {
  top: React.ReactNode;
  bottomHeader: React.ReactNode;
  bottomBody: React.ReactNode;
  isOpen: boolean;
  onToggleOpen: (open: boolean) => void;
  storageKey?: string;
  defaultBottomPct?: number;
  minBottomPx?: number;
  maxBottomPct?: number;
  bodyClassName?: string;
}

export function VerticalEditorSplit({
  top,
  bottomHeader,
  bottomBody,
  isOpen,
  onToggleOpen,
  storageKey,
  defaultBottomPct = 42,
  minBottomPx = 140,
  maxBottomPct = 72,
  bodyClassName = 'p-3.5',
}: VerticalEditorSplitProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [bottomPct, setBottomPct] = useState(() =>
    readStoredNumber(storageKey, defaultBottomPct, 20, maxBottomPct)
  );
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const minPx = Math.min(minBottomPx, rect.height * 0.55);
      const maxPx = rect.height * (maxBottomPct / 100);
      const rawPx = rect.bottom - e.clientY;
      const clampedPx = Math.min(maxPx, Math.max(minPx, rawPx));
      const pct = (clampedPx / rect.height) * 100;
      setBottomPct(pct);
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, pct.toFixed(2));
        } catch {
          // ignore storage quota errors
        }
      }
    };
    const onUp = () => setIsDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging, minBottomPx, maxBottomPct, storageKey]);

  return (
    <div ref={containerRef} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {isDragging && <div className="fixed inset-0 z-50 cursor-row-resize select-none" />}

      {/* Top Pane (Monaco wrapper strictly absolute-positioned inside flex-1 min-h-0) */}
      <div className="flex-1 min-h-0 relative overflow-hidden bg-canvas-light dark:bg-canvas-dark">
        <div className="absolute inset-0">{top}</div>
      </div>

      {/* Draggable Vertical Splitter */}
      {isOpen && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Kéo để thay đổi chiều cao panel dưới"
          onMouseDown={() => setIsDragging(true)}
          className={`h-1.5 cursor-row-resize flex items-center justify-center border-t border-slate-200/80 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark hover:bg-accent/25 transition-colors shrink-0 ${
            isDragging ? 'bg-accent/45' : ''
          }`}
          title="Kéo lên/xuống để thay đổi chiều cao panel dưới"
        >
          <div className="h-0.5 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
        </div>
      )}

      {/* Bottom Collapsible Panel */}
      <div
        className={`${
          isOpen ? 'min-h-0' : 'h-9 border-t border-slate-200/90 dark:border-[#30363D]'
        } bg-surface-light dark:bg-surface-dark flex flex-col shrink-0 overflow-hidden`}
        style={isOpen ? { height: `clamp(${minBottomPx}px, ${bottomPct}%, ${maxBottomPct}%)` } : undefined}
      >
        {/* 36px Header Bar */}
        <div
          className={`h-9 px-3 bg-recessed-light/60 dark:bg-recessed-dark/60 flex items-center justify-between gap-2 shrink-0 ${
            isOpen ? 'border-b border-slate-200/80 dark:border-[#30363D]' : ''
          }`}
        >
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto">{bottomHeader}</div>

          <button
            type="button"
            onClick={() => onToggleOpen(!isOpen)}
            aria-expanded={isOpen}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
            title={isOpen ? 'Ẩn panel dưới để mở rộng trình soạn thảo' : 'Hiện panel dưới'}
          >
            {isOpen ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Ẩn panel dưới</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Hiện panel dưới</span>
              </>
            )}
          </button>
        </div>

        {/* Scrollable Panel Body */}
        {isOpen && <div className={`flex-1 min-h-0 overflow-y-auto ${bodyClassName}`}>{bottomBody}</div>}
      </div>
    </div>
  );
}
