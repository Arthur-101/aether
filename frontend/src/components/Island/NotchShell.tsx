import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type {
  AppearanceConfig,
  DownloadJob,
  MediaJob,
  MediaSnapshot,
  SystemStats,
  TaskbarPinnedApp,
} from '../../types/ipc';
import type { AutoHidePillMetrics } from '../../hooks/useAutoHidePill';
import { appearanceCssVars } from './appearance';
import { useTimeFormat } from '../../hooks/useTimeFormat';
import { formatClockTime } from './timeFormat';
import { FullTopBar } from './FullTopBar';
import { NotchHeader } from './NotchHeader';
import { NotchIdle } from './NotchIdle';
import { NotchPeek } from './NotchPeek';
import { computePeekLayout } from './peekLayout';
import {
  compactPillWidth,
  pillClockVisible,
  pillStats,
  pillStatsWidth,
} from './pillTools';
import type { ClockTools } from './useClockTools';
import {
  CONTENT_PADDING,
  HEADER_HEIGHT,
  MAX_ISLAND_WIDTH,
  MIN_ISLAND_HEIGHT,
  MIN_ISLAND_WIDTH,
  SHELL_BORDER,
  TABS_HEIGHT,
} from './tabSizes';

const FLOATING_TOP_GAP = 6;
const FULL_BAR_FLOATING_MARGIN_X = 10;

interface NotchShellProps {
  isExpanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  brandName: string;
  appearance: AppearanceConfig;
  peekEnabled: boolean;
  apps: TaskbarPinnedApp[];
  media: MediaSnapshot | null;
  /** Latest polled system stats, for the pill indicators the user enabled. */
  systemStats: SystemStats | null;
  /** Running or queued media job, shown in place of the pill contents. */
  mediaJob: MediaJob | null;
  /** Active link download, shown in place of the pill contents. */
  downloadJob?: DownloadJob | null;
  clockTools: ClockTools;
  onLaunchApp: (app: TaskbarPinnedApp) => void;
  onManageApps: () => void;
  onOpenSettings: () => void;
  onKill: () => void;
  /** Width the active tab wants, in pixels. */
  tabWidth: number;
  /** Width the tab strip needs, so the shell never clips a tab label. */
  tabsWidth: number;
  /** Height of the rendered tab body, in pixels. */
  contentHeight: number;
  /** Primary monitor width in CSS pixels, independent of the window size. */
  viewportWidth: number;
  /** Primary monitor height in CSS pixels, independent of the window size. */
  viewportHeight: number;
  tucked: boolean;
  onMetricsChange: (metrics: AutoHidePillMetrics) => void;
  /** Tracks keyboard focus inside the shell so auto-hide can pause. */
  onFocusWithinChange?: (focused: boolean) => void;
  children: React.ReactNode;
}

