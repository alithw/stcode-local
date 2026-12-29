import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import {
  BookOpen,
  Code2,
  Database,
  FileQuestion,
  FolderSync,
  LayoutDashboard,
  Moon,
  Search,
  Sun,
  Terminal,
  Activity,
  Menu,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useTheme } from '../contexts/ThemeContext';
import type { HealthResponse } from '../types/api';
import { CommandPalette } from './CommandPalette';

const NAV_ITEMS = [
  { to: '/', label: 'Tổng quan', icon: LayoutDashboard, end: true },
  { to: '/courses', label: 'Khóa học', icon: BookOpen, end: false },
  { to: '/practice', label: 'Luyện tập', icon: Code2, end: false },
  { to: '/sql-lab', label: 'SQL Lab', icon: Database, end: false },
  { to: '/quiz', label: 'Trắc nghiệm', icon: FileQuestion, end: false },
  { to: '/data', label: 'Dữ liệu', icon: FolderSync, end: false },
];

export interface LayoutControls {
  openCommandPalette: () => void;
  paletteOpen: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  health: HealthResponse | null;
  healthError: boolean;
  overallHealthy: boolean;
}

const LayoutContext = createContext<LayoutControls>({
  openCommandPalette: () => {},
  paletteOpen: false,
  theme: 'dark',
  toggleTheme: () => {},
  health: null,
  healthError: false,
  overallHealthy: false,
});

