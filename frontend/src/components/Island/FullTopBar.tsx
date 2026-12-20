import React, { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { AppWindow, Download, Hourglass, Timer } from 'lucide-react';
import type {
  ActiveWindowInfo,
  AppearanceConfig,
  DownloadJob,
  MediaJob,
  TaskbarPinnedApp,
} from '../../types/ipc';
import { useTimeFormat } from '../../hooks/useTimeFormat';
import { MediaBars } from './MediaBars';
import { formatClockTime } from './timeFormat';
import type { ClockTools } from './useClockTools';
import {
  formatPillStopwatch,
  formatPillTimer,
  isStopwatchVisible,
  isTimerVisible,
  type PillStat,
} from './pillTools';

const ACTIVE_WINDOW_URL = 'http://127.0.0.1:8765/api/system/active-window';
const ACTIVE_WINDOW_POLL_MS = 1000;
interface OpenWindowInfo extends ActiveWindowInfo {
  is_active?: boolean;
  is_minimized?: boolean;
}
const FALLBACK_COLORS = ['#7dd3fc', '#c4b5fd', '#f0c36a', '#86efac', '#f9a8d4'];

function fallbackColor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

/** The window title without a trailing " - app_name" / " — app_name" suffix. */
function windowDetail(appName: string, title: string): string {
  const app = appName.trim();
  const full = title.trim();
  if (!full) return '';
  if (!app) return full;
  const lowerFull = full.toLowerCase();
  const lowerApp = app.toLowerCase();
  if (lowerFull === lowerApp) return '';
  for (const separator of [' - ', ' — ', ' – ', ' | ', ' · ']) {
    const suffix = separator + lowerApp;
    if (lowerFull.endsWith(suffix)) {
      return full.slice(0, full.length - suffix.length).trim();
    }
  }
  return full;
}

const BookStackDock: React.FC<{
  apps: TaskbarPinnedApp[];
  side: 'left' | 'right';
  stack: boolean;
  iconSize: number;
  onLaunchApp: (app: TaskbarPinnedApp) => void;
}> = ({ apps, side, stack, iconSize, onLaunchApp }) => {
  const [fanned, setFanned] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [failedIcons, setFailedIcons] = useState<Record<string, boolean>>({});

  if (apps.length === 0) return null;

  const fannedOut = stack && fanned;

  return (
    <div
      role="group"
      aria-label={side === 'left' ? 'Pinned apps left' : 'Pinned apps right'}
      className={`flex items-center ${side === 'left' ? 'justify-end' : 'justify-start'} ${
        stack ? '' : 'gap-1.5'
      }`}
      onMouseEnter={() => setFanned(true)}
      onMouseLeave={() => {
        setFanned(false);
        setHoveredId(null);
      }}
      onFocusCapture={() => setFanned(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFanned(false);
          setHoveredId(null);
        }
      }}
    >
      {apps.map((app, index) => {
        const isHovered = hoveredId === app.id;
        const marginLeft = stack
          ? index === 0
            ? 0
            : fannedOut
              ? 6
              : -11
          : 0;
        return (
          <button
            key={app.id}
            type="button"
            title={app.missing ? `${app.name} (missing)` : app.name}
            aria-label={`${app.name}${app.missing ? ' (missing)' : ''}`}
            onPointerEnter={() => setHoveredId(app.id)}
            onPointerLeave={() => setHoveredId((current) => (current === app.id ? null : current))}
            onFocus={() => setHoveredId(app.id)}
            onBlur={() => setHoveredId((current) => (current === app.id ? null : current))}
            onClick={(event) => {
              event.stopPropagation();
              onLaunchApp(app);
            }}
            className="relative flex shrink-0 items-center justify-center rounded-md border outline-none transition-[margin,transform,box-shadow] duration-200 ease-out focus-visible:ring-1 focus-visible:ring-[var(--aether-accent)]"
            style={{
              width: iconSize,
              height: iconSize,
              marginLeft,
              zIndex: isHovered ? 40 : 10 + index * 2 + (index % 2),
              opacity: app.missing ? 0.55 : 1,
              transform: isHovered ? 'translateY(-1px) scale(1.05)' : 'scale(1)',
              backgroundColor: isHovered
                ? 'rgba(40, 42, 48, 0.98)'
                : 'rgba(26, 28, 33, 0.96)',
              borderColor: isHovered
                ? 'var(--aether-accent)'
                : 'rgba(255,255,255,0.14)',
              boxShadow: isHovered
                ? '0 4px 12px rgba(0,0,0,0.4), 0 0 0 1px var(--aether-accent)'
                : stack && !fannedOut
                  ? '-2px 0 5px rgba(0,0,0,0.42), 0 1px 2px rgba(0,0,0,0.28)'
                  : '0 1px 3px rgba(0,0,0,0.3)',
            }}
          >
            {app.icon && !failedIcons[app.id] ? (
              <img
                src={app.icon}
                alt=""
                draggable={false}
                onError={() =>
                  setFailedIcons((previous) => ({ ...previous, [app.id]: true }))
                }
                className="rounded-[3px] object-contain"
                style={{ width: iconSize - 12, height: iconSize - 12 }}
              />
            ) : (
              <AppWindow
                size={iconSize - 12}
                strokeWidth={1.8}
                style={{ color: fallbackColor(app.name) }}
                aria-hidden
              />
            )}
            {app.running === true ? (
              <span
                aria-hidden
                className="absolute left-1/2 -translate-x-1/2 rounded-full"
                style={{
                  bottom: -4,
                  width: isHovered ? 10 : 3,
                  height: 2,
                  backgroundColor: 'var(--aether-accent)',
                  transition: 'width 200ms ease-out',
                }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
};

interface FullTopBarProps {
  appearance: AppearanceConfig;
  apps: TaskbarPinnedApp[];
  now: Date;
  mediaActive: boolean;
  spotify: boolean;
  stats: PillStat[];
  showClock: boolean;
  clockTools: ClockTools;
  job: MediaJob | null;
  downloadJob?: DownloadJob | null;
  onOpen: () => void;
  onLaunchApp: (app: TaskbarPinnedApp) => void;
}

export const FullTopBar: React.FC<FullTopBarProps> = ({
  appearance,
  apps,
  now,
  mediaActive,
  spotify,
  stats,
  showClock,
  clockTools,
  job,
  downloadJob,
  onOpen,
  onLaunchApp,
}) => {
  const timeFormat = useTimeFormat();
  const barHeight = appearance.full_bar_height ?? 38;
  const iconSize = barHeight <= 34 ? 24 : 26;
  const showActiveWindow = appearance.full_bar_show_active_window ?? true;
  const activeWindowMode = appearance.full_bar_active_window_mode ?? 'icon_and_name';
  const stackTaskbar = appearance.full_bar_stack_taskbar ?? true;

  const [activeWindow, setActiveWindow] = useState<OpenWindowInfo | null>(null);
  const [windows, setWindows] = useState<OpenWindowInfo[]>([]);
  const [failedIcons, setFailedIcons] = useState<Record<string, boolean>>({});
  const pollRef = useRef<() => void>(() => undefined);

  // In Tauri, subscribe to the native WinEvent hook (zero 1 Hz HTTP polling).
  // Plain browser previews keep the lightweight backend HTTP poll fallback.
  useEffect(() => {
    if (!showActiveWindow) return;
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    let timer: number | null = null;

    if (isTauri()) {
      const refresh = async () => {
        try {
          const list = await invoke<OpenWindowInfo[]>('list_open_windows');
          if (cancelled || !Array.isArray(list)) return;
          setWindows(list);
          const active = list.find((w) => w.is_active) ?? null;
          if (active) setActiveWindow(active);
        } catch {
          // Ignore transient IPC errors while the window is initializing.
        }
      };
      pollRef.current = () => void refresh();
      void refresh();
      void listen('aether:open-windows-changed', () => {
        if (!cancelled) void refresh();
      })
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => undefined);
    } else {
      const poll = async () => {
        try {
          const response = await fetch(ACTIVE_WINDOW_URL);
          if (!response.ok) return;
          const data = (await response.json()) as {
            window?: OpenWindowInfo | null;
            windows?: OpenWindowInfo[];
          };
          if (cancelled) return;
          if (data.window) setActiveWindow(data.window);
          if (Array.isArray(data.windows)) setWindows(data.windows);
        } catch {
          // The backend may still be starting; the next poll retries quietly.
        }
      };
      pollRef.current = () => void poll();
      void poll();
      timer = window.setInterval(() => void poll(), ACTIVE_WINDOW_POLL_MS);
    }

    return () => {
      cancelled = true;
      pollRef.current = () => undefined;
      if (unlisten) unlisten();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [showActiveWindow]);

  const focusWindow = (event: React.MouseEvent, win: OpenWindowInfo) => {
    event.stopPropagation();
    if (isTauri()) {
      void invoke('focus_open_window', { hwnd: win.hwnd }).catch(() => undefined);
    } else {
      void fetch(`http://127.0.0.1:8765/api/system/windows/${win.hwnd}/focus`, {
        method: 'POST',
      }).catch(() => undefined);
    }
    window.setTimeout(() => pollRef.current(), 150);
  };

  const splitIndex = Math.ceil(apps.length / 2);
  const leftApps = apps.slice(0, splitIndex);
  const rightApps = apps.slice(splitIndex);
  // Equal side slots keep the clock dead-center even when the split is uneven
  // or a stack fans out on hover.
  const sideCount = Math.max(leftApps.length, rightApps.length);
  const dockSlotWidth =
    sideCount === 0 ? 0 : sideCount * iconSize + (sideCount - 1) * 6;
  const time = formatClockTime(now, timeFormat);

  const timerVisible = isTimerVisible(clockTools.timer);
  const stopwatchVisible = isStopwatchVisible(clockTools.stopwatch);
  const timerText = formatPillTimer(clockTools.timer.remainingMs);
  const stopwatchText = formatPillStopwatch(clockTools.stopwatch.elapsedMs);
  const hasRight =
    timerVisible || stopwatchVisible || mediaActive || stats.length > 0;
  const timerTone = clockTools.timer.finished
    ? 'text-[var(--aether-accent-text)]'
    : clockTools.timer.running
      ? 'text-[var(--aether-text-1)]'
      : 'text-[var(--aether-text-3)]';
  const stopwatchTone = clockTools.stopwatch.running
    ? 'text-[var(--aether-text-1)]'
    : 'text-[var(--aether-text-3)]';
  const rightStatus = [
    timerVisible
      ? `Timer ${timerText} ${
          clockTools.timer.finished
            ? 'finished'
            : clockTools.timer.running
              ? 'remaining'
              : 'paused'
        }`
      : null,
    stopwatchVisible
      ? `Stopwatch ${stopwatchText}${clockTools.stopwatch.running ? '' : ' paused'}`
      : null,
  ]
    .filter(Boolean)
    .join('. ');

  const centerReadout = (() => {
    if (downloadJob) {
      const percent = Math.max(0, Math.min(100, Math.round(downloadJob.progress)));
      const indeterminate =
        downloadJob.progress <= 0 && downloadJob.status === 'downloading';
      const label = downloadJob.status === 'queued' ? 'Queued' : 'Downloading';
      return (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          aria-label={`${label} ${downloadJob.file_name || downloadJob.url}, ${percent} percent`}
          className="focus-inset flex shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-[var(--aether-text-1)] outline-none"
        >
          <Download
            size={11}
            strokeWidth={2.4}
            aria-hidden
            className="shrink-0 text-emerald-400"
          />
          <span className="shrink-0 text-[9px] font-semibold uppercase tracking-[0.12em] text-emerald-400">
            {label}
          </span>
          <span className="h-1.5 w-[60px] shrink-0 overflow-hidden rounded-full bg-[var(--aether-surface-3)]">
            <span
              className={`block h-full rounded-full bg-emerald-400 ${
                indeterminate
                  ? 'w-1/3 animate-pulse motion-reduce:animate-none'
                  : 'transition-[width] duration-200'
              }`}
              style={indeterminate ? undefined : { width: `${percent}%` }}
            />
          </span>
          <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums">
            {percent}%
          </span>
        </button>
      );
    }
    if (job) {
      const percent =
        job.progress == null
          ? null
          : Math.max(0, Math.min(100, Math.round(job.progress * 100)));
      const label =
        job.status === 'queued'
          ? 'Queued'
          : job.action === 'COMPRESS'
            ? 'Compressing'
            : 'Converting';
      return (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          aria-label={`${label} ${job.file_name}${
            percent == null ? '' : `, ${percent} percent`
          }`}
          className="focus-inset flex shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-[var(--aether-text-1)] outline-none"
        >
          <span className="shrink-0 text-[9px] font-semibold uppercase tracking-[0.12em] text-[var(--aether-text-3)]">
            {label}
          </span>
          <span className="h-1.5 w-[60px] shrink-0 overflow-hidden rounded-full bg-[var(--aether-surface-3)]">
            <span
              className={`block h-full rounded-full bg-[var(--aether-accent)] ${
                percent == null
                  ? 'w-1/3 animate-pulse motion-reduce:animate-none'
                  : 'transition-[width] duration-200'
              }`}
              style={percent == null ? undefined : { width: `${percent}%` }}
            />
          </span>
          <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums">
            {percent == null ? '…' : `${percent}%`}
          </span>
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
        aria-label={`Open Aether command center. ${time}`}
        className="focus-inset flex h-full shrink-0 items-center justify-center rounded-md px-1.5 text-[var(--aether-text-1)] outline-none"
      >
        <span className="whitespace-nowrap text-center font-mono text-[13px] font-semibold tabular-nums tracking-[0.01em]">
          {showClock ? time : ''}
        </span>
      </button>
    );
  })();

  return (
    <div
      className="grid h-full w-full grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 text-[var(--aether-text-1)]"
      style={{ minHeight: barHeight }}
    >
      {/* Left: all open windows */}
      <div className="flex min-w-0 items-center justify-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {showActiveWindow ? (
          <div
            role="group"
            aria-label="Open windows"
            className="flex min-w-0 items-center gap-1 pr-1"
          >
            {windows.map((win) => {
              const appName = win.app_name?.trim() || '';
              const label =
                appName || windowDetail('', win.title ?? '') || win.title || 'Window';
              const isActive =
                !win.is_minimized &&
                (Boolean(win.is_active) || win.hwnd === activeWindow?.hwnd);
              const minimizedSuffix = win.is_minimized ? ' (minimized)' : '';
              const iconKey = `${win.hwnd}|${win.icon ?? ''}`;
              const showIcon = Boolean(win.icon) && !failedIcons[iconKey];
              return (
                <button
                  key={win.hwnd}
                  type="button"
                  title={`${win.title || label}${minimizedSuffix}`}
                  aria-label={`Focus ${win.title || label}${minimizedSuffix}${isActive ? ' (active)' : ''}`}
                  onClick={(event) => focusWindow(event, win)}
                  className={`focus-inset flex h-[26px] shrink-0 items-center gap-1.5 rounded-md border outline-none transition-colors ${
                    activeWindowMode === 'icon_only' ? 'px-1.5' : 'max-w-[160px] px-1.5'
                  } ${
                    isActive
                      ? 'border-[var(--aether-accent)]/40 bg-[var(--aether-accent)]/15 text-[var(--aether-text-1)]'
                      : `border-transparent bg-white/[0.04] text-[var(--aether-text-2)] ${
                          win.is_minimized
                            ? 'opacity-50 hover:opacity-90'
                            : 'opacity-75 hover:opacity-100'
                        }`
                  }`}
                >
                  {showIcon ? (
                    <img
                      src={win.icon ?? ''}
                      alt=""
                      draggable={false}
                      onError={() =>
                        setFailedIcons((previous) => ({ ...previous, [iconKey]: true }))
                      }
                      className="h-[15px] w-[15px] shrink-0 rounded-[3px] object-contain"
                    />
                  ) : (
                    <AppWindow
                      size={15}
                      strokeWidth={1.8}
                      aria-hidden
                      className="shrink-0"
                      style={{ color: fallbackColor(appName || 'Aether') }}
                    />
                  )}
                  {activeWindowMode === 'icon_and_name' ? (
                    <span className="min-w-0 truncate text-[11px] font-medium leading-none">
                      {label}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Center: stacked apps | clock / job | stacked apps */}
      <div
        className="grid items-center gap-2"
        style={{
          gridTemplateColumns: `${dockSlotWidth}px auto ${dockSlotWidth}px`,
        }}
      >
        <div className="flex items-center justify-end">
          <BookStackDock
            apps={leftApps}
            side="left"
            stack={stackTaskbar}
            iconSize={iconSize}
            onLaunchApp={onLaunchApp}
          />
        </div>
        {centerReadout}
        <div className="flex items-center justify-start">
          <BookStackDock
            apps={rightApps}
            side="right"
            stack={stackTaskbar}
            iconSize={iconSize}
            onLaunchApp={onLaunchApp}
          />
        </div>
      </div>

      {/* Right: utilities */}
      <div className="flex min-w-0 items-center justify-end">
        {hasRight ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
            aria-label={`Open Aether command center${
              rightStatus ? `. ${rightStatus}` : ''
            }`}
            className="focus-inset flex min-w-0 items-center justify-end gap-2 rounded-md px-1 py-0.5 outline-none"
          >
            {timerVisible ? (
              <span className="pointer-events-none flex min-w-0 items-center">
                <span
                  className={`flex items-center gap-1 whitespace-nowrap font-mono text-[10px] font-semibold leading-none tabular-nums ${timerTone}`}
                >
                  <Hourglass
                    size={10}
                    strokeWidth={2.2}
                    aria-hidden
                    className={
                      clockTools.timer.finished || clockTools.timer.running
                        ? 'text-[var(--aether-accent-text)]'
                        : undefined
                    }
                  />
                  {timerText}
                  {clockTools.timer.finished ? (
                    <span
                      aria-hidden
                      className="ml-0.5 h-1 w-1 animate-pulse rounded-full bg-[var(--aether-accent)] motion-reduce:animate-none"
                    />
                  ) : null}
                </span>
              </span>
            ) : null}
            {stopwatchVisible ? (
              <span
                className={`pointer-events-none flex items-center gap-1 whitespace-nowrap font-mono text-[10px] font-semibold leading-none tabular-nums ${stopwatchTone}`}
              >
                <Timer
                  size={10}
                  strokeWidth={2.2}
                  aria-hidden
                  className={
                    clockTools.stopwatch.running
                      ? 'text-[var(--aether-accent-text)]'
                      : undefined
                  }
                />
                {stopwatchText}
              </span>
            ) : null}
            {stats.map((stat) => (
              <span
                key={stat.label}
                className="pointer-events-none flex items-center gap-1 whitespace-nowrap font-mono text-[10px] font-semibold leading-none tabular-nums text-[var(--aether-text-2)]"
              >
                <span className="text-[var(--aether-text-3)]">{stat.label}</span>
                {stat.value}
              </span>
            ))}
            {mediaActive ? (
              <span className="pointer-events-none flex items-center">
                <MediaBars active spotify={spotify} compact />
              </span>
            ) : null}
          </button>
        ) : null}
      </div>
    </div>
  );
};
