import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  AIProviderConfig,
  AppearanceConfig,
  AttachmentItem,
  AudioOutputDevice,
  BluetoothDeviceInfo,
  ChatTurn,
  ClockConfig,
  DashboardTabId,
  DisplayInfo,
  DownloadJob,
  HotkeysConfig,
  MediaControlAction,
  MediaJob,
  MediaSnapshot,
  ModelStatus,
  PowerAction,
  PowerActionResult,
  ScheduledTask,
  SessionItem,
  SpeechState,
  SpeedTestResult,
  SystemStats,
  TaskInput,
  TaskbarPinnedApp,
  ToolCallEvent,
  ToolApprovalRequest,
  WallpaperState,
  WeatherSnapshot,
  WifiProfile,
} from '../../types/ipc';
import type { NotesApi } from '../../types/notes';
import { pickNativePath } from '../../lib/system';
import { IslandBody } from './IslandBody';
import { NotchShell } from './NotchShell';
import { BoxGulpAnimation, type DropAnimPhase } from './BoxGulpAnimation';
import { visibleTabIds } from './appearance';
import { inferenceReadiness } from './inferenceReadiness';
import { TimeFormatContext } from '../../hooks/useTimeFormat';
import {
  useAutoHidePill,
  type AutoHidePillMetrics,
  type MouseSubscriber,
} from '../../hooks/useAutoHidePill';
import { useOverlayBounds } from '../../hooks/useOverlayBounds';
import type { ScaleUnit } from './scaleUnits';
import type { DesktopWidgetsApi } from '../../hooks/useDesktopWidgets';
import { TAB_WIDTH } from './tabSizes';
import type { ClockTools } from './useClockTools';

/** Floating drop stage; the overlay window pads it so ripples never clip. */
const DROP_PILL_WIDTH = 320;
const DROP_PILL_HEIGHT = 76;
/** Beat start times in ms at 1.0x; each beat is stretched by 1 / speed. */
const DROP_BEATS = { swallow: 500, digest: 950, done: 1600, idle: 2700 } as const;
const DROP_SPEED_MIN = 0.4;
const DROP_SPEED_MAX = 2;

