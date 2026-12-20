import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type {
  AppearanceConfig,
  AppConfig,
  ComponentDirResult,
  ComponentInfo,
  ComponentProgress,
  ComponentResult,
  LocalVoiceState,
  SpotifyAuthState,
  TaskbarAppsState,
  ToolGroupsState,
} from '../../types/ipc';
import type {
  DesktopWidget,
  WidgetAppearanceOverrides,
} from '../../widgets/types';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import {
  SettingsWorkspace,
  type SettingsTab,
} from '../SettingsWindow/SettingsWorkspace';

export type { SettingsTab };

interface SettingsModalProps {
  isOpen: boolean;
  thinkingMode: boolean;
  config: AppConfig | null;
  configError: string | null;
  spotifyAuth: SpotifyAuthState;
  toolGroups: ToolGroupsState | null;
  localVoices: LocalVoiceState | null;
  components: ComponentInfo[] | null;
  componentProgress: ComponentProgress | null;
  componentResult: ComponentResult | null;
  componentDirResult: ComponentDirResult | null;
  componentsDirectory: string;
  componentsDefaultDirectory: string;
  notesDirectory: string;
  onToggleThinking: (enabled: boolean) => void;
  onSave: (config: AppConfig) => void;
  onHotkeyCapture: (enabled: boolean) => void;
  /** Last combination the global hook saw while recording, if any. */
  capturedHotkey?: { keys: string; at: number } | null;
  onOpenNotesFolder: (path: string) => void;
  onSpotifyConnect: (clientId: string) => void;
  onSpotifyDisconnect: () => void;
  onSpotifyRefresh: () => void;
  onRefreshToolGroups: () => void;
  onRefreshLocalVoices: () => void;
  onRefreshComponents: () => void;
  onInstallComponent: (id: string) => void;
  onCancelComponent: (id: string) => void;
  onRemoveComponent: (id: string) => void;
  onChangeComponentsDirectory: (path: string, move: boolean) => void;
  taskbarState: TaskbarAppsState | null;
  widgets: DesktopWidget[];
  onWidgetAppearanceChange: (id: string, patch: WidgetAppearanceOverrides) => void;
  onResetWidgetAppearance: (id: string) => void;
  onWidgetAlwaysOnTopChange: (id: string, value: boolean) => void;
  initialTab?: SettingsTab | null;
  onRefreshTaskbar: () => void;
  onPreviewAppearance?: (appearance: AppearanceConfig | null) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  thinkingMode,
  config,
  configError,
  spotifyAuth,
  toolGroups,
  localVoices,
  components,
  componentProgress,
  componentResult,
  componentDirResult,
  componentsDirectory,
  componentsDefaultDirectory,
  notesDirectory,
  onToggleThinking,
  onSave,
  onHotkeyCapture,
  capturedHotkey,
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
  taskbarState,
  widgets,
  onWidgetAppearanceChange,
  onResetWidgetAppearance,
  onWidgetAlwaysOnTopChange,
  initialTab,
  onRefreshTaskbar,
  onPreviewAppearance,
  onClose,
}) => {
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef(onPreviewAppearance);
  const hotkeyCaptureRef = useRef(onHotkeyCapture);

  useEffect(() => {
    previewRef.current = onPreviewAppearance;
    hotkeyCaptureRef.current = onHotkeyCapture;
  });

  const handleHotkeyCapture = useCallback((enabled: boolean) => {
    setRecordingHotkey(enabled);
    hotkeyCaptureRef.current(enabled);
  }, []);

  useFocusTrap(isOpen, panelRef, {
    // The shortcut recorder owns Escape and Tab while it is listening.
    suspended: recordingHotkey,
    onEscape: onClose,
    restoreFocus: () =>
      document.querySelector<HTMLElement>('[data-aether-island-trigger]') ??
      document.querySelector<HTMLElement>('[data-aether-settings-trigger]'),
  });

  useEffect(() => {
    if (!isOpen) return;
    return () => {
      previewRef.current?.(null);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4">
      <div
        ref={panelRef}
        tabIndex={-1}
        data-aether-interactive
        data-aether-settings-panel
        role="dialog"
        aria-modal="true"
        aria-label="Aether settings"
        className="settings-window-root pointer-events-auto flex h-[min(720px,calc(100vh-32px))] w-[min(1020px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border-strong)] bg-[var(--glass-bg)] text-[var(--glass-text)] shadow-2xl"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--glass-border)] bg-[var(--settings-sidebar-bg)] px-4">
          <span className="text-[12px] font-medium text-[var(--glass-text)]">
            Settings
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close settings"
            className="rounded-md p-1 text-[var(--glass-text-muted)] transition hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]"
          >
            <X size={15} />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <SettingsWorkspace
            initialTab={initialTab ?? 'general'}
            config={config}
            thinkingMode={thinkingMode}
            configError={configError}
            spotifyAuth={spotifyAuth}
            toolGroups={toolGroups}
            localVoices={localVoices}
            components={components}
            componentsDirectory={componentsDirectory}
            componentsDefaultDirectory={componentsDefaultDirectory}
            componentProgress={componentProgress}
            componentResult={componentResult}
            componentDirResult={componentDirResult}
            hotkeyCapture={capturedHotkey ?? null}
            notesDirectory={notesDirectory}
            taskbarState={taskbarState}
            widgetConfigs={widgets}
            onSave={onSave}
            onPreviewAppearance={onPreviewAppearance}
            onToggleThinking={onToggleThinking}
            onHotkeyCapture={handleHotkeyCapture}
            onOpenNotesFolder={onOpenNotesFolder}
            onSpotifyConnect={onSpotifyConnect}
            onSpotifyDisconnect={onSpotifyDisconnect}
            onSpotifyRefresh={onSpotifyRefresh}
            onRefreshToolGroups={onRefreshToolGroups}
            onRefreshLocalVoices={onRefreshLocalVoices}
            onRefreshComponents={onRefreshComponents}
            onInstallComponent={onInstallComponent}
            onCancelComponent={onCancelComponent}
            onRemoveComponent={onRemoveComponent}
            onChangeComponentsDirectory={onChangeComponentsDirectory}
            onRefreshTaskbar={onRefreshTaskbar}
            onWidgetAppearanceChange={onWidgetAppearanceChange}
            onWidgetReset={onResetWidgetAppearance}
            onTogglePinWidget={onWidgetAlwaysOnTopChange}
          />
        </div>
      </div>
    </div>
  );
};
