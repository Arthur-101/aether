import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Cpu,
  HardDrive,
  Info,
  Keyboard,
  LayoutGrid,
  Mic,
  Package,
  Palette,
  Plug,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AppConfig,
  AppearanceConfig,
  AudioOutputDevice,
  ComponentDirResult,
  ComponentInfo,
  ComponentProgress,
  ComponentResult,
  DisplayInfo,
  GeneralConfig,
  LocalVoiceState,
  ModelStatus,
  SpotifyAuthState,
  SystemStats,
  TaskbarAppsConfig,
  TaskbarAppsState,
  ToolGroupsState,
  WallpaperState,
} from '../../types/ipc';
import type {
  DesktopWidget,
  WidgetAppearanceOverrides,
} from '../../widgets/types';
import { resolveAppearance, resolveTaskbarApps } from '../Island/appearance';
import { GeneralSettings } from '../SettingsModal/tabs/GeneralSettings';
import { AiSettings } from '../SettingsModal/tabs/AiSettings';
import { ToolsSettings } from '../SettingsModal/tabs/ToolsSettings';
import { VoiceSettings } from '../SettingsModal/tabs/VoiceSettings';
import { HotkeySettings } from '../SettingsModal/tabs/HotkeySettings';
import { StorageSettings } from '../SettingsModal/tabs/StorageSettings';
import { AppearanceSettings } from '../SettingsModal/tabs/AppearanceSettings';
import { WidgetSettings } from '../SettingsModal/tabs/WidgetSettings';
import { IntegrationsSettings } from '../SettingsModal/tabs/IntegrationsSettings';
import { ComponentsSettings } from '../SettingsModal/tabs/ComponentsSettings';
import { GuideSettings } from '../SettingsModal/tabs/GuideSettings';

export type SettingsTab =
  | 'general'
  | 'ai'
  | 'tools'
  | 'voice'
  | 'hotkeys'
  | 'storage'
  | 'appearance'
  | 'widgets'
  | 'integrations'
  | 'components'
  | 'guide';

type IconComponent = React.ComponentType<{ size?: number; className?: string }>;

export interface SettingsTabMeta {
  id: SettingsTab;
  label: string;
  subtitle: string;
  icon: IconComponent;
  keywords: string[];
}

export interface SettingsNavGroup {
  label: string;
  items: SettingsTabMeta[];
}