export const NotchShell: React.FC<NotchShellProps> = ({
  isExpanded,
  onExpandedChange,
  brandName,
  appearance,
  peekEnabled,
  apps,
  media,
  systemStats,
  mediaJob,
  downloadJob,
  clockTools,
  onLaunchApp,
  onManageApps,
  onOpenSettings,
  onKill,
  tabWidth,
  tabsWidth,
  contentHeight,
  viewportWidth,
  viewportHeight,
  tucked,
  onMetricsChange,
  onFocusWithinChange,
  children,
}) => {
  const [now, setNow] = useState(() => new Date());
  const [peek, setPeek] = useState(false);
  const [peekFocusToken, setPeekFocusToken] = useState(0);
  const [focusWithin, setFocusWithin] = useState(false);
  const focusWithinRef = useRef(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const pendingPeekFocus = useRef(false);
  const peekFocusGraceUntil = useRef(0);
  const reduceMotion = useReducedMotion();
  const timeFormat = useTimeFormat();
  const enterTimer = useRef<number | null>(null);
  const leaveTimer = useRef<number | null>(null);
  const mediaActive = Boolean(media?.is_playing);
  const spotify = Boolean(media?.is_spotify);
  const isFullBar = appearance.bar_style === 'full_bar';
  const isFloating = appearance.bar_placement === 'floating';
  // Switching bar style or placement snaps instead of springing: animating a
  // 140px <-> 1920px resize drives a 60fps DWM resize storm.
  const modeRef = useRef({
    barStyle: appearance.bar_style,
    barPlacement: appearance.bar_placement,
  });
  const snapRef = useRef(false);
  if (
    modeRef.current.barStyle !== appearance.bar_style ||
    modeRef.current.barPlacement !== appearance.bar_placement
  ) {
    modeRef.current = {
      barStyle: appearance.bar_style,
      barPlacement: appearance.bar_placement,
    };
    snapRef.current = true;
  }
  useEffect(() => {
    if (!snapRef.current) return;
    const raf = requestAnimationFrame(() => {
      snapRef.current = false;
    });
    return () => cancelAnimationFrame(raf);
  }, [appearance.bar_style, appearance.bar_placement]);
  // Full bar is a single unified strip: no hover peek in that mode.
  const effectivePeekEnabled = peekEnabled && !isFullBar;
  // Expanding must win immediately, even before the auto-hide controller's
  // suspension effect runs, so the island can never animate above the screen.
  const isTucked = tucked && !isExpanded;
  const showPeek = effectivePeekEnabled && peek && !isTucked;
  const clearTimers = useCallback(() => {
    if (enterTimer.current !== null) {
      window.clearTimeout(enterTimer.current);
      enterTimer.current = null;
    }
    if (leaveTimer.current !== null) {
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }, []);

  useEffect(() => {
    // The pill only shows minutes. Re-rendering the full-screen shell every
    // second made the transparent window repaint continuously, so keep the
    // ticking cheap and skip the render unless the displayed minute changed.
    const timer = window.setInterval(() => {
      setNow((prev) => {
        const next = new Date();
        return next.getHours() === prev.getHours() &&
          next.getMinutes() === prev.getMinutes()
          ? prev
          : next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isExpanded) return;
    pendingPeekFocus.current = false;
    setPeek(false);
    clearTimers();
  }, [clearTimers, isExpanded]);

  useEffect(() => {
    if (effectivePeekEnabled) return;
    pendingPeekFocus.current = false;
    clearTimers();
    setPeek(false);
  }, [clearTimers, effectivePeekEnabled]);

  useEffect(() => {
    return clearTimers;
  }, [clearTimers]);

  useEffect(() => {
    if (!isTucked) return;
    clearTimers();
    setPeek(false);
  }, [clearTimers, isTucked]);

  const handlePointerEnter = () => {
    if (isTucked || isExpanded || !effectivePeekEnabled) return;
    if (focusWithinRef.current) {
      // Escape returns focus to the pill trigger. Re-entering the pill with the
      // pointer is mouse intent, so release that focus instead of locking the
      // peek out until the user clicks somewhere else.
      const active = document.activeElement as HTMLElement | null;
      if (!active?.hasAttribute('data-aether-island-trigger')) return;
      active.blur();
      updateFocusWithin(false);
    }
    clearTimers();
    enterTimer.current = window.setTimeout(() => {
      enterTimer.current = null;
      if (focusWithinRef.current) return;
      setPeek(true);
    }, 180);
  };

  const handlePointerLeave = () => {
    if (isTucked || isExpanded || focusWithinRef.current) return;
    clearTimers();
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = null;
      if (focusWithinRef.current) return;
      setPeek(false);
    }, 280);
  };

  const open = useCallback(() => onExpandedChange(true), [onExpandedChange]);
  const close = useCallback(() => {
    setPeek(false);
    onExpandedChange(false);
  }, [onExpandedChange]);

  const updateFocusWithin = useCallback((value: boolean) => {
    focusWithinRef.current = value;
    setFocusWithin(value);
  }, []);

  // Closing the island unmounts the header control that was focused. The
  // browser does not emit a blur for a removed node, so without this check the
  // focus lock would stay stuck and the idle pill would ignore hover.
  useEffect(() => {
    if (isExpanded || !focusWithinRef.current) return;
    if (!shellRef.current?.contains(document.activeElement)) {
      updateFocusWithin(false);
    }
  }, [isExpanded, updateFocusWithin]);

  // The idle pill and the peek deck use different buttons. Give the swap time
  // to settle, then return focus unless the user has clicked away.
  const focusIslandTrigger = useCallback(() => {
    let attempts = 0;
    const focusOnce = () => {
      attempts += 1;
      const active = document.activeElement as HTMLElement | null;
      const canRefocus =
        !active ||
        active === document.body ||
        active === document.documentElement ||
        !active.isConnected;
      if (canRefocus) {
        document.querySelector<HTMLElement>('[data-aether-island-trigger]')?.focus();
      }
      if (attempts < 3) window.setTimeout(focusOnce, 110);
    };
    window.setTimeout(focusOnce, 90);
  }, []);

  useEffect(() => {
    onFocusWithinChange?.(focusWithin);
  }, [focusWithin, onFocusWithinChange]);

  useEffect(() => {
    return () => onFocusWithinChange?.(false);
  }, [onFocusWithinChange]);

  const openPeekFromKeyboard = useCallback(() => {
    clearTimers();
    pendingPeekFocus.current = true;
    peekFocusGraceUntil.current = window.performance.now() + 300;
    updateFocusWithin(true);
    setPeek(true);
    setPeekFocusToken((token) => token + 1);
  }, [clearTimers, updateFocusWithin]);

  useEffect(() => {
    if (!showPeek || !pendingPeekFocus.current) return;
    pendingPeekFocus.current = false;
    const first = shellRef.current?.querySelector<HTMLElement>('[data-aether-peek-app]');
    if (!first) {
      setPeek(false);
      updateFocusWithin(false);
      return;
    }
    first.focus();
    updateFocusWithin(true);
  }, [peekFocusToken, showPeek, updateFocusWithin]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A picker, menu, or dialog above the island owns Escape first.
      if (document.querySelector('[data-aether-escape-layer]')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-aether-escape-guard]')) return;

      if (isExpanded) {
        // Closing the island unmounts Quick Chat, so protect an in-progress draft.
        if (target instanceof HTMLTextAreaElement && target.value.trim()) return;
        event.preventDefault();
        close();
        focusIslandTrigger();
        return;
      }

      if (!showPeek) return;
      event.preventDefault();
      pendingPeekFocus.current = false;
      peekFocusGraceUntil.current = 0;
      setPeek(false);
      focusIslandTrigger();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [close, focusIslandTrigger, isExpanded, showPeek]);

  const stats = pillStats(appearance, systemStats);
  const showClock = pillClockVisible(appearance);
  const fullBarHeight = appearance.full_bar_height ?? 38;
  const fullBarWidth = isFloating
    ? Math.max(480, viewportWidth - FULL_BAR_FLOATING_MARGIN_X * 2)
    : viewportWidth;
  const compactWidth = isFullBar
    ? fullBarWidth
    : compactPillWidth(
        clockTools,
        mediaActive && appearance.pill_show_media,
        showClock,
        2 + formatClockTime(now, timeFormat).length * 7.4,
        pillStatsWidth(stats),
        Boolean(mediaJob) || Boolean(downloadJob)
      );
  // The peek grows with the number of apps rather than scrolling.
  const peekLayout = useMemo(
    () => computePeekLayout(apps.length, viewportWidth),
    [apps.length, viewportWidth]
  );
  // The expanded island sizes itself to the active tab: the width the tab
  // asks for, and the height its content actually needed. It is never
  // narrower than the tab strip, or the tab labels would start wrapping.
  const expandedWidth = Math.max(
    MIN_ISLAND_WIDTH,
    Math.min(
      Math.max(tabWidth, tabsWidth),
      MAX_ISLAND_WIDTH,
      viewportWidth - 32
    )
  );
  const expandedHeight = Math.max(
    MIN_ISLAND_HEIGHT,
    Math.min(
      HEADER_HEIGHT +
        TABS_HEIGHT +
        SHELL_BORDER +
        contentHeight +
        CONTENT_PADDING,
      viewportHeight - 16
    )
  );
  const fullBarIdle = !isExpanded && isFullBar;
  const width = isExpanded
    ? expandedWidth
    : fullBarIdle
      ? fullBarWidth
      : showPeek
        ? peekLayout.width
        : compactWidth;
  const height = isExpanded
    ? expandedHeight
    : fullBarIdle
      ? fullBarHeight
      : showPeek
        ? 48
        : 36;
  const shellY = isTucked
    ? -(height + FLOATING_TOP_GAP + 4)
    : isFloating
      ? FLOATING_TOP_GAP
      : 0;
  const shellRadius = isExpanded
    ? isFloating
      ? '20px'
      : '0px 0px 20px 20px'
    : isFullBar
      ? isFloating
        ? '14px'
        : '0px'
      : isFloating
        ? '18px'
        : '0px 0px 20px 20px';

  useEffect(() => {
    onMetricsChange({
      compactWidth,
      activeWidth: width,
      activeHeight: height + (isFloating ? FLOATING_TOP_GAP : 0),
    });
  }, [compactWidth, height, isFloating, onMetricsChange, width]);

  return (
    <motion.div
      ref={shellRef}
      data-aether-interactive
      data-notch-shell
      initial={false}
      animate={{
        width,
        height,
        y: shellY,
        borderRadius: shellRadius,
      }}
      transition={
        reduceMotion || snapRef.current
          ? { duration: 0 }
          : {
              width: { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 },
              height: { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 },
              borderRadius: { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 },
              y: { duration: 0.18, ease: 'easeOut' },
            }
      }
      onClick={() => {
        if (!isExpanded) open();
      }}
      onKeyDownCapture={(event) => {
        const target = event.target as HTMLElement | null;

        if (
          !isExpanded &&
          effectivePeekEnabled &&
          event.key === 'ArrowUp' &&
          target?.closest('[data-aether-island-trigger]')
        ) {
          event.preventDefault();
          event.stopPropagation();
          openPeekFromKeyboard();
          return;
        }

        if (
          !isExpanded &&
          showPeek &&
          (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
        ) {
          const items = Array.from(
            shellRef.current?.querySelectorAll<HTMLElement>('[data-aether-peek-app]') ?? []
          );
          if (items.length > 0) {
            const index = items.indexOf(document.activeElement as HTMLElement);
            const delta = event.key === 'ArrowRight' ? 1 : -1;
            const next =
              index === -1
                ? delta === 1
                  ? 0
                  : items.length - 1
                : (index + delta + items.length) % items.length;
            event.preventDefault();
            event.stopPropagation();
            items[next].focus();
            return;
          }
        }

        // Global shortcuts end in Space/Enter. A focused button inside the
        // shell must not treat the shortcut's main key as a click.
        if (event.key !== ' ' && event.key !== 'Enter') return;
        if (!(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey)) return;
        if (target?.closest('button, [role="button"], a[href]')) {
          event.preventDefault();
        }
      }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onFocusCapture={() => {
        updateFocusWithin(true);
      }}
      onBlurCapture={(event) => {
        // ArrowUp swaps the pill's clock button for the deck. Ignore the blur
        // from that swap while the deck focus is being placed.
        if (window.performance.now() < peekFocusGraceUntil.current) return;
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          pendingPeekFocus.current = false;
          setPeek(false);
          updateFocusWithin(false);
        }
      }}
      className="notch-surface aether-grain aether-pop relative z-50 flex flex-col overflow-hidden text-[var(--aether-text-1)]"
      style={{
        ...appearanceCssVars(appearance),
        '--notch-alpha': isExpanded
          ? appearance.island_opacity
          : appearance.pill_opacity,
        // The pill and the island carry their own grain and pop depth, so the
        // surface keeps its own identity as it grows.
        '--aether-grain': isExpanded ? appearance.island_grain : appearance.pill_grain,
        '--aether-pop': isExpanded ? appearance.island_pop : appearance.pill_pop,
      } as React.CSSProperties}
    >
      {isExpanded ? (
        <motion.div
          key="expanded"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, delay: 0.06 }}
          className="flex h-full min-h-0 flex-col"
        >
          <NotchHeader
            now={now}
            brandName={brandName}
            onOpenSettings={onOpenSettings}
            onKill={onKill}
            onClose={close}
          />
          {children}
        </motion.div>
      ) : (
        <motion.div
          key={isFullBar ? 'full-bar' : showPeek ? 'peek' : 'idle'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.14 }}
          className="h-full w-full"
        >
          {isFullBar ? (
            <FullTopBar
              appearance={appearance}
              apps={apps}
              now={now}
              mediaActive={mediaActive && appearance.pill_show_media}
              spotify={spotify}
              stats={stats}
              showClock={showClock}
              clockTools={clockTools}
              job={mediaJob}
              downloadJob={downloadJob}
              onOpen={open}
              onLaunchApp={onLaunchApp}
            />
          ) : showPeek ? (
            <NotchPeek
              now={now}
              layout={peekLayout}
              apps={apps}
              mediaActive={mediaActive && appearance.pill_show_media}
              spotify={spotify}
              onOpen={open}
              onLaunch={onLaunchApp}
              onManageApps={onManageApps}
            />
          ) : (
            <NotchIdle
              now={now}
              mediaActive={mediaActive && appearance.pill_show_media}
              spotify={spotify}
              stats={stats}
              showClock={showClock}
              clockTools={clockTools}
              job={mediaJob}
              downloadJob={downloadJob}
              onOpen={open}
            />
          )}
        </motion.div>
      )}
    </motion.div>
  );
};
