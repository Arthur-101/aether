import React, { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { emitTo, listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import { useBackendSocket } from '../../hooks/useBackendSocket';
import { resolveTheme } from '../Island/appearance';
import { AetherMark } from '../Island/AetherMark';
import { openExternalTarget, placementBesideSettings } from '../../lib/externalWindows';
import { openNotesFolder as openNotesFolderFallback } from '../../lib/notesApi';
import {
  WIDGET_KINDS,
  WIDGET_STATE_EVENT,
  WIDGET_STATE_REQUEST,
  type DesktopWidget,
  type WidgetAppearanceOverrides,
  type WidgetKind,
  type WidgetStatePayload,
} from '../../widgets/types';
import {
  SETTINGS_TAB_META,
  SettingsWorkspace,
  type SettingsTab,
} from './SettingsWorkspace';

type WidgetRecord = Partial<Record<WidgetKind, Partial<DesktopWidget>>>;
type WidgetStateEventPayload =
  | WidgetStatePayload
  | WidgetRecord
  | { configs?: WidgetRecord };

function widgetsFromRecord(record: WidgetRecord | undefined): DesktopWidget[] {
  if (!record) return [];
  return WIDGET_KINDS.flatMap((kind) => {
    const value = record[kind];
    if (!value) return [];
    return [
      {
        id: typeof value.id === 'string' && value.id ? value.id : kind,
        kind,
        x: typeof value.x === 'number' ? value.x : 0,
        y: typeof value.y === 'number' ? value.y : 0,
        always_on_top: value.always_on_top ?? false,
        appearance: value.appearance,
      },
    ];
  });
}

function normalizeWidgetConfigs(
  payload: WidgetStateEventPayload | null | undefined
): DesktopWidget[] {
  if (!payload || typeof payload !== 'object') return [];
  if ('widgets' in payload && Array.isArray(payload.widgets)) {
    return payload.widgets;
  }
  if ('configs' in payload && payload.configs) {
    return widgetsFromRecord(payload.configs);
  }
  return widgetsFromRecord(payload as WidgetRecord);
}

function readInitialTab(): SettingsTab {
  if (typeof window === 'undefined') return 'general';
  const requested = new URLSearchParams(window.location.search).get('settingsTab');
  return typeof requested === 'string' &&
    Object.prototype.hasOwnProperty.call(SETTINGS_TAB_META, requested)
    ? (requested as SettingsTab)
    : 'general';
}

export const SettingsWindow: React.FC = () => {
  const backend = useBackendSocket({ role: 'settings' });
  const [activeTab, setActiveTab] = useState<SettingsTab>(readInitialTab);
  const [widgetConfigs, setWidgetConfigs] = useState<DesktopWidget[]>([]);
  const [isMaximized, setIsMaximized] = useState(false);

  const resolvedTheme = resolveTheme('system', backend.systemStats?.dark_mode);

  useEffect(() => {
    const root = document.documentElement;
    const previousWindow = root.getAttribute('data-window');
    const previousTheme = root.getAttribute('data-theme');
    root.setAttribute('data-window', 'settings');
    root.setAttribute('data-theme', resolvedTheme);
    return () => {
      if (previousWindow === null) root.removeAttribute('data-window');
      else root.setAttribute('data-window', previousWindow);
      if (previousTheme === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previousTheme);
    };
  }, [resolvedTheme]);

  const clearPreview = useCallback(() => {
    if (!isTauri()) return;
    void emitTo('main', 'aether:appearance-preview', null).catch(() => undefined);
  }, []);

  const handlePreviewAppearance = useCallback(
    (next: Parameters<NonNullable<React.ComponentProps<typeof SettingsWorkspace>['onPreviewAppearance']>>[0]) => {
      if (!isTauri()) return;
      void emitTo('main', 'aether:appearance-preview', next).catch(() => undefined);
    },
    []
  );

  const requestWidgetState = useCallback(() => {
    if (!isTauri()) return;
    void emitTo('main', WIDGET_STATE_REQUEST, {}).catch(() => undefined);
  }, []);

  const emitWidgetAction = useCallback((payload: Record<string, unknown>) => {
    if (!isTauri()) return;
    void emitTo('main', 'aether:widget-action', payload).catch(() => undefined);
  }, []);

  const handleWidgetAppearanceChange = useCallback(
    (id: string, patch: WidgetAppearanceOverrides) => {
      emitWidgetAction({ action: 'appearance', id, patch });
    },
    [emitWidgetAction]
  );

  const handleWidgetReset = useCallback(
    (id: string) => {
      emitWidgetAction({ action: 'reset', id });
      clearPreview();
    },
    [emitWidgetAction, clearPreview]
  );

  const handleWidgetResetAll = useCallback(() => {
    emitWidgetAction({ action: 'resetAll' });
    clearPreview();
  }, [emitWidgetAction, clearPreview]);

  const handleTogglePinWidget = useCallback(
    (id: string, value: boolean) => {
      emitWidgetAction({ action: 'pin', id, value });
    },
    [emitWidgetAction]
  );

  const handleOpenNotesFolder = useCallback((path: string) => {
    if (!path) {
      void openNotesFolderFallback();
      return;
    }
    const placement = placementBesideSettings();
    void openExternalTarget(path, placement).then((opened) => {
      if (!opened) void openNotesFolderFallback();
    });
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const disposers: UnlistenFn[] = [];
    const track = (pending: Promise<UnlistenFn>) => {
      void pending
        .then((unlisten) => {
          if (disposed) unlisten();
          else disposers.push(unlisten);
        })
        .catch(() => undefined);
    };

    track(
      listen<string | null>('aether:settings-tab', (event) => {
        if (disposed) return;
        const next = event.payload;
        if (
          typeof next === 'string' &&
          Object.prototype.hasOwnProperty.call(SETTINGS_TAB_META, next)
        ) {
          setActiveTab(next as SettingsTab);
        }
      })
    );

    track(
      listen<WidgetStateEventPayload>(WIDGET_STATE_EVENT, (event) => {
        if (disposed) return;
        setWidgetConfigs(normalizeWidgetConfigs(event.payload));
      })
    );

    void emitTo('main', WIDGET_STATE_REQUEST, {}).catch(() => undefined);

    return () => {
      disposed = true;
      disposers.forEach((unlisten) => unlisten());
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    let unlistenClose: UnlistenFn | undefined;
    void appWindow
      .onCloseRequested(() => {
        clearPreview();
      })
      .then((stop) => {
        if (disposed) stop();
        else unlistenClose = stop;
      })
      .catch(() => undefined);
    const onBeforeUnload = () => clearPreview();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      disposed = true;
      unlistenClose?.();
      window.removeEventListener('beforeunload', onBeforeUnload);
      clearPreview();
    };
  }, [clearPreview]);

  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    const syncMaximized = () => {
      void appWindow
        .isMaximized()
        .then((value) => {
          if (!disposed) setIsMaximized(value);
        })
        .catch(() => undefined);
    };
    syncMaximized();
    let unlisten: UnlistenFn | undefined;
    void appWindow
      .onResized(() => syncMaximized())
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleMinimize = useCallback(() => {
    if (!isTauri()) return;
    void getCurrentWindow().minimize().catch(() => undefined);
  }, []);

  const handleToggleMaximize = useCallback(() => {
    if (!isTauri()) return;
    void getCurrentWindow().toggleMaximize().catch(() => undefined);
  }, []);

  const handleClose = useCallback(() => {
    clearPreview();
    if (!isTauri()) return;
    void getCurrentWindow().close().catch(() => undefined);
  }, [clearPreview]);

  return (
    <div className="settings-window-root flex h-screen w-screen flex-col overflow-hidden select-none">
      <div className="flex h-10 shrink-0 items-center border-b border-[var(--glass-border)] bg-[var(--settings-sidebar-bg)] text-[var(--glass-text)]">
        <div
          data-tauri-drag-region
          className="flex h-full shrink-0 items-center gap-2 pl-3.5"
        >
          <span
            data-tauri-drag-region
            className="pointer-events-none flex shrink-0 items-center text-[var(--accent-color)]"
          >
            <AetherMark size={16} />
          </span>
          <span
            data-tauri-drag-region
            className="pointer-events-none truncate text-[12px] font-medium"
          >
            Aether Settings
          </span>
        </div>
        <div
          data-tauri-drag-region
          className="h-full min-w-0 flex-1"
          onDoubleClick={handleToggleMaximize}
        />
        <div className="flex h-full shrink-0 items-center gap-1 pr-1.5">
          <button
            type="button"
            onClick={handleMinimize}
            aria-label="Minimize"
            title="Minimize"
            className="grid h-8 w-9 place-items-center rounded text-[var(--glass-text-muted)] transition hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? 'Restore' : 'Maximize'}
            title={isMaximized ? 'Restore' : 'Maximize'}
            className="grid h-8 w-9 place-items-center rounded text-[var(--glass-text-muted)] transition hover:bg-[var(--glass-border)] hover:text-[var(--glass-text)]"
          >
            {isMaximized ? <Copy size={13} /> : <Square size={12} />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            title="Close"
            className="grid h-8 w-9 place-items-center rounded text-[var(--glass-text-muted)] transition hover:bg-red-500/15 hover:text-red-400"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <SettingsWorkspace
          activeTab={activeTab}
          onTabChange={setActiveTab}
          config={backend.config}
          thinkingMode={backend.thinkingMode}
          configError={backend.configError}
          modelStatus={backend.modelStatus}
          systemStats={backend.systemStats}
          connected={backend.connected}
          spotifyAuth={backend.spotifyAuth}
          toolGroups={backend.toolGroups}
          localVoices={backend.localVoices}
          components={backend.components}
          componentsDirectory={backend.componentsDirectory}
          componentsDefaultDirectory={backend.componentsDefaultDirectory}
          componentProgress={backend.componentProgress}
          componentResult={backend.componentResult}
          componentDirResult={backend.componentDirResult}
          hotkeyCapture={backend.hotkeyCapture}
          audioDevices={backend.audioDevices}
          notesDirectory={backend.notesDirectory}
          displayInfo={backend.displayInfo}
          taskbarState={backend.taskbarState}
          wallpaperState={backend.wallpaperState}
          widgetConfigs={widgetConfigs}
          onSave={backend.saveConfig}
          onPreviewAppearance={handlePreviewAppearance}
          onToggleThinking={backend.toggleThinking}
          onHotkeyCapture={backend.setHotkeyCapture}
          onOpenNotesFolder={handleOpenNotesFolder}
          onSpotifyConnect={backend.connectSpotify}
          onSpotifyDisconnect={backend.disconnectSpotify}
          onSpotifyRefresh={backend.refreshSpotify}
          onRefreshToolGroups={backend.refreshToolGroups}
          onRefreshLocalVoices={backend.refreshLocalVoices}
          onRefreshComponents={backend.refreshComponents}
          onInstallComponent={backend.installComponent}
          onCancelComponent={backend.cancelComponent}
          onRemoveComponent={backend.removeComponent}
          onChangeComponentsDirectory={backend.changeComponentsDirectory}
          onRefreshTaskbar={backend.refreshTaskbarApps}
          onRefreshWallpaper={backend.refreshWallpaper}
          onRefreshAudioDevices={backend.refreshAudioDevices}
          onRefreshNotes={backend.refreshNotes}
          onWidgetAppearanceChange={handleWidgetAppearanceChange}
          onWidgetReset={handleWidgetReset}
          onWidgetResetAll={handleWidgetResetAll}
          onTogglePinWidget={handleTogglePinWidget}
          onRequestWidgetState={requestWidgetState}
        />
      </div>
    </div>
  );
};