// oxlint-disable-next-line react/only-export-components
export const SETTINGS_TAB_META: Record<SettingsTab, SettingsTabMeta> = {
  general: {
    id: 'general',
    label: 'General',
    subtitle: 'Startup, tray & desktop behaviour',
    icon: SlidersHorizontal,
    keywords: [
      'startup',
      'tray',
      'behaviour',
      'behavior',
      'currency',
      'idle',
      'unload',
      'about',
      'version',
      'reset',
    ],
  },
  appearance: {
    id: 'appearance',
    label: 'Appearance',
    subtitle: 'Overlay & widgets only',
    icon: Palette,
    keywords: [
      'theme',
      'accent',
      'opacity',
      'grain',
      'pop',
      'pill',
      'island',
      'glow',
      'dashboard',
      'tabs',
      'taskbar',
      'clock',
      'media',
      'time format',
      'brand',
      'wallpaper',
      'wallper',
      'overlay',
      'widgets',
      'reset',
    ],
  },
  widgets: {
    id: 'widgets',
    label: 'Desktop Widgets',
    subtitle: 'Widget surfaces, themes & pins',
    icon: LayoutGrid,
    keywords: [
      'widgets',
      'desktop',
      'clock',
      'media',
      'date',
      'theme',
      'cozy',
      'newsprint',
      'blueprint',
      'aura',
      'opacity',
      'grain',
      'corners',
      'radius',
      'text color',
      'pin',
      'reset',
    ],
  },
  hotkeys: {
    id: 'hotkeys',
    label: 'Hotkeys',
    subtitle: 'Global keyboard shortcuts',
    icon: Keyboard,
    keywords: [
      'hotkey',
      'hotkeys',
      'shortcut',
      'shortcuts',
      'keyboard',
      'global',
      'wheel',
      'dictation',
      'region',
    ],
  },
  ai: {
    id: 'ai',
    label: 'AI Engine',
    subtitle: 'Local model, Ollama & cloud API',
    icon: Cpu,
    keywords: [
      'model',
      'models',
      'ai',
      'engine',
      'local',
      'gguf',
      'ollama',
      'cloud',
      'api key',
      'api',
      'provider',
      'gemini',
      'groq',
      'openai',
      'openrouter',
      'mistral',
      'thinking',
      'memory',
      'context',
      'tokens',
    ],
  },
  tools: {
    id: 'tools',
    label: 'Tools & Permissions',
    subtitle: 'Tool groups, loadout & file roots',
    icon: Wrench,
    keywords: [
      'tools',
      'permissions',
      'tool groups',
      'loadout',
      'filesystem',
      'folders',
      'roots',
      'files',
      'security',
    ],
  },
  voice: {
    id: 'voice',
    label: 'Voice & Speech',
    subtitle: 'Speech-to-text, text-to-speech & voices',
    icon: Mic,
    keywords: [
      'voice',
      'speech',
      'microphone',
      'mic',
      'tts',
      'stt',
      'whisper',
      'phonon',
      'provider',
      'speed',
      'audio',
    ],
  },
  storage: {
    id: 'storage',
    label: 'Storage & Cache',
    subtitle: 'Output folder, notes vault & packs',
    icon: HardDrive,
    keywords: [
      'storage',
      'cache',
      'export',
      'folder',
      'notes',
      'obsidian',
      'vault',
      'markdown',
      'components',
      'packs',
      'directory',
      'session',
      'timeout',
      'reset',
    ],
  },
  integrations: {
    id: 'integrations',
    label: 'Integrations',
    subtitle: 'Spotify, web search & connections',
    icon: Plug,
    keywords: [
      'integrations',
      'spotify',
      'tavily',
      'web search',
      'search',
      'api key',
      'music',
      'wallper',
      'connect',
    ],
  },
  components: {
    id: 'components',
    label: 'Components',
    subtitle: 'Optional engine & model packs',
    icon: Package,
    keywords: [
      'components',
      'packs',
      'download',
      'install',
      'engine',
      'voice',
      'stt',
      'media',
      'update',
      'remove',
    ],
  },
  guide: {
    id: 'guide',
    label: 'Guide',
    subtitle: 'Setup, features & troubleshooting',
    icon: BookOpen,
    keywords: ['guide', 'help', 'docs', 'setup', 'troubleshooting', 'features', 'manual'],
  },
};

// oxlint-disable-next-line react/only-export-components
export const SETTINGS_NAV_GROUPS: SettingsNavGroup[] = [
  {
    label: 'Workspace',
    items: [
      SETTINGS_TAB_META.general,
      SETTINGS_TAB_META.appearance,
      SETTINGS_TAB_META.widgets,
      SETTINGS_TAB_META.hotkeys,
    ],
  },
  {
    label: 'Intelligence & Audio',
    items: [SETTINGS_TAB_META.ai, SETTINGS_TAB_META.tools, SETTINGS_TAB_META.voice],
  },
  {
    label: 'System & Add-ons',
    items: [
      SETTINGS_TAB_META.storage,
      SETTINGS_TAB_META.integrations,
      SETTINGS_TAB_META.components,
    ],
  },
];

const ALL_TABS: SettingsTab[] = [
  ...SETTINGS_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id)),
  'guide',
];

const DEFAULT_GENERAL: GeneralConfig = {
  start_on_startup: false,
  show_tray_icon: true,
  default_currency: 'USD',
};

function isKnownTab(value: string | null | undefined): value is SettingsTab {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(SETTINGS_TAB_META, value)
  );
}