export function useLayoutControls(): LayoutControls {
  return useContext(LayoutContext);
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);

  // Distraction-free focus routes hide the global top navbar
  const isQuizFocusSession =
    location.pathname.startsWith('/quiz') &&
    new URLSearchParams(location.search).get('session') === '1';

  // Full-bleed locked-viewport workspace pages
  const isLockedWorkspace =
    /^\/practice\/[^/]+/.test(location.pathname) ||
    location.pathname.startsWith('/sql-lab') ||
    /^\/lessons\/[^/]+/.test(location.pathname);

  const isFocusRoute = isLockedWorkspace || isQuizFocusSession;

  // Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Poll /api/health every 30s
  useEffect(() => {
    let cancelled = false;
    const fetchHealth = async () => {
      try {
        const data = await api.getHealth();
        if (!cancelled) {
          setHealth(data);
          setHealthError(false);
        }
      } catch {
        if (!cancelled) setHealthError(true);
      }
    };
    fetchHealth();
    const id = window.setInterval(fetchHealth, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // Close status popover on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (statusRef.current && !statusRef.current.contains(e.target as Node)) {
        setStatusOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const overallHealthy =
    !healthError && Boolean(health?.sqlite && health?.mssql?.available && health?.mariadb?.available);
  const partialHealthy = !healthError && Boolean(health?.sqlite);

  const layoutControls = useMemo<LayoutControls>(
    () => ({
      openCommandPalette: () => setPaletteOpen(true),
      paletteOpen,
      theme,
      toggleTheme,
      health,
      healthError,
      overallHealthy,
    }),
    [paletteOpen, theme, toggleTheme, health, healthError, overallHealthy]
  );

  return (
    <LayoutContext.Provider value={layoutControls}>
    <div
      className={
        isLockedWorkspace
          ? 'h-screen overflow-hidden flex flex-col bg-canvas-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC]'
          : 'min-h-screen flex flex-col bg-canvas-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC]'
      }
    >
      {!isFocusRoute && (
      <header className="sticky top-0 z-40 h-14 shrink-0 bg-surface-light/95 dark:bg-surface-dark/95 backdrop-blur border-b border-slate-200/80 dark:border-[#30363D]">
        <div className="h-full max-w-[1440px] mx-auto px-4 flex items-center justify-between gap-3">
          {/* Brand + Nav */}
          <div className="flex items-center gap-6 min-w-0">
            <Link to="/" className="flex items-center gap-2.5 shrink-0 group">
              <div className="w-7 h-7 rounded-md bg-accent text-white flex items-center justify-center font-mono text-xs font-bold shadow-hairline">
                <Terminal className="w-4 h-4" />
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-bold text-[15px] tracking-tight text-slate-900 dark:text-[#F0F6FC]">
                  STCode
                </span>
                <span className="hidden sm:inline text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  local
                </span>
              </div>
            </Link>

            <nav className="hidden lg:flex items-center gap-1" aria-label="Điều hướng chính">
              {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13.5px] font-medium transition-colors ${
                      isActive
                        ? 'bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-[#F0F6FC] hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]'
                    }`
                  }
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
          </div>

          {/* Right actions */}
          <div className="flex items-center gap-2">
            {/* Command Palette button */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 bg-recessed-light dark:bg-recessed-dark border border-slate-200/90 dark:border-[#30363D] rounded-md hover:border-slate-300 dark:hover:border-slate-500 transition-colors"
              title="Tìm nhanh (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline pr-4">Tìm bài tập, bài học...</span>
              <kbd className="kbd-badge hidden sm:inline-flex">Ctrl K</kbd>
            </button>

            {/* System Health Indicator */}
            <div className="relative" ref={statusRef}>
              <button
                type="button"
                onClick={() => setStatusOpen((s) => !s)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:bg-recessed-light dark:hover:bg-recessed-dark transition-colors"
                title="Trạng thái trình chấm & CSDL"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    healthError
                      ? 'bg-rose-500'
                      : overallHealthy
                      ? 'bg-emerald-500'
                      : partialHealthy
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                  }`}
                />
                <span className="hidden sm:inline text-slate-700 dark:text-slate-300">
                  {healthError ? 'Offline' : overallHealthy ? 'Hệ thống sẵn sàng' : 'Trạng thái'}
                </span>
              </button>

              {statusOpen && (
                <div className="absolute right-0 mt-2 w-80 card-editorial shadow-xl p-3.5 z-50">
                  <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-200/80 dark:border-[#30363D]">
                    <span className="text-xs font-semibold text-slate-900 dark:text-[#F0F6FC] flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-accent" />
                      Trạng thái Engine cục bộ
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {healthError ? 'ERR' : health?.status ?? '...'}
                    </span>
                  </div>

                  {healthError ? (
                    <p className="text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
                      Không thể kết nối tới backend tại <code className="font-mono">/api/health</code>. Hãy đảm bảo máy chủ Rust đang chạy.
                    </p>
                  ) : !health ? (
                    <p className="text-xs text-slate-500">Đang kiểm tra trạng thái...</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      <StatusRow
                        label="SQLite (Kho dữ liệu)"
                        ok={health.sqlite}
                        detail={health.sqlite ? 'Đã kết nối' : 'Lỗi kết nối'}
                      />
                      <StatusRow
                        label="SQL Server (T-SQL)"
                        ok={health.mssql?.available ?? false}
                        detail={health.mssql?.message || (health.mssql?.available ? 'Sẵn sàng' : 'Chưa sẵn sàng')}
                      />
                      <StatusRow
                        label="MariaDB (MySQL)"
                        ok={health.mariadb?.available ?? false}
                        detail={health.mariadb?.message || (health.mariadb?.available ? 'Sẵn sàng' : 'Chưa sẵn sàng')}
                      />
                      <div className="pt-2 mt-2 border-t border-slate-200/70 dark:border-[#30363D] space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <RuntimeRow label="Python" version={health.python_version} />
                        <RuntimeRow label="Java JDK" version={health.java_version} />
                        <RuntimeRow label="C (GCC)" version={health.c_version} optional />
                        <RuntimeRow label="C++ (G++)" version={health.cpp_version} optional />
                        <RuntimeRow label="Node.js" version={health.node_version} optional />
                        <RuntimeRow label="Go" version={health.go_version} optional />
                        <RuntimeRow label="Rust" version={health.rust_version} optional />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-md border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark text-slate-600 dark:text-slate-300 hover:bg-recessed-light dark:hover:bg-recessed-dark transition-colors"
              title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              aria-label="Chuyển giao diện sáng/tối"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Mobile menu toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 rounded-md border border-slate-200/90 dark:border-[#30363D] text-slate-600 dark:text-slate-300"
              aria-label="Menu điều hướng"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-b border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark px-4 py-2.5 space-y-1">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium ${
                    isActive
                      ? 'bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`
                }
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        )}
      </header>
      )}

      <main
        className={
          isLockedWorkspace
            ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
            : isQuizFocusSession
            ? 'flex-1 flex flex-col min-h-0'
            : 'flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6'
        }
      >
        {children}
      </main>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
    </LayoutContext.Provider>
  );
}

function RuntimeRow({
  label,
  version,
  optional = false,
}: {
  label: string;
  version?: string | null;
  optional?: boolean;
}) {
  const trimmed = version?.trim() ?? '';
  const missing =
    !trimmed || /^(not found|unavailable|none|missing|n\/a)$/i.test(trimmed);
  const fallback = optional ? 'Chưa cài (tùy chọn)' : 'Không tìm thấy';
  return (
    <div className="flex justify-between gap-2">
      <span className="shrink-0">{label}</span>
      <span
        className={`truncate max-w-[180px] ${
          missing
            ? 'text-slate-400 dark:text-slate-500'
            : 'text-slate-700 dark:text-slate-300'
        }`}
        title={missing ? fallback : trimmed}
      >
        {missing ? fallback : trimmed}
      </span>
    </div>
  );
}

function StatusRow({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className={`w-2 h-2 rounded-full shrink-0 ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
        <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{label}</span>
      </div>
      <span
        className={`text-[11px] text-right shrink-0 max-w-[120px] truncate ${
          ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
        }`}
        title={detail}
      >
        {ok ? 'Sẵn sàng' : detail}
      </span>
    </div>
  );
}