interface DesktopIslandProps {
  systemStats: SystemStats | null;
  mediaJob: MediaJob | null;
  downloadJob?: DownloadJob | null;
  speedTest: SpeedTestResult | null;
  onRunSpeedTest: (durationSeconds: number) => void;
  wallpaperState: WallpaperState | null;
  powerResult: PowerActionResult | null;
  onRefreshWallpaper: () => void;
  onApplyWallpaper: (path: string) => void;
  onSetWallpaperFolder: (folder: string) => void;
  onClearWallpaperRecent: () => void;
  onStopWallper?: () => void;
  onOpenWallperUi?: (selectId?: string) => void;
  onPowerAction: (action: PowerAction, confirm?: boolean) => void;
  chatHistory: ChatTurn[];
  chatPending: string | null;
  chatDraft: string;
  speechState: SpeechState;
  onSpeakText: (text: string, requestId: string) => void;
  onStopSpeaking: () => void;
  activeToolCalls: ToolCallEvent[];
  toolApproval: ToolApprovalRequest | null;
  onResolveToolApproval: (approval: ToolApprovalRequest, approved: boolean) => void;
  attachments: AttachmentItem[];
  sessions: SessionItem[];
  activeSessionId: string;
  activeSessionTitle: string;
  askRequest: { id: number; filePath: string } | null;
  /** Increments when App wants the "What's New" note brought up. */
  notesTabRequest: number;
  /** Clock and stopwatch state, owned by App so the input bar shares it. */
  clockTools: ClockTools;
  tasks: ScheduledTask[];
  weather: WeatherSnapshot | null;
  clockConfig: ClockConfig;
  wifiProfiles: WifiProfile[];
  bluetoothDevices: BluetoothDeviceInfo[];
  audioDevices: AudioOutputDevice[];
  displayInfo: DisplayInfo | null;
  notes: NotesApi;
  model: { status: ModelStatus | null; onLoad: () => void; onRelease: () => void };
  aiConfig?: AIProviderConfig | null;
  thinkingMode: boolean;
  vectorReady: boolean;
  isExpanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onRefreshSessions: () => void;
  onToggleThinking: (enabled: boolean) => void;
  onCycleBackend: () => void;
  onOpenSettings: () => void;
  onConfigureInference: (mode: AIProviderConfig['mode']) => void;
  onKillApp: () => void;
  onSendMessage: (msg: string) => void;
  onAskFile: (filePath: string) => void;
  onDetachFile: (filePath: string) => void;
  onRefreshTasks: () => void;
  onCreateTask: (task: TaskInput) => void;
  onUpdateTask: (task: TaskInput & { task_id: string }) => void;
  onDeleteTask: (taskId: string) => void;
  onCompleteTask: (taskId: string) => void;
  onPauseTask: (taskId: string) => void;
  onResumeTask: (taskId: string) => void;
  onSaveWeather: (patch: Partial<ClockConfig>) => void;
  onRefreshWeather: () => void;
  onSetVolume: (level: number) => void;
  onSetMuted: (muted: boolean) => void;
  onSetBrightness: (level: number) => void;
  onToggleWifi: (enabled?: boolean) => void;
  onToggleBluetooth: (enabled?: boolean) => void;
  onToggleAirplaneMode: (enabled?: boolean) => void;
  onToggleHotspot: (enabled?: boolean) => void;
  onToggleDarkMode: (enabled?: boolean) => void;
  onRefreshWifiProfiles: () => void;
  onConnectWifi: (profile: string) => void;
  onDisconnectWifi: () => void;
  onRefreshBluetoothDevices: () => void;
  onRefreshAudioDevices: () => void;
  onSelectAudioDevice: (deviceId: string) => void;
  onOpenSettingsPage: (page: string) => void;
  onOpenScale: (unit: ScaleUnit) => void;
  pickedColor: string;
  colorPickerConnected: boolean;
  onOpenColorPicker: () => void;
  onSetColor: (hex: string) => void;
  hidden?: boolean;
  /** A file is being dragged over the overlay. */
  isDraggingFile?: boolean;
  /** Timestamp of the latest native file drop, for the gulp reaction. */
  lastDropAt?: number;
  /** Where a dropped file lands, so the success copy matches. */
  dropTarget?: 'shelf' | 'chat';
  autoHideSuspended?: boolean;
  /** A panel that needs the whole monitor is open. */
  overlayFullScreen?: boolean;
  /** A notification is docked under the pill. */
  notificationActive?: boolean;
  /** Measured height of the notification column, in CSS pixels. */
  notificationHeight?: number;
  connected: boolean;
  subscribeMouse: MouseSubscriber;
  brandName: string;
  appearance: AppearanceConfig;
  hotkeys?: HotkeysConfig;
  peekEnabled?: boolean;
  media: MediaSnapshot | null;
  taskbarApps: TaskbarPinnedApp[];
  onLaunchTaskbarApp: (app: TaskbarPinnedApp) => void;
  onManageTaskbarApps: () => void;
  onMediaControl: (action: MediaControlAction) => void;
  widgets: DesktopWidgetsApi;
}