interface SettingsWorkspaceProps {
  activeTab?: SettingsTab;
  initialTab?: SettingsTab | null;
  onTabChange?: (tab: SettingsTab) => void;
  config: AppConfig | null;
  thinkingMode?: boolean;
  configError?: string | null;
  modelStatus?: ModelStatus | null;
  systemStats?: SystemStats | null;
  connected?: boolean;
  spotifyAuth: SpotifyAuthState;
  toolGroups: ToolGroupsState | null;
  localVoices: LocalVoiceState | null;
  components: ComponentInfo[] | null;
  componentsDirectory: string;
  componentsDefaultDirectory: string;
  componentProgress: ComponentProgress | null;
  componentResult: ComponentResult | null;
  componentDirResult: ComponentDirResult | null;
  hotkeyCapture?: { keys: string; at: number } | null;
  audioDevices?: AudioOutputDevice[];
  notesDirectory: string;
  displayInfo?: DisplayInfo | null;
  taskbarState: TaskbarAppsState | null;
  wallpaperState?: WallpaperState | null;
  widgetConfigs?: DesktopWidget[];
  onSave: (config: AppConfig) => void | Promise<void>;
  onPreviewAppearance?: (appearance: AppearanceConfig | null) => void;
  onToggleThinking?: (enabled: boolean) => void;
  onHotkeyCapture?: (enabled: boolean) => void;
  onOpenNotesFolder?: (path: string) => void;
  onSpotifyConnect?: (clientId: string) => void;
  onSpotifyDisconnect?: () => void;
  onSpotifyRefresh?: () => void;
  onRefreshToolGroups?: () => void;
  onRefreshLocalVoices?: () => void;
  onRefreshComponents?: () => void;
  onInstallComponent?: (id: string) => void;
  onCancelComponent?: (id: string) => void;
  onRemoveComponent?: (id: string) => void;
  onChangeComponentsDirectory?: (path: string, move: boolean) => void;
  onRefreshTaskbar?: () => void;
  onRefreshWallpaper?: () => void;
  onRefreshAudioDevices?: () => void;
  onRefreshNotes?: () => void;
  onWidgetAppearanceChange?: (id: string, patch: WidgetAppearanceOverrides) => void;
  onWidgetReset?: (id: string) => void;
  onWidgetResetAll?: () => void;
  onTogglePinWidget?: (id: string, value: boolean) => void;
  onRequestWidgetState?: () => void;
  headerSlot?: React.ReactNode;
  onRequestClose?: () => void;
}

