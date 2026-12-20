/**
 * Aether WebSocket Hook
 * Maintains a resilient connection to ws://127.0.0.1:8765/ws with auto-reconnect.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import type {
  AppConfig,
  AttachmentItem,
  AudioOutputDevice,
  BluetoothDeviceInfo,
  CapturableWindow,
  ChatTurn,
  ClockAlert,
  ComponentInfo,
  ComponentProgress,
  ComponentResult,
  ComponentDirResult,
  DisplayInfo,
  DownloadJob,
  IncomingEnvelope,
  LocalVoiceState,
  MediaJob,
  MediaSnapshot,
  ModelStatus,
  OutgoingEvent,
  PowerActionResult,
  RadialWheelCursor,
  RadialWheelDropPayload,
  RadialWheelPayload,
  RegionCapture,
  ScreenSample,
  SessionItem,
  ScheduledTask,
  SpeechState,
  SpeedTestResult,
  SpotifyAuthState,
  SystemStats,
  TaskbarAppsState,
  ToolCallEvent,
  ToolApprovalRequest,
  ToolGroupsState,
  VoiceState,
  WallpaperState,
  WeatherSnapshot,
  WifiProfile,
} from '../types/ipc';
import type { Note, NoteMeta } from '../types/notes';
import { WIDGET_AUDIO_EVENT } from '../widgets/types';
import { useBackendActions } from './useBackendActions';
import { useSocketConnection } from './useSocketConnection';

type MouseSubscriber = (x: number, y: number) => void;
const EMPTY_STATS: SystemStats = { cpu_percent: 0, ram_percent: 0, disk_percent: 0 };

function mergeStats(prev: SystemStats | null, patch: Partial<SystemStats>): SystemStats {
  const base = prev ?? EMPTY_STATS;
  const merged: SystemStats = { ...base, ...patch };
  if (patch.gpu_percent == null && base.gpu_percent != null) merged.gpu_percent = base.gpu_percent;
  if (patch.gpu_name == null && base.gpu_name != null) merged.gpu_name = base.gpu_name;
  if (patch.gpu_vram_gb == null && base.gpu_vram_gb != null) merged.gpu_vram_gb = base.gpu_vram_gb;
  if (patch.gpu_vram_used_gb == null && base.gpu_vram_used_gb != null) {
    merged.gpu_vram_used_gb = base.gpu_vram_used_gb;
  }
  if (patch.gpu_vram_total_gb == null && base.gpu_vram_total_gb != null) {
    merged.gpu_vram_total_gb = base.gpu_vram_total_gb;
  }
  if (patch.gpu_temp_c == null && base.gpu_temp_c != null) merged.gpu_temp_c = base.gpu_temp_c;
  return merged;
}

// The backend bounds a turn at 300 s, so this only fires when the reply itself
// is lost on the wire (backend restart mid-turn, socket drop).
const CHAT_REPLY_TIMEOUT_MS = 330_000;

/** Keeps live job snapshots, bounded so a long session cannot grow forever. */
function mergeMediaJob(
  previous: Record<string, MediaJob>,
  update: MediaJob
): Record<string, MediaJob> {
  const next = { ...previous, [update.id]: { ...previous[update.id], ...update } };
  const ids = Object.keys(next);
  if (ids.length > 12) {
    const finished = ids.filter((id) =>
      ['done', 'error', 'cancelled'].includes(next[id].status)
    );
    for (const id of finished.slice(0, ids.length - 12)) delete next[id];
  }
  return next;
}
export function useBackendSocket(options?: { role?: 'main' | 'settings' }) {
  const role = options?.role ?? 'main';
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [ttsState, setTtsState] = useState<SpeechState>({
    status: 'idle',
    request_id: '',
    message: '',
  });
  const [activeSessionId, setActiveSessionId] = useState('');
  const [activeSessionTitle, setActiveSessionTitle] = useState('New Session');
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [chatPending, setChatPending] = useState<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [activeToolCalls, setActiveToolCalls] = useState<ToolCallEvent[]>([]);
  const [toolApproval, setToolApproval] = useState<ToolApprovalRequest | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [tasks, setTasks] = useState<ScheduledTask[]>([]);
  const [notes, setNotes] = useState<NoteMeta[]>([]);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [notesDirectory, setNotesDirectory] = useState('');
  const [noteContentSeq, setNoteContentSeq] = useState(0);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [systemStats, setSystemStats] = useState<SystemStats | null>(null);
  const [thinkingMode, setThinkingMode] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  // Which Settings tab fixes the error: model/credentials or a missing pack.
  const [configErrorTab, setConfigErrorTab] = useState<'ai' | 'components'>('ai');
  const [spotifyAuth, setSpotifyAuth] = useState<SpotifyAuthState>({
    connected: false,
    pending: false,
    display_name: '',
    client_id_set: false,
    message: '',
  });
  const [toolGroups, setToolGroups] = useState<ToolGroupsState | null>(null);
  const [localVoices, setLocalVoices] = useState<LocalVoiceState | null>(null);
  const [components, setComponents] = useState<ComponentInfo[]>([]);
  const [componentsDirectory, setComponentsDirectory] = useState('');
  const [componentsDefaultDirectory, setComponentsDefaultDirectory] = useState('');
  const [componentProgress, setComponentProgress] =
    useState<ComponentProgress | null>(null);
  const [componentResult, setComponentResult] =
    useState<ComponentResult | null>(null);
  const [componentDirResult, setComponentDirResult] =
    useState<ComponentDirResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [radialWheel, setRadialWheel] = useState<RadialWheelPayload | null>(null);
  const [wheelCursor, setWheelCursor] = useState<RadialWheelCursor | null>(null);
  const [wheelDrop, setWheelDrop] = useState<RadialWheelDropPayload | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [isRegionOpen, setIsRegionOpen] = useState(false);
  const [regionCapture, setRegionCapture] = useState<RegionCapture | null>(null);
  // Bumped when a full-screen screenshot finishes (or fails), so the UI can
  // show the overlay it hid for the shot.
  const [screenshotAt, setScreenshotAt] = useState(0);
  // Combination the global hook saw while Settings is recording; carries the
  // moment as well so the same combo can arrive twice in a row.
  const [hotkeyCapture, setHotkeyCapture] = useState<{
    keys: string;
    at: number;
  } | null>(null);
  const [regionCaptureError, setRegionCaptureError] = useState<{
    id: number;
    message: string;
  } | null>(null);
  const [wifiProfiles, setWifiProfiles] = useState<WifiProfile[]>([]);
  const [bluetoothDevices, setBluetoothDevices] = useState<BluetoothDeviceInfo[]>([]);
  const [clockAlert, setClockAlert] = useState<ClockAlert | null>(null);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [taskbarState, setTaskbarState] = useState<TaskbarAppsState | null>(null);
  const [media, setMedia] = useState<MediaSnapshot | null>(null);
  const [audioDevices, setAudioDevices] = useState<AudioOutputDevice[]>([]);
  const [displayInfo, setDisplayInfo] = useState<DisplayInfo | null>(null);
  const [screenSample, setScreenSample] = useState<ScreenSample | null>(null);
  const [speedTest, setSpeedTest] = useState<SpeedTestResult | null>(null);
  const [wallpaperState, setWallpaperState] = useState<WallpaperState | null>(null);
  const [powerResult, setPowerResult] = useState<PowerActionResult | null>(null);
  const [lastWheelResult, setLastWheelResult] = useState<string | null>(null);
  const [mediaJobs, setMediaJobs] = useState<Record<string, MediaJob>>({});
  const [downloadJobs, setDownloadJobs] = useState<Record<string, DownloadJob>>({});
  const [openInputBarRequest, setOpenInputBarRequest] = useState(0);
  const [capturableWindows, setCapturableWindows] = useState<CapturableWindow[]>([]);
  const [openWindowPickerRequest, setOpenWindowPickerRequest] = useState(0);
  const mouseListenersRef = useRef<Set<MouseSubscriber>>(new Set());
  const wasConnectedRef = useRef(false);
  // Id of the prompt whose reply may clear the foreground "Thinking..." state.
  const pendingRequestRef = useRef<string | null>(null);

  const subscribeMouse = useCallback((cb: MouseSubscriber) => {
    mouseListenersRef.current.add(cb);
    return () => mouseListenersRef.current.delete(cb);
  }, []);

  // Preload config.json and pinned taskbar apps natively in Tauri so frame 1
  // paints the user's real Full Bar / Notch and taskbar dock without waiting on Python.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void invoke<AppConfig | null>('read_config')
      .then((loaded) => {
        if (cancelled || !loaded) return;
        setConfig((prev) => prev ?? loaded);
      })
      .catch(() => undefined);
    if (role === 'main') {
      void invoke<Array<{
        id: string;
        name: string;
        path: string;
        icon?: string | null;
        missing: boolean;
      }>>('list_taskbar_apps')
        .then((apps) => {
          if (cancelled || !Array.isArray(apps) || apps.length === 0) return;
          setTaskbarState((prev) => {
            if (prev && prev.apps.length > 0) return prev;
            const mapped = apps.map((app) => ({
              id: app.id,
              name: app.name,
              path: app.path,
              icon: app.icon ?? undefined,
              missing: app.missing,
              running: null,
            }));
            return {
              mode: 'mirror',
              apps: mapped,
              pinned: mapped,
              discovered: mapped,
              available: true,
              message: '',
            };
          });
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [role]);

  // In Tauri, receive base CPU/RAM/uptime telemetry and global cursor position
  // directly from native Rust threads instead of relying on Python WS events.
  useEffect(() => {
    if (!isTauri() || role !== 'main') return;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    void listen<Partial<SystemStats>>('aether:telemetry', (event) => {
      if (cancelled || !event.payload) return;
      setSystemStats((prev) => mergeStats(prev, event.payload));
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      })
      .catch(() => undefined);

    void listen<{ x: number; y: number }>('aether:mouse-position', (event) => {
      if (cancelled || !event.payload) return;
      const { x, y } = event.payload;
      mouseListenersRef.current.forEach((cb) => cb(x, y));
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      })
      .catch(() => undefined);

    void listen<PowerActionResult>('aether:power-result', (event) => {
      if (cancelled || !event.payload) return;
      setPowerResult(event.payload);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      for (const fn of unlisteners) fn();
    };
  }, [role]);

  const { connected, sendEvent } = useSocketConnection((raw) => {
    try {
      const envelope: IncomingEnvelope = JSON.parse(raw);
      const { type, payload } = envelope;

      switch (type) {
        case 'VOICE_STATE':
          setVoiceState(payload.state || 'idle');
          setVoiceTranscript(payload.transcript || '');
          break;
        case 'TTS_STATE':
          setTtsState({
            status: payload.state === 'speaking' ? 'speaking' : 'idle',
            request_id: String(payload.request_id || ''),
            message: String(payload.message || ''),
          });
          break;
        case 'SHOW_RADIAL_WHEEL':
        case 'RADIAL_WHEEL_OPEN':
          setRadialWheel(payload);
          setWheelCursor({ x: payload.x, y: payload.y });
          setWheelDrop(null);
          break;
        case 'RADIAL_WHEEL_MOVE':
          setWheelCursor({ x: payload.cursor_x, y: payload.cursor_y });
          break;
        case 'RADIAL_WHEEL_DROP':
          setWheelDrop({ x: payload.x, y: payload.y, id: Date.now() });
          break;
        case 'WHEEL_RESULT':
          setLastWheelResult(payload.result || payload.error || '');
          break;
        case 'MEDIA_JOB_PROGRESS':
        case 'MEDIA_JOB_RESULT':
          setMediaJobs((prev) => mergeMediaJob(prev, payload as MediaJob));
          break;
        case 'DOWNLOAD_UPDATED': {
          const job = payload as DownloadJob;
          if (job.status === 'done' && job.added_to_shelf) {
            window.dispatchEvent(new Event('aether:shelf-updated'));
          }
          setDownloadJobs((prev) => {
            const next = { ...prev, [job.id]: job };
            const ids = Object.keys(next);
            if (ids.length > 12) {
              const finished = ids.filter((id) =>
                ['done', 'error', 'cancelled'].includes(next[id].status)
              );
              for (const id of finished.slice(0, ids.length - 12)) delete next[id];
            }
            return next;
          });
          break;
        }
        case 'FILE_ATTACHED_READY':
          setAttachments(
            (payload.attachments as AttachmentItem[] | undefined) ?? []
          );
          if (payload.session_id) setActiveSessionId(payload.session_id);
          break;
        case 'ATTACHMENTS_STATE':
          setAttachments((payload.attachments as AttachmentItem[]) || []);
          break;
        case 'FILE_ATTACH_ERROR':
          setAttachments((prev) =>
            prev.filter((item) => item.file_path !== payload.file_path)
          );
          setErrorMessage(payload.message || 'Could not attach the file.');
          break;
        case 'FILE_INGESTED':
          setLastWheelResult(payload.result || 'File ingested into memory.');
          break;
        case 'CHAT_STREAM_DELTA': {
          // Only the active foreground turn paints into the draft.
          const belongsToActiveChat =
            chatPending !== null &&
            (!payload.session_id ||
              !activeSessionId ||
              payload.session_id === activeSessionId);
          if (!belongsToActiveChat) break;
          setChatDraft((prev) => prev + (payload.delta || ''));
          break;
        }
        case 'CHAT_STREAM_RESET': {
          const belongsToActiveChat =
            chatPending !== null &&
            (!payload.session_id ||
              !activeSessionId ||
              payload.session_id === activeSessionId);
          if (!belongsToActiveChat) break;
          setChatDraft('');
          break;
        }
        case 'SESSION_STARTED':
          // A new backend session replaced the old one (restart or timeout).
          // Keep the in-flight user bubble, but drop history the model cannot see.
          if (payload.session) {
            setActiveSessionId(payload.session.id);
            setActiveSessionTitle(payload.session.title);
          }
          setChatHistory([]);
          setAttachments([]);
          setActiveToolCalls([]);
          setToolApproval(null);
          setChatDraft('');
          break;
        case 'SESSION_UPDATED': {
          setActiveSessionId(payload.session_id);
          setActiveSessionTitle(payload.title);
          if (payload.turn) {
            setChatHistory((prev) => [...prev, payload.turn as ChatTurn]);
          }
          // Only the reply to the prompt the user is waiting on may release the
          // spinner and wipe the streamed draft. A scheduled task finishing in
          // this session, or a late reply to an older prompt, must not.
          const expectedRequest = pendingRequestRef.current;
          const belongsToPendingTurn =
            !payload.background &&
            (!expectedRequest ||
              !payload.request_id ||
              payload.request_id === expectedRequest);
          if (belongsToPendingTurn) {
            pendingRequestRef.current = null;
            setChatPending(null);
            setActiveToolCalls([]);
            setToolApproval(null);
            setChatDraft('');
          }
          break;
        }
        case 'TOOL_CALL_STARTED': {
          // Only the active foreground turn renders live steps; background
          // (scheduled) tool runs are ignored.
          const belongsToActiveChat =
            chatPending !== null &&
            (!payload.session_id ||
              !activeSessionId ||
              payload.session_id === activeSessionId);
          if (!belongsToActiveChat) break;
          setActiveToolCalls((prev) => [
            ...prev,
            {
              call_id: payload.call_id,
              name: payload.name,
              phase: 'started',
              args: payload.args,
            },
          ]);
          break;
        }
        case 'TOOL_CALL_FINISHED':
          setActiveToolCalls((prev) =>
            prev.map((call) =>
              call.call_id === payload.call_id
                ? {
                    ...call,
                    phase: 'finished',
                    ok: Boolean(payload.ok),
                    output: payload.output,
                  }
                : call
            )
          );
          break;
        case 'TOOL_APPROVAL_REQUIRED':
          setToolApproval(payload as ToolApprovalRequest);
          break;
        case 'SESSION_SWITCHED':
          if (payload.session) {
            setActiveSessionId(payload.session.id);
            setActiveSessionTitle(payload.session.title);
          }
          if (payload.history) {
            setChatHistory(
              payload.history.map((h: any) => ({
                user: h.user_prompt,
                ai: h.ai_reply,
                timestamp: h.timestamp,
                attachments: h.attachments ?? [],
                tools_used: h.tools_used ?? [],
              }))
            );
          }
          setAttachments((payload.attachments as AttachmentItem[]) || []);
          setChatPending(null);
          setActiveToolCalls([]);
          setToolApproval(null);
          setChatDraft('');
          break;
        case 'SESSION_DELETED':
          setSessions((prev) => prev.filter((s) => s.id !== payload.session_id));
          if (payload.session_id === activeSessionId) {
            setChatHistory([]);
            setChatPending(null);
            setChatDraft('');
            setActiveToolCalls([]);
            setAttachments([]);
            setActiveSessionId(payload.active_session_id || '');
            setActiveSessionTitle('New Session');
          }
          break;
        case 'SESSION_LIST':
          setSessions(payload.sessions || []);
          break;
        case 'TASKS_LIST':
          setTasks((payload.tasks as ScheduledTask[] | undefined) || []);
          break;
        case 'WEATHER_STATE':
          setWeather(payload as WeatherSnapshot);
          break;
        case 'TASKBAR_APPS_STATE':
          setTaskbarState(payload as TaskbarAppsState);
          break;
        case 'MEDIA_STATE':
          setMedia(payload as MediaSnapshot);
          break;
        case 'AUDIO_LEVEL':
          // Audio levels arrive at 30 Hz. Forward them straight to the widget
          // windows instead of putting them in React state: the cozy card
          // writes them to CSS variables, so no component tree re-renders.
          if (isTauri() && role === 'main') {
            void emit(WIDGET_AUDIO_EVENT, payload).catch(() => undefined);
          }
          break;
        case 'NOTES_LIST': {
          const noteList = (payload.notes as NoteMeta[] | undefined) || [];
          setNotes(noteList);
          setNotesDirectory(payload.directory || '');
          setActiveNote((prev) =>
            prev && !noteList.some((note) => note.id === prev.id) ? null : prev
          );
          break;
        }
        case 'NOTE_CONTENT':
          setActiveNote((payload.note as Note | undefined) ?? null);
          setNoteContentSeq((seq) => seq + 1);
          break;
        case 'NOTE_SAVED': {
          const saved = payload.note as Note | undefined;
          if (saved) {
            setActiveNote((prev) => {
              if (!prev || prev.id !== saved.id) return saved;
              return {
                ...prev,
                title: saved.title,
                theme: saved.theme,
                updated: saved.updated,
                pinned: saved.pinned,
                file_name: saved.file_name,
              };
            });
          }
          break;
        }
        case 'NOTE_DELETED':
          setActiveNote((prev) =>
            prev && prev.id === payload.note_id ? null : prev
          );
          break;
        case 'SYSTEM_STATS':
        case 'SYSTEM_CONTROL_CHANGED':
          setSystemStats((prev) => mergeStats(prev, payload));
          break;
        case 'WIFI_PROFILES':
          setWifiProfiles((payload.profiles as WifiProfile[] | undefined) || []);
          break;
        case 'BLUETOOTH_DEVICES':
          setBluetoothDevices(
            (payload.devices as BluetoothDeviceInfo[] | undefined) || []
          );
          break;
        case 'AUDIO_DEVICES':
          setAudioDevices(
            (payload.devices as AudioOutputDevice[] | undefined) || []
          );
          break;
        case 'DISPLAY_INFO':
          setDisplayInfo(payload as DisplayInfo);
          break;
        case 'WALLPAPER_STATE':
          setWallpaperState(payload as WallpaperState);
          break;
        case 'POWER_ACTION_RESULT':
          setPowerResult(payload as PowerActionResult);
          break;
        case 'SCREEN_SAMPLE':
          setScreenSample(payload as ScreenSample);
          break;
        case 'SPEED_TEST_STATE':
          setSpeedTest((prev) => {
            if (payload.state !== 'running') {
              return { ...(prev ?? { state: 'idle' }), state: payload.state };
            }
            if (prev?.state === 'running') return prev;
            return {
              state: 'running',
              phase: 'latency',
              progress: 0,
              samples: [],
              server: 'Cloudflare',
              duration_seconds: payload.duration_seconds,
            };
          });
          break;
        case 'SPEED_TEST_PROGRESS':
          setSpeedTest((prev) => ({
            ...(prev ?? { state: 'running' }),
            ...(payload as Partial<SpeedTestResult>),
            state: 'running',
          }));
          break;
        case 'SPEED_TEST_RESULT':
          setSpeedTest(payload as SpeedTestResult);
          break;
        case 'MODEL_STATUS':
          setModelStatus(payload as ModelStatus);
          break;
        case 'COMPONENTS_STATE':
          setComponents((payload.components as ComponentInfo[] | undefined) || []);
          setComponentsDirectory((payload.directory as string | undefined) || '');
          setComponentsDefaultDirectory(
            (payload.default_directory as string | undefined) || ''
          );
          break;
        case 'COMPONENT_PROGRESS':
          setComponentProgress(payload as ComponentProgress);
          break;
        case 'COMPONENT_RESULT':
          setComponentProgress(null);
          setComponentResult(payload as ComponentResult);
          break;
        case 'COMPONENT_DIR_RESULT':
          setComponentDirResult(payload as ComponentDirResult);
          break;
        case 'THINKING_MODE_CHANGED':
          setThinkingMode(Boolean(payload.enabled));
          setConfig((prev) =>
            prev
              ? { ...prev, ai_provider: { ...prev.ai_provider, thinking_mode: Boolean(payload.enabled) } }
              : prev
          );
          break;
        case 'CONFIG_STATE':
          setConfig(payload as AppConfig);
          setConfigError(null);
          setConfigErrorTab('ai');
          break;
        case 'CONFIG_UPDATED':
          setConfig((prev) => {
            if (!prev) return prev;
            const next = { ...prev } as any;
            next[payload.section] = {
              ...(next[payload.section] || {}),
              [payload.key]: payload.value,
            };
            return next as AppConfig;
          });
          break;
        case 'SPOTIFY_AUTH_STATE':
          setSpotifyAuth(payload as SpotifyAuthState);
          break;
        case 'TOOL_GROUPS_STATE':
          setToolGroups(payload as ToolGroupsState);
          break;
        case 'LOCAL_VOICES_STATE':
          setLocalVoices(payload as LocalVoiceState);
          break;
        case 'ERROR_CONFIG_MISSING':
          setConfigErrorTab(payload.target === 'components' ? 'components' : 'ai');
          setConfigError(payload.message || 'AI engine is not configured.');
          break;
        case 'ERROR':
          setErrorMessage(payload.message || 'An error occurred.');
          break;
        case 'CLOCK_TRIGGER':
          setClockAlert({
            event: payload.event || '',
            title: payload.title || payload.event || 'Clock alarm',
            kind: payload.kind === 'alarm' ? 'alarm' : 'task',
            taskId: payload.task_id || '',
          });
          break;
        case 'REGION_TO_ASK':
          setIsRegionOpen(true);
          break;
        case 'REGION_CAPTURED':
          setRegionCapture({
            id: Date.now(),
            filePath: payload.file_path,
            width: payload.width,
            height: payload.height,
          });
          break;
        case 'REGION_CAPTURE_FAILED':
          setRegionCaptureError({
            id: Date.now(),
            message: payload.message || 'Could not capture the selected region.',
          });
          break;
        case 'OPEN_INPUT_BAR':
          setOpenInputBarRequest((request) => request + 1);
          break;
        case 'WINDOWS_LIST':
          setCapturableWindows((payload.windows as CapturableWindow[] | undefined) || []);
          break;
        case 'OPEN_WINDOW_SCREENSHOT':
          setOpenWindowPickerRequest((n) => n + 1);
          break;
        // Both outcomes bring the hidden overlay back; failures report through
        // the normal ERROR banner.
        case 'SCREENSHOT_ATTACHED':
        case 'SCREEN_CAPTURE_FAILED':
          setScreenshotAt((at) => at + 1);
          break;
        case 'HOTKEY_CAPTURED':
          setHotkeyCapture({ keys: String(payload.keys || ''), at: Date.now() });
          break;
        case 'MOUSE_POSITION':
          if (!isTauri()) {
            mouseListenersRef.current.forEach((cb) => cb(payload.x, payload.y));
          }
          break;
      }
    } catch (e) {
      console.error('WS parse error:', e);
    }
  });
  useEffect(() => {
    if (!connected) return;
    const bootTypes: OutgoingEvent['type'][] = [
      'LIST_SESSIONS',
      'LIST_TASKS',
      'GET_CONFIG',
      'GET_SYSTEM_STATE',
      'GET_MODEL_STATUS',
      ...(role === 'main' ? (['GET_WEATHER'] as const) : []),
      'GET_TASKBAR_APPS',
      'GET_MEDIA_STATE',
      'LIST_AUDIO_DEVICES',
      'GET_DISPLAY_INFO',
      'GET_WALLPAPER_STATE',
      'GET_LOCAL_VOICES',
    ];
    bootTypes.forEach((type) => sendEvent({ type, payload: {} } as OutgoingEvent));
    if (role !== 'main') return;
    const weatherTimer = window.setInterval(
      () => sendEvent({ type: 'GET_WEATHER', payload: {} }),
      15 * 60 * 1000
    );
    return () => window.clearInterval(weatherTimer);
  }, [connected, sendEvent, role]);

  useEffect(() => {
    // A daemon restart can reconnect without ever sending an idle event. Clear
    // any stale "Thinking..." state when a fresh connection comes up.
    if (!connected || !wasConnectedRef.current) {
      setVoiceState('idle');
      setVoiceTranscript('');
      setTtsState({ status: 'idle', request_id: '', message: '' });
      // A restart mid-job would otherwise strand a progress pill forever.
      setMediaJobs({});
      setDownloadJobs({});
    }
    wasConnectedRef.current = connected;
  }, [connected]);

  useEffect(() => {
    // Backstop: if the reply never makes it back, release the spinner instead
    // of leaving the Island "Thinking..." until the app is restarted.
    if (chatPending === null) return undefined;
    const timer = window.setTimeout(() => {
      pendingRequestRef.current = null;
      setChatPending(null);
      setChatDraft('');
      setErrorMessage(
        'Aether did not receive a reply. Check that the backend is running, then try again.'
      );
    }, CHAT_REPLY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [chatPending]);

  const actions = useBackendActions(sendEvent, {
    setChatHistory,
    setChatPending,
    setChatDraft,
    setActiveToolCalls,
    setToolApproval,
    setThinkingMode,
    setConfig,
    setAttachments,
    setSessions,
  });

  const { sendChatMessage } = actions;

  const sendChatMessageWithId = useCallback(
    (text: string) => {
      const requestId = `req-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      pendingRequestRef.current = requestId;
      sendChatMessage(text, requestId);
    },
    [sendChatMessage]
  );

  const requestScreenSample = useCallback(
    (requestId: string, radius = 10) =>
      sendEvent({
        type: 'SAMPLE_SCREEN',
        payload: { request_id: requestId, radius },
      }),
    [sendEvent]
  );

  const closeRadialWheel = useCallback(() => {
    setRadialWheel(null);
    setWheelCursor(null);
    setWheelDrop(null);
  }, []);

  // The backend runs one media job at a time, so the pill shows the running
  // one and falls back to the head of the queue.
  const activeMediaJob = useMemo(() => {
    const jobs = Object.values(mediaJobs);
    return (
      jobs.find((job) => job.status === 'running') ??
      jobs.find((job) => job.status === 'queued') ??
      null
    );
  }, [mediaJobs]);

  const activeDownload = useMemo(() => {
    const active = Object.values(downloadJobs).filter(
      (job) => job.status === 'downloading' || job.status === 'queued'
    );
    active.sort((a, b) => b.created_at - a.created_at);
    return active[0] ?? null;
  }, [downloadJobs]);

  const submitMediaJob = useCallback(
    (payload: Extract<OutgoingEvent, { type: 'SUBMIT_MEDIA_JOB' }>['payload']) => {
      sendEvent({ type: 'SUBMIT_MEDIA_JOB', payload });
    },
    [sendEvent]
  );

  const cancelMediaJob = useCallback(
    (jobId: string) => {
      sendEvent({ type: 'CANCEL_MEDIA_JOB', payload: { job_id: jobId } });
    },
    [sendEvent]
  );

  const closeRegion = useCallback(() => setIsRegionOpen(false), []);
  const clearClockEvent = useCallback(() => setClockAlert(null), []);
  const clearError = useCallback(() => setErrorMessage(null), []);
  const clearConfigError = useCallback(() => {
    setConfigError(null);
    setConfigErrorTab('ai');
  }, []);
  const clearWheelResult = useCallback(() => setLastWheelResult(null), []);
  const refreshWeather = useCallback(
    () => sendEvent({ type: 'GET_WEATHER', payload: {} }),
    [sendEvent]
  );

  return {
    connected,
    // A daemon restart or dropped socket can strand the last voice state.
    // Derive idle while offline so the "Thinking..." pill cannot persist.
    voiceState: connected ? voiceState : 'idle',
    voiceTranscript: connected ? voiceTranscript : '',
    ttsState,
    activeSessionId,
    activeSessionTitle,
    chatHistory,
    chatPending,
    chatDraft,
    activeToolCalls,
    toolApproval,
    sessions,
    tasks,
    notes,
    activeNote,
    notesDirectory,
    noteContentSeq,
    modelStatus,
    systemStats,
    thinkingMode,
    config,
    configError,
    configErrorTab,
    spotifyAuth,
    toolGroups,
    localVoices,
    components,
    componentsDirectory,
    componentsDefaultDirectory,
    componentProgress,
    componentResult,
    componentDirResult,
    errorMessage,
    radialWheel,
    wheelCursor,
    wheelDrop,
    attachments,
    isRegionOpen,
    regionCapture,
    regionCaptureError,
    screenshotAt,
    hotkeyCapture,
    wifiProfiles,
    bluetoothDevices,
    clockAlert,
    weather,
    taskbarState,
    media,
    audioDevices,
    displayInfo,
    screenSample,
    speedTest,
    wallpaperState,
    powerResult,
    lastWheelResult,
    mediaJobs,
    activeMediaJob,
    downloadJobs,
    activeDownload,
    openInputBarRequest,
    capturableWindows,
    openWindowPickerRequest,
    subscribeMouse,
    ...actions,
    // Wrapped so every prompt carries a request id the reply can be matched to.
    sendChatMessage: sendChatMessageWithId,
    requestScreenSample,
    refreshWeather,
    closeRadialWheel,
    closeRegion,
    clearClockEvent,
    clearError,
    clearConfigError,
    clearWheelResult,
    submitMediaJob,
    cancelMediaJob,
  };
}