export const DesktopIsland: React.FC<DesktopIslandProps> = ({
  systemStats,
  mediaJob,
  downloadJob,
  speedTest,
  onRunSpeedTest,
  wallpaperState,
  powerResult,
  onRefreshWallpaper,
  onApplyWallpaper,
  onSetWallpaperFolder,
  onClearWallpaperRecent,
  onStopWallper,
  onOpenWallperUi,
  onPowerAction,
  chatHistory,
  chatPending,
  chatDraft,
  speechState,
  onSpeakText,
  onStopSpeaking,
  activeToolCalls,
  toolApproval,
  onResolveToolApproval,
  attachments,
  sessions,
  activeSessionId,
  activeSessionTitle,
  askRequest,
  notesTabRequest,
  clockTools,
  tasks,
  weather,
  clockConfig,
  wifiProfiles,
  bluetoothDevices,
  audioDevices,
  displayInfo,
  notes,
  model,
  aiConfig,
  thinkingMode,
  vectorReady,
  isExpanded,
  onExpandedChange,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onTogglePin,
  onRefreshSessions,
  onToggleThinking,
  onCycleBackend,
  onOpenSettings,
  onConfigureInference,
  onKillApp,
  onSendMessage,
  onAskFile,
  onDetachFile,
  onRefreshTasks,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onCompleteTask,
  onPauseTask,
  onResumeTask,
  onSaveWeather,
  onRefreshWeather,
  onSetVolume,
  onSetMuted,
  onSetBrightness,
  onToggleWifi,
  onToggleBluetooth,
  onToggleAirplaneMode,
  onToggleHotspot,
  onToggleDarkMode,
  onRefreshWifiProfiles,
  onConnectWifi,
  onDisconnectWifi,
  onRefreshBluetoothDevices,
  onRefreshAudioDevices,
  onSelectAudioDevice,
  onOpenSettingsPage,
  onOpenScale,
  pickedColor,
  colorPickerConnected,
  onOpenColorPicker,
  onSetColor,
  hidden = false,
  isDraggingFile = false,
  lastDropAt = 0,
  dropTarget = 'shelf',
  autoHideSuspended = false,
  overlayFullScreen = false,
  notificationActive = false,
  notificationHeight = 0,
  connected,
  subscribeMouse,
  brandName,
  appearance,
  hotkeys,
  peekEnabled = true,
  media,
  taskbarApps,
  onLaunchTaskbarApp,
  onManageTaskbarApps,
  onMediaControl,
  widgets,
}) => {
  const [activeTab, setActiveTab] = useState<DashboardTabId>('controls');
  const isFloating = appearance.bar_placement === 'floating';
  const tabs = visibleTabIds(appearance);
  const effectiveTab = tabs.includes(activeTab) ? activeTab : tabs[0] ?? 'controls';

  // Land a new user on Quick Chat so the setup card is the first thing they
  // see; a configured user stays on Controls. A manual tab choice always wins.
  const readiness = inferenceReadiness(aiConfig, model.status);
  const userPickedTabRef = useRef(false);
  useEffect(() => {
    if (!aiConfig || userPickedTabRef.current) return;
    setActiveTab(readiness.ready ? 'controls' : 'chat');
  }, [aiConfig, readiness.ready]);

  // Opening the chat tab lands on the pinned session, the one the inactivity
  // timeout cannot replace. Only on the way in: browsing another session from
  // the menu afterwards must not bounce back.
  const pinnedSessionId = sessions.find((session) => session.pinned)?.id ?? '';
  const lastTabRef = useRef(effectiveTab);
  useEffect(() => {
    const opened = lastTabRef.current !== 'chat' && effectiveTab === 'chat';
    lastTabRef.current = effectiveTab;
    if (!opened || !pinnedSessionId || pinnedSessionId === activeSessionId) return;
    onSelectSession(pinnedSessionId);
  }, [effectiveTab, pinnedSessionId, activeSessionId, onSelectSession]);
  const [contentHeight, setContentHeight] = useState(0);
  const [tabsWidth, setTabsWidth] = useState(0);
  const [focusWithin, setFocusWithin] = useState(false);
  const [shellMetrics, setShellMetrics] = useState<AutoHidePillMetrics>({
    compactWidth: 140,
    activeWidth: 140,
    activeHeight: 36,
  });
  const handleMeasured = useCallback((height: number) => {
    setContentHeight((previous) => (Math.abs(previous - height) > 0.5 ? height : previous));
  }, []);
  const handleTabsWidth = useCallback((width: number) => {
    setTabsWidth((previous) => (Math.abs(previous - width) > 0.5 ? width : previous));
  }, []);
  const handleShellMetrics = useCallback((next: AutoHidePillMetrics) => {
    setShellMetrics((previous) =>
      previous.compactWidth === next.compactWidth &&
      previous.activeWidth === next.activeWidth &&
      previous.activeHeight === next.activeHeight
        ? previous
        : next
    );
  }, []);
  const handleFocusWithinChange = useCallback((focused: boolean) => {
    setFocusWithin(focused);
  }, []);
  const reduceMotion = useReducedMotion();
  // Six-beat drop storyboard: hover is live while dragging; a drop plays the
  // gulp beats once and returns to idle. Timers exist only during the sequence.
  const [seqPhase, setSeqPhase] = useState<DropAnimPhase>('idle');
  const dropSpeed = Math.min(
    DROP_SPEED_MAX,
    Math.max(DROP_SPEED_MIN, appearance.drop_anim_speed ?? 1)
  );
  useEffect(() => {
    if (!lastDropAt) return;
    setSeqPhase('gulp');
    const timers = [
      window.setTimeout(() => setSeqPhase('swallow'), DROP_BEATS.swallow / dropSpeed),
      window.setTimeout(() => setSeqPhase('digest'), DROP_BEATS.digest / dropSpeed),
      window.setTimeout(() => setSeqPhase('done'), DROP_BEATS.done / dropSpeed),
      window.setTimeout(() => setSeqPhase('idle'), DROP_BEATS.idle / dropSpeed),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [lastDropAt, dropSpeed]);
  const fileDropPhase: DropAnimPhase =
    seqPhase !== 'idle' ? seqPhase : isDraggingFile ? 'hover' : 'idle';
  // Keep the pill out while a keyboard user is somewhere inside it, and hold it
  // on screen through the drop reaction so the storyboard is never cut short.
  const suspendAutoHide =
    hidden || autoHideSuspended || isExpanded || focusWithin || fileDropPhase !== 'idle';
  const cursorStreamActive = connected || isTauri();
  const { tucked } = useAutoHidePill({
    // A visible notification is more important than a tucked pill: reveal the
    // pill and hold it out until the notification clears.
    enabled: appearance.auto_hide_pill && cursorStreamActive && !notificationActive,
    suspended: suspendAutoHide,
    subscribeMouse,
    metrics: shellMetrics,
  });
  // Keep Windows desktop space reserved for the fixed full bar. Debounced so
  // dragging the height slider never spams SHAppBarMessage / WM_SETTINGCHANGE.
  const appBarFlagsRef = useRef({
    barStyle: appearance.bar_style,
    autoHide: appearance.auto_hide_pill,
    floating: isFloating,
  });
  useEffect(() => {
    if (!isTauri()) return;
    let timer: number | null = null;
    const syncAppBar = () => {
      if (appearance.bar_style === 'full_bar' && !appearance.auto_hide_pill) {
        const reserveCss =
          (appearance.full_bar_height ?? 38) + (isFloating ? 6 : 0);
        const reservePx = Math.max(
          0,
          Math.floor(reserveCss * (window.devicePixelRatio || 1)) - 1
        );
        void invoke('set_appbar_reserved', { height: reservePx }).catch(
          () => undefined
        );
      } else {
        void invoke('set_appbar_reserved', { height: 0 }).catch(() => undefined);
      }
    };
    const scheduleAppBar = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        syncAppBar();
      }, 60);
    };
    const previousFlags = appBarFlagsRef.current;
    const discreteChanged =
      previousFlags.barStyle !== appearance.bar_style ||
      previousFlags.autoHide !== appearance.auto_hide_pill ||
      previousFlags.floating !== isFloating;
    appBarFlagsRef.current = {
      barStyle: appearance.bar_style,
      autoHide: appearance.auto_hide_pill,
      floating: isFloating,
    };
    if (discreteChanged) syncAppBar();
    else scheduleAppBar();
    let resolutionQuery: MediaQueryList | null = null;
    function onDprChange() {
      bindDpr();
      scheduleAppBar();
    }
    function bindDpr() {
      resolutionQuery?.removeEventListener('change', onDprChange);
      resolutionQuery = window.matchMedia(
        `(resolution: ${window.devicePixelRatio || 1}dppx)`
      );
      resolutionQuery.addEventListener('change', onDprChange);
    }
    bindDpr();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      resolutionQuery?.removeEventListener('change', onDprChange);
    };
  }, [
    appearance.bar_style,
    appearance.auto_hide_pill,
    appearance.full_bar_height,
    isFloating,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke('set_webview_memory_level', { low: !isExpanded }).catch(
      () => undefined
    );
  }, [isExpanded]);

  useEffect(() => {
    if (!isTauri()) return;
    return () => {
      void invoke('set_appbar_reserved', { height: 0 }).catch(() => undefined);
    };
  }, []);

  // The collapsed pill swaps its idle readout for the drop storyboard overlay.
  const showPillDrop =
    !isExpanded &&
    !tucked &&
    fileDropPhase !== 'idle' &&
    shellMetrics.activeHeight <= 36 + (isFloating ? 6 : 0);
  const overlayMetrics = useMemo(
    () =>
      showPillDrop
        ? {
            ...shellMetrics,
            activeWidth: Math.max(shellMetrics.activeWidth, DROP_PILL_WIDTH),
            // Tall enough that the padded window clears the ripples too.
            activeHeight: Math.max(shellMetrics.activeHeight, DROP_PILL_HEIGHT),
          }
        : shellMetrics,
    [showPillDrop, shellMetrics]
  );
  // Keep the native window wrapped around the idle pill. The returned size is
  // the monitor in CSS pixels, not the window viewport: while idle the window
  // is only a strip, but the peek and expanded layouts must still be measured
  // against the whole screen.
  const overlayScreen = useOverlayBounds({
    fullScreen: overlayFullScreen,
    metrics: overlayMetrics,
    tucked,
    notificationActive,
    notificationHeight,
    instantShrinkKey: `${appearance.bar_style ?? 'notch'}:${
      appearance.bar_placement ?? 'attached'
    }`,
  });
  const showRevealSensor = tucked && appearance.auto_hide_pill && cursorStreamActive && !suspendAutoHide;
  const dropCopy =
    fileDropPhase === 'hover'
      ? 'Drop file here'
      : fileDropPhase === 'gulp'
        ? 'Gulp!'
        : fileDropPhase === 'swallow'
          ? 'Swallowed'
          : fileDropPhase === 'digest'
            ? 'Saving...'
            : fileDropPhase === 'done'
              ? dropTarget === 'chat'
                ? 'Attached!'
                : 'Added to Shelf!'
              : '';
  const dropCopyTone =
    fileDropPhase === 'done'
      ? 'font-semibold text-[var(--aether-text-1)]'
      : 'font-medium text-[var(--aether-text-2)]';

  useEffect(() => {
    if (!askRequest) return;
    onExpandedChange(true);
    setActiveTab('chat');
  }, [askRequest, onExpandedChange]);

  useEffect(() => {
    if (!notesTabRequest) return;
    // This counts as a deliberate choice: the readiness default must not pull
    // the island back to Controls while the note is being shown.
    userPickedTabRef.current = true;
    onExpandedChange(true);
    setActiveTab('notes');
  }, [notesTabRequest, onExpandedChange]);

  // Native Shelf drag-out collapses the overlay so the file on the cursor can
  // be dropped straight onto whichever app sits underneath.
  useEffect(() => {
    const collapse = () => onExpandedChange(false);
    window.addEventListener('aether:collapse-overlay', collapse);
    return () => window.removeEventListener('aether:collapse-overlay', collapse);
  }, [onExpandedChange]);

  const browseForAsk = async () => {
    const filePath = await pickNativePath('file', 'all');
    if (filePath) onAskFile(filePath);
  };

  const tabNotes: NotesApi = {
    ...notes,
    onAttach: (id) => {
      notes.onAttach(id);
      setActiveTab('chat');
    },
  };

  const selectTab = (tab: DashboardTabId) => {
    userPickedTabRef.current = true;
    setActiveTab(tab);
    if (tab === 'clock') {
      onRefreshTasks();
      onRefreshWeather();
    }
    if (tab === 'wallpaper') {
      onRefreshWallpaper();
    }
  };

  const askAether = (prompt: string) => {
    setActiveTab('chat');
    onSendMessage(prompt);
  };

  return (
    <TimeFormatContext.Provider value={appearance.time_format}>
      {showRevealSensor ? (
        <div
          data-aether-interactive
          data-aether-interactive-strict
          aria-hidden="true"
          className="aether-interactive fixed top-0 left-1/2 z-[51] h-[6px] -translate-x-1/2"
          style={{ width: shellMetrics.compactWidth }}
        />
      ) : null}
      <div
        className={`fixed top-0 left-1/2 z-50 -translate-x-1/2 ${
          hidden ? 'invisible' : ''
        }`}
      >
        {!tucked && fileDropPhase !== 'idle' && !showPillDrop ? (
          <BoxGulpAnimation
            size={22}
            phase={fileDropPhase}
            speed={dropSpeed}
            className="absolute top-[7px] right-full mr-1.5"
          />
        ) : null}
        <AnimatePresence>
          {showPillDrop ? (
            <motion.div
              key="drop-pill"
              aria-hidden="true"
              data-drop-pill-phase={fileDropPhase}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.22 } }}
              transition={{ duration: reduceMotion ? 0 : 0.16, ease: 'easeOut' }}
              className="notch-surface aether-grain aether-pop pointer-events-none absolute left-1/2 z-[51] flex -translate-x-1/2 items-center gap-3.5 overflow-hidden rounded-[24px] px-5 text-[var(--aether-text-1)]"
              style={
                {
                  top: isFloating ? 6 : 0,
                  width: DROP_PILL_WIDTH,
                  height: DROP_PILL_HEIGHT,
                  '--notch-alpha': appearance.pill_opacity,
                  '--aether-grain': appearance.pill_grain,
                  '--aether-pop': appearance.pill_pop,
                } as React.CSSProperties
              }
            >
              {/* A second copy of the pill gradient hides the idle readout behind it. */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, rgb(var(--aether-notch-top) / var(--notch-alpha, 0.92)), rgb(var(--aether-notch-bottom) / var(--notch-alpha, 0.92)))',
                }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-[4px] rounded-[20px] border border-dashed border-[var(--aether-accent)]/45"
              />
              <BoxGulpAnimation phase={fileDropPhase} size={46} speed={dropSpeed} />
              <motion.span
                key={fileDropPhase}
                initial={reduceMotion ? false : { opacity: 0, y: 2 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.14, ease: 'easeOut' }}
                className={`relative min-w-0 truncate whitespace-nowrap text-[13px] leading-none tracking-[-0.01em] ${dropCopyTone}`}
              >
                {dropCopy}
              </motion.span>
            </motion.div>
          ) : null}
        </AnimatePresence>
        <NotchShell
          isExpanded={isExpanded}
          onExpandedChange={onExpandedChange}
          brandName={brandName}
          appearance={appearance}
          peekEnabled={peekEnabled}
          apps={taskbarApps}
          media={media}
          systemStats={systemStats}
          mediaJob={mediaJob}
          downloadJob={downloadJob}
          clockTools={clockTools}
          onLaunchApp={onLaunchTaskbarApp}
          onManageApps={onManageTaskbarApps}
          onOpenSettings={onOpenSettings}
          onKill={onKillApp}
          tabWidth={TAB_WIDTH[effectiveTab] ?? 960}
          tabsWidth={tabsWidth}
          contentHeight={contentHeight}
          viewportWidth={overlayScreen.width}
          viewportHeight={overlayScreen.height}
          tucked={tucked}
          onMetricsChange={handleShellMetrics}
          onFocusWithinChange={handleFocusWithinChange}
        >
          <IslandBody
            tabs={tabs}
            activeTab={effectiveTab}
            tabLabels={appearance.dashboard_tab_labels}
            onSelectTab={selectTab}
            systemStats={systemStats}
            speedTest={speedTest}
            onRunSpeedTest={onRunSpeedTest}
            wallpaper={{
              state: wallpaperState,
              onRefresh: onRefreshWallpaper,
              onApply: onApplyWallpaper,
              onSetFolder: onSetWallpaperFolder,
              onClearRecent: onClearWallpaperRecent,
              onStopWallper,
              onOpenWallperUi,
            }}
            power={{
              result: powerResult,
              onAction: onPowerAction,
            }}
            controls={{
              stats: systemStats,
              wifiProfiles,
              bluetoothDevices,
              audioDevices,
              displayInfo,
              glowStyle: appearance.glow_style,
              glowColor: appearance.glow_color,
              onSetVolume,
              onSetMuted,
              onSetBrightness,
              onToggleWifi,
              onToggleBluetooth,
              onToggleAirplaneMode,
              onToggleHotspot,
              onToggleDarkMode,
              onRefreshWifiProfiles,
              onConnectWifi,
              onDisconnectWifi,
              onRefreshBluetoothDevices,
              onRefreshAudioDevices,
              onSelectAudioDevice,
              onOpenSettingsPage,
              onOpenScale,
              pickedColor,
              colorPickerConnected,
              onOpenColorPicker,
              onSetColor,
              media,
              onMediaControl,
              widgets,
            }}
            chat={{
              history: chatHistory,
              pending: chatPending,
              draft: chatDraft,
              speechState,
              onSpeakText,
              onStopSpeaking,
              activeToolCalls,
              toolApproval,
              onResolveToolApproval,
              attachments,
              focusToken: askRequest?.id ?? 0,
              hotkeys,
              model,
              notes,
              ai: aiConfig,
              thinkingMode,
              onToggleThinking,
              onCycleBackend,
              onConfigureInference,
              sessions,
              activeSessionId,
              activeSessionTitle,
              vectorReady,
              onSelectSession,
              onNewSession,
              onDeleteSession,
              onTogglePin,
              onRefreshSessions,
              onBrowseFiles: browseForAsk,
              onSend: onSendMessage,
              onDetach: onDetachFile,
            }}
            clock={{
              tasks,
              weather,
              clockConfig,
              clockTools,
              onRefreshTasks,
              onCreateTask,
              onUpdateTask,
              onDeleteTask,
              onCompleteTask,
              onPauseTask,
              onResumeTask,
              onSaveWeather,
              onRefreshWeather,
              onAskAether: askAether,
            }}
            notes={tabNotes}
            onAskFile={onAskFile}
            onMeasured={handleMeasured}
            onTabsWidth={handleTabsWidth}
          />
        </NotchShell>
      </div>
    </TimeFormatContext.Provider>
  );
};