export const SettingsWorkspace: React.FC<SettingsWorkspaceProps> = ({
  activeTab: activeTabProp,
  initialTab,
  onTabChange,
  config,
  thinkingMode,
  configError,
  connected,
  spotifyAuth,
  toolGroups,
  localVoices,
  components,
  componentsDirectory,
  componentsDefaultDirectory,
  componentProgress,
  componentResult,
  componentDirResult,
  hotkeyCapture,
  notesDirectory,
  taskbarState,
  widgetConfigs = [],
  onSave,
  onPreviewAppearance,
  onToggleThinking,
  onHotkeyCapture,
  onOpenNotesFolder,
  onSpotifyConnect,
  onSpotifyDisconnect,
  onSpotifyRefresh,
  onRefreshToolGroups,
  onRefreshLocalVoices,
  onRefreshComponents,
  onInstallComponent,
  onCancelComponent,
  onRemoveComponent,
  onChangeComponentsDirectory,
  onRefreshTaskbar,
  onRefreshWallpaper,
  onRefreshAudioDevices,
  onRefreshNotes,
  onWidgetAppearanceChange,
  onWidgetReset,
  onWidgetResetAll,
  onTogglePinWidget,
  onRequestWidgetState,
  headerSlot,
  onRequestClose,
}) => {
  const [uncontrolledTab, setUncontrolledTab] = useState<SettingsTab | null>(null);
  const initial = isKnownTab(initialTab) ? initialTab : 'general';
  const currentTab: SettingsTab = activeTabProp ?? uncontrolledTab ?? initial;

  const selectTab = useCallback(
    (tab: SettingsTab) => {
      if (activeTabProp === undefined) setUncontrolledTab(tab);
      onTabChange?.(tab);
    },
    [activeTabProp, onTabChange]
  );

  const [search, setSearch] = useState('');
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [overrides, setOverrides] = useState<Partial<AppConfig>>({});
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const savedTimerRef = useRef<number | null>(null);
  const savingRef = useRef(false);

  const actionsRef = useRef({
    onHotkeyCapture,
    onOpenNotesFolder,
    onSpotifyConnect,
    onSpotifyDisconnect,
    onSpotifyRefresh,
    onRefreshToolGroups,
    onRefreshLocalVoices,
    onRefreshComponents,
    onInstallComponent,
    onCancelComponent,
    onRemoveComponent,
    onChangeComponentsDirectory,
    onRefreshTaskbar,
    onRefreshWallpaper,
    onRefreshAudioDevices,
    onRefreshNotes,
    onWidgetAppearanceChange,
    onWidgetReset,
    onWidgetResetAll,
    onTogglePinWidget,
    onRequestWidgetState,
  });

  useEffect(() => {
    actionsRef.current = {
      onHotkeyCapture,
      onOpenNotesFolder,
      onSpotifyConnect,
      onSpotifyDisconnect,
      onSpotifyRefresh,
      onRefreshToolGroups,
      onRefreshLocalVoices,
      onRefreshComponents,
      onInstallComponent,
      onCancelComponent,
      onRemoveComponent,
      onChangeComponentsDirectory,
      onRefreshTaskbar,
      onRefreshWallpaper,
      onRefreshAudioDevices,
      onRefreshNotes,
      onWidgetAppearanceChange,
      onWidgetReset,
      onWidgetResetAll,
      onTogglePinWidget,
      onRequestWidgetState,
    };
  });

  const refreshToolGroups = useCallback(
    () => actionsRef.current.onRefreshToolGroups?.(),
    []
  );
  const refreshLocalVoices = useCallback(
    () => actionsRef.current.onRefreshLocalVoices?.(),
    []
  );
  const refreshComponents = useCallback(
    () => actionsRef.current.onRefreshComponents?.(),
    []
  );
  const refreshSpotify = useCallback(
    () => actionsRef.current.onSpotifyRefresh?.(),
    []
  );
  const refreshTaskbar = useCallback(
    () => actionsRef.current.onRefreshTaskbar?.(),
    []
  );
  const refreshNotes = useCallback(
    () => actionsRef.current.onRefreshNotes?.(),
    []
  );
  const requestWidgetState = useCallback(
    () => actionsRef.current.onRequestWidgetState?.(),
    []
  );

  useEffect(() => {
    actionsRef.current.onRefreshWallpaper?.();
    actionsRef.current.onRefreshAudioDevices?.();
    actionsRef.current.onRefreshNotes?.();
    actionsRef.current.onRequestWidgetState?.();
  }, []);

  useEffect(() => {
    if (currentTab === 'appearance') refreshTaskbar();
    if (currentTab === 'voice') refreshLocalVoices();
    if (currentTab === 'storage') {
      refreshComponents();
      refreshNotes();
    }
    if (currentTab === 'widgets') requestWidgetState();
  }, [
    currentTab,
    refreshTaskbar,
    refreshLocalVoices,
    refreshComponents,
    refreshNotes,
    requestWidgetState,
  ]);

  const draft = useMemo<AppConfig | null>(() => {
    if (!config) return null;
    if (Object.keys(overrides).length === 0) return config;
    return { ...config, ...overrides };
  }, [config, overrides]);

  const hasUnsavedChanges = useMemo(() => {
    if (!config) return false;
    return (Object.keys(overrides) as Array<keyof AppConfig>).some(
      (key) => JSON.stringify(overrides[key]) !== JSON.stringify(config[key])
    );
  }, [config, overrides]);

  const appearance = useMemo(
    () => resolveAppearance(draft?.appearance),
    [draft?.appearance]
  );
  const taskbarApps = useMemo(
    () => resolveTaskbarApps(draft?.taskbar_apps),
    [draft?.taskbar_apps]
  );

  const patchDraft = useCallback((updater: (current: AppConfig) => AppConfig) => {
    if (!config) return;
    setOverrides((previous) => {
      const current: AppConfig =
        Object.keys(previous).length > 0 ? { ...config, ...previous } : config;
      const next = updater(current);
      const changed: Partial<AppConfig> = {};
      (Object.keys(next) as Array<keyof AppConfig>).forEach((key) => {
        if (JSON.stringify(next[key]) !== JSON.stringify(config[key])) {
          (changed as Record<string, unknown>)[key] = next[key];
        }
      });
      return changed;
    });
  }, [config]);

  const updateGeneral = (patch: Partial<GeneralConfig>) => {
    patchDraft((previous) => ({
      ...previous,
      general: {
        ...DEFAULT_GENERAL,
        ...previous.general,
        ...patch,
      },
    }));
  };

  const updateAi = (patch: Partial<AppConfig['ai_provider']>) => {
    patchDraft((previous) => ({
      ...previous,
      ai_provider: { ...previous.ai_provider, ...patch },
    }));
  };

  const updateVoice = (patch: Partial<AppConfig['voice']>) => {
    patchDraft((previous) => ({
      ...previous,
      voice: { ...previous.voice, ...patch },
    }));
  };

  const updateHotkeys = (patch: Partial<AppConfig['hotkeys']>) => {
    patchDraft((previous) => ({
      ...previous,
      hotkeys: { ...previous.hotkeys, ...patch },
    }));
  };

  const updateStorage = (storage: NonNullable<AppConfig['storage']>) => {
    patchDraft((previous) => ({ ...previous, storage }));
  };

  const updateSpotifyClientId = (client_id: string) => {
    patchDraft((previous) => ({
      ...previous,
      spotify: { ...previous.spotify, client_id },
    }));
  };

  const updateTools = (tools: NonNullable<AppConfig['tools']>) => {
    patchDraft((previous) => ({ ...previous, tools }));
  };

  const updateFilesystem = (filesystem: NonNullable<AppConfig['filesystem']>) => {
    patchDraft((previous) => ({ ...previous, filesystem }));
  };

  const updateAppearance = (nextAppearance: AppearanceConfig) => {
    patchDraft((previous) => ({ ...previous, appearance: nextAppearance }));
    onPreviewAppearance?.(nextAppearance);
  };

  const updateBrandName = (brand_name: string) => {
    patchDraft((previous) => ({ ...previous, brand_name }));
  };

  const updateTaskbarApps = (taskbar_apps: TaskbarAppsConfig) => {
    patchDraft((previous) => ({ ...previous, taskbar_apps }));
  };

  const handleToggleThinking = (enabled: boolean) => {
    onToggleThinking?.(enabled);
    updateAi({ thinking_mode: enabled });
  };

  const handleRecordingChange = useCallback((enabled: boolean) => {
    setRecordingHotkey(enabled);
    actionsRef.current.onHotkeyCapture?.(enabled);
  }, []);

  const handleResetAllWidgets = () => {
    actionsRef.current.onWidgetResetAll?.();
    onPreviewAppearance?.(null);
  };

  const clearSaved = useCallback(() => {
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      clearSaved();
    },
    [clearSaved]
  );

  const showSaved = useCallback(() => {
    clearSaved();
    setSaved(true);
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      setSaved(false);
    }, 2200);
  }, [clearSaved]);

  const handleSave = useCallback(async () => {
    if (!draft || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSave(draft);
      setOverrides({});
      showSaved();
    } catch (error) {
      console.error('Could not save settings:', error);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [draft, onSave, showSaved]);

  const handleDiscard = () => {
    clearSaved();
    setSaved(false);
    setOverrides({});
    onPreviewAppearance?.(null);
  };

  const query = search.trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!query) return [];
    const tokens = query.split(/\s+/).filter(Boolean);
    return ALL_TABS.map((id) => SETTINGS_TAB_META[id]).filter((meta) => {
      const haystack = `${meta.label} ${meta.subtitle} ${meta.keywords.join(' ')}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }, [query]);

  const visibleTabs: SettingsTab[] = query
    ? searchResults.map((item) => item.id)
    : ALL_TABS;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      const key = event.key.toLowerCase();

      if ((event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && key === 's') {
        event.preventDefault();
        if (!recordingHotkey) void handleSave();
        return;
      }

      if (event.key === 'Escape' && search) {
        setSearch('');
        return;
      }

      if (
        event.key === '/' &&
        !isTyping &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [search, recordingHotkey, handleSave]);

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    const key = event.key;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    if (visibleTabs.length === 0 || index < 0) return;

    const nextIndex =
      key === 'Home'
        ? 0
        : key === 'End'
          ? visibleTabs.length - 1
          : key === 'ArrowUp'
            ? (index - 1 + visibleTabs.length) % visibleTabs.length
            : (index + 1) % visibleTabs.length;

    const nextTab = visibleTabs[nextIndex];
    selectTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const renderNavItem = (item: SettingsTabMeta) => {
    const Icon = item.icon;
    const active = currentTab === item.id;
    const index = visibleTabs.indexOf(item.id);
    return (
      <button
        key={item.id}
        ref={(node) => {
          tabRefs.current[item.id] = node;
        }}
        type="button"
        role="tab"
        id={`aether-settings-tab-${item.id}`}
        aria-selected={active}
        aria-controls="aether-settings-panel"
        tabIndex={active ? 0 : -1}
        onClick={() => selectTab(item.id)}
        onKeyDown={(event) => handleTabKeyDown(event, index)}
        className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
          active
            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--glass-text)]'
            : 'border-transparent text-[var(--glass-text-muted)] hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]'
        }`}
      >
        <Icon
          size={15}
          className={`shrink-0 ${
            active ? 'text-[var(--accent-color)]' : 'text-[var(--glass-text-muted)]'
          }`}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium leading-tight">
            {item.label}
          </span>
          <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--glass-text-muted)]">
            {item.subtitle}
          </span>
        </span>
      </button>
    );
  };

  const renderTab = (): React.ReactNode => {
    if (currentTab === 'guide') return <GuideSettings />;
    if (currentTab === 'components') {
      return (
        <ComponentsSettings
          components={components ?? null}
          progress={componentProgress}
          result={componentResult}
          onRefresh={refreshComponents}
          onInstall={(id) => actionsRef.current.onInstallComponent?.(id)}
          onCancel={(id) => actionsRef.current.onCancelComponent?.(id)}
          onRemove={(id) => actionsRef.current.onRemoveComponent?.(id)}
        />
      );
    }
    if (!draft) {
      return (
        <div className="py-16 text-center text-[13px] text-[var(--glass-text-muted)]">
          Waiting for the Aether daemon…
        </div>
      );
    }

    switch (currentTab) {
      case 'general':
        return (
          <GeneralSettings
            general={draft.general ?? DEFAULT_GENERAL}
            appearance={appearance}
            ai={draft.ai_provider}
            onChange={updateGeneral}
            onAppearanceChange={(patch) =>
              updateAppearance({ ...appearance, ...patch })
            }
            onAiChange={updateAi}
          />
        );
      case 'ai':
        return (
          <AiSettings
            ai={draft.ai_provider}
            thinkingMode={thinkingMode ?? draft.ai_provider.thinking_mode}
            configError={configError ?? null}
            onToggleThinking={handleToggleThinking}
            onChange={updateAi}
          />
        );
      case 'tools':
        return (
          <ToolsSettings
            enabledGroups={
              draft.tools?.enabled_groups ??
              toolGroups?.groups.map((group) => group.id) ??
              []
            }
            disabledTools={draft.tools?.disabled_tools ?? []}
            state={toolGroups}
            filesystem={draft.filesystem ?? { allowed_roots: [] }}
            onChange={updateTools}
            onFilesystemChange={updateFilesystem}
            onRefresh={refreshToolGroups}
          />
        );
      case 'voice':
        return (
          <VoiceSettings
            voice={draft.voice}
            ai={draft.ai_provider}
            localVoices={localVoices}
            onChange={updateVoice}
          />
        );
      case 'hotkeys':
        return (
          <HotkeySettings
            hotkeys={draft.hotkeys}
            onChange={updateHotkeys}
            onRecordingChange={handleRecordingChange}
            captured={hotkeyCapture ?? null}
          />
        );
      case 'storage':
        return (
          <StorageSettings
            storage={draft.storage ?? {}}
            resolvedNotesDirectory={notesDirectory}
            componentsDirectory={componentsDirectory}
            componentsDefaultDirectory={componentsDefaultDirectory}
            componentDirResult={componentDirResult}
            hasInstalledComponents={(components ?? []).some((item) =>
              Boolean(item.installed_version)
            )}
            onChange={updateStorage}
            onChangeComponentsDirectory={(path, move) =>
              actionsRef.current.onChangeComponentsDirectory?.(path, move)
            }
            onOpenNotesFolder={(path) =>
              actionsRef.current.onOpenNotesFolder?.(path)
            }
          />
        );
      case 'appearance':
        return (
          <>
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-[var(--glass-border)] bg-[var(--glass-bg-elevated)] px-3.5 py-3 text-[12px] leading-relaxed text-[var(--glass-text-muted)]">
              <Info
                size={15}
                className="mt-0.5 shrink-0 text-[var(--accent-color)]"
              />
              <p>
                These appearance settings customize the Aether Overlay Pill,
                Island, and Desktop Widgets. The Settings window follows your
                Windows system theme.
              </p>
            </div>
            <AppearanceSettings
              appearance={appearance}
              brandName={draft.brand_name ?? 'Aether'}
              onBrandNameChange={updateBrandName}
              taskbarApps={taskbarApps}
              taskbarState={taskbarState}
              onChange={updateAppearance}
              onTaskbarChange={updateTaskbarApps}
              onRefreshTaskbar={refreshTaskbar}
            />
          </>
        );
      case 'widgets':
        return (
          <WidgetSettings
            appearance={appearance}
            onChange={updateAppearance}
            widgets={widgetConfigs}
            onWidgetAppearanceChange={(id, patch) =>
              actionsRef.current.onWidgetAppearanceChange?.(id, patch)
            }
            onResetWidgetAppearance={(id) =>
              actionsRef.current.onWidgetReset?.(id)
            }
            onWidgetAlwaysOnTopChange={(id, value) =>
              actionsRef.current.onTogglePinWidget?.(id, value)
            }
          />
        );
      case 'integrations':
        return (
          <IntegrationsSettings
            clientId={draft.spotify?.client_id ?? ''}
            auth={spotifyAuth}
            onClientIdChange={updateSpotifyClientId}
            onConnect={(clientId) =>
              actionsRef.current.onSpotifyConnect?.(clientId)
            }
            onDisconnect={() => actionsRef.current.onSpotifyDisconnect?.()}
            onRefresh={refreshSpotify}
            tavilyKey={draft.ai_provider.tavily_api_key ?? ''}
            onTavilyKeyChange={(value) => updateAi({ tavily_api_key: value })}
          />
        );
      default:
        return null;
    }
  };

  const activeMeta = SETTINGS_TAB_META[currentTab];

  return (
    <div
      data-aether-settings-panel
      className="settings-window-root flex h-full min-h-0 w-full overflow-hidden bg-[var(--glass-bg)] text-[13px] text-[var(--glass-text)] select-none"
    >
      <aside className="flex w-[260px] shrink-0 flex-col border-r border-[var(--glass-border)] bg-[var(--settings-sidebar-bg)]">
        <div className="shrink-0 px-3 pb-2 pt-3">
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--glass-text-muted)]"
            />
            <input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearch('');
                  return;
                }
                if (event.key === 'Enter' && searchResults.length > 0) {
                  event.preventDefault();
                  selectTab(searchResults[0].id);
                }
              }}
              placeholder="Search settings..."
              aria-label="Search settings"
              spellCheck={false}
              className="h-9 w-full rounded-lg border border-[var(--glass-border)] bg-[var(--glass-bg)] pl-8 pr-14 text-[12px] text-[var(--glass-text)] outline-none transition placeholder:text-[var(--glass-text-muted)] focus:border-[var(--accent-border)]"
            />
            {search ? (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  searchRef.current?.focus();
                }}
                aria-label="Clear search"
                title="Clear search (Esc)"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--glass-text-muted)] transition hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]"
              >
                <X size={12} />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[var(--glass-border)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--glass-text-muted)]">
                Ctrl K
              </kbd>
            )}
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          className="settings-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3"
        >
          {query ? (
            <div className="flex flex-col gap-0.5 pt-1">
              <p className="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--glass-text-muted)]">
                Results
              </p>
              {searchResults.length > 0 ? (
                searchResults.map((item) => renderNavItem(item))
              ) : (
                <p className="px-2 py-6 text-center text-[12px] leading-relaxed text-[var(--glass-text-muted)]">
                  No settings match “{search.trim()}”.
                </p>
              )}
            </div>
          ) : (
            SETTINGS_NAV_GROUPS.map((group) => (
              <div key={group.label} className="mb-2">
                <p className="px-2 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--glass-text-muted)]">
                  {group.label}
                </p>
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => renderNavItem(item))}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="shrink-0 border-t border-[var(--glass-border)] px-2 py-2">
          {!query ? renderNavItem(SETTINGS_TAB_META.guide) : null}
          {connected !== undefined ? (
            <div className="mt-1 flex items-center gap-2 px-2.5 py-1 text-[11px] text-[var(--glass-text-muted)]">
              <span
                aria-hidden
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  connected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span>{connected ? 'Connected' : 'Offline'}</span>
            </div>
          ) : null}
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--glass-border)] bg-[var(--glass-bg)] px-7">
          <div className="min-w-0">
            <h1 className="truncate text-[18px] font-semibold leading-tight tracking-[-0.01em] text-[var(--glass-text)]">
              {activeMeta.label}
            </h1>
            <p className="mt-0.5 truncate text-[11px] leading-tight text-[var(--glass-text-muted)]">
              {activeMeta.subtitle}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {currentTab === 'widgets' && onWidgetResetAll ? (
              <button
                type="button"
                onClick={handleResetAllWidgets}
                title="Reset appearance overrides for every desktop widget"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--glass-border)] px-2.5 text-[11px] font-medium text-[var(--glass-text-muted)] transition hover:border-[var(--glass-border-strong)] hover:text-[var(--glass-text)]"
              >
                <RotateCcw size={12} />
                Reset all
              </button>
            ) : null}
            {headerSlot}
            {onRequestClose ? (
              <button
                type="button"
                onClick={onRequestClose}
                aria-label="Close settings"
                title="Close settings"
                className="rounded-md p-1.5 text-[var(--glass-text-muted)] transition hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]"
              >
                <X size={16} />
              </button>
            ) : null}
          </div>
        </header>

        <div
          role="tabpanel"
          id="aether-settings-panel"
          aria-labelledby={`aether-settings-tab-${currentTab}`}
          className={
            currentTab === 'guide'
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'settings-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto'
          }
        >
          <div
            className={`mx-auto w-full max-w-[740px] px-7 py-6 ${
              currentTab === 'guide'
                ? 'flex min-h-0 flex-1 flex-col'
                : ''
            }`}
          >
            {renderTab()}
          </div>
        </div>

        {(hasUnsavedChanges || saved) && (
          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-[var(--glass-border)] bg-[var(--glass-bg)] px-7 py-3">
            <div className="flex items-center gap-2 text-[12px]">
              {saved && !hasUnsavedChanges ? (
                <>
                  <Check size={14} className="text-emerald-500" />
                  <span className="font-medium text-[var(--glass-text)]">Saved</span>
                </>
              ) : (
                <>
                  <span
                    aria-hidden
                    className="h-2 w-2 rounded-full bg-[var(--accent-color)]"
                  />
                  <span className="text-[var(--glass-text-muted)]">
                    Unsaved changes
                  </span>
                </>
              )}
            </div>
            {hasUnsavedChanges ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--glass-border)] px-3 text-[12px] font-medium text-[var(--glass-text)] transition hover:border-[var(--glass-border-strong)] hover:bg-[var(--glass-border)]"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || !draft}
                  title="Save changes (Ctrl+S)"
                  className="inline-flex h-8 items-center justify-center gap-2 rounded-md bg-[var(--accent-color)] px-3.5 text-[12px] font-semibold text-white transition hover:bg-[var(--accent-secondary)] disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save Changes'}
                  <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-normal">
                    Ctrl S
                  </kbd>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
