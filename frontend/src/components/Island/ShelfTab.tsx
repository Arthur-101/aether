import React, { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  Check,
  ClipboardCopy,
  Download,
  File as FileIcon,
  Folder,
  Inbox,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { claimFileDrop } from '../../hooks/useTauriFileDrop';
import { BoxGulpAnimation, type BoxGulpPhase } from './BoxGulpAnimation';

const API_BASE = 'http://127.0.0.1:8765';

interface ShelfItem {
  id: string;
  path: string;
  name: string;
  size: number;
  is_dir: boolean;
  added_at: number;
  exists: boolean;
  thumbnail_url?: string | null;
  downloaded?: boolean;
}

interface ShelfPayload {
  items: ShelfItem[];
}

type DownloadFormat = 'auto' | 'video' | 'audio';

interface DownloadJob {
  id: string;
  url: string;
  destination: string;
  format: DownloadFormat;
  status: 'queued' | 'downloading' | 'done' | 'error' | 'cancelled';
  progress: number;
  file_path: string | null;
  file_name: string | null;
  engine: 'direct' | 'ytdlp';
  error: string | null;
  added_to_shelf: boolean;
}

const ICON_BUTTON =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--aether-line)] text-[var(--aether-text-2)] transition hover:bg-[var(--aether-fill-2)] hover:text-[var(--aether-text-1)] disabled:cursor-default disabled:opacity-35';

const GRID_ACTION_BUTTON =
  'flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--aether-text-2)] transition hover:bg-[var(--aether-fill-2)] hover:text-[var(--aether-text-1)] disabled:cursor-default disabled:opacity-35';

const VIEW_STORAGE_KEY = 'aether.shelf_view';

function loadViewMode(): 'grid' | 'list' {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

async function shelfRequest<T>(
  suffix: string,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  body?: unknown
): Promise<T> {
  if (isTauri()) {
    if (suffix === '' && method === 'GET') {
      return (await invoke<T>('list_shelf')) as T;
    }
    if (suffix === '/pick' && method === 'POST') {
      const picked = await invoke<string | null>('pick_native_path', {
        kind: 'file',
        filter: 'all',
        title: 'Add to Shelf',
      });
      if (!picked) {
        const list = await invoke<ShelfPayload>('list_shelf');
        return { ...list, cancelled: true } as T;
      }
      const list = await invoke<ShelfPayload>('add_shelf_paths', {
        paths: [picked],
      });
      return { ...list, cancelled: false } as T;
    }
    if (suffix === '/add' && method === 'POST') {
      const paths = (body as { paths?: string[] } | undefined)?.paths ?? [];
      return (await invoke<T>('add_shelf_paths', { paths })) as T;
    }
    if (suffix === '' && method === 'DELETE') {
      return (await invoke<T>('clear_shelf')) as T;
    }
    if (suffix.startsWith('/') && method === 'DELETE') {
      return (await invoke<T>('remove_shelf_item', { id: suffix.slice(1) })) as T;
    }
    if (suffix === '/copy' && method === 'POST') {
      const paths = (body as { paths?: string[] } | undefined)?.paths ?? [];
      const count = await invoke<number>('copy_shelf_files', { paths });
      return { ok: true, count } as T;
    }
    if (suffix === '/reveal' && method === 'POST') {
      const path = (body as { path?: string } | undefined)?.path ?? '';
      await invoke('reveal_shelf_path', { path });
      return { ok: true } as T;
    }
  }
  const response = await fetch(`${API_BASE}/api/shelf${suffix}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Shelf request failed (${response.status})`);
  return (await response.json()) as T;
}

async function downloadRequest<T>(
  suffix: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown
): Promise<T> {
  const response = await fetch(`${API_BASE}/api/downloads${suffix}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let message = `Download request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === 'string' && data.detail) message = data.detail;
    } catch {
      // Keep the status message when the error body is not JSON.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** unit;
  return `${unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function toFileUri(path: string): string {
  return `file:///${encodeURI(path.replace(/\\/g, '/'))}`;
}

/**
 * Shelf: a drop tray of file references.
 *
 * Native drops are webview-wide, so this tab claims them while mounted; Quick
 * Chat then ignores the same drop. Nothing is copied until Copy is pressed.
 */
interface ShelfTabProps {
  onAskFile?: (filePath: string) => void;
}

export const ShelfTab: React.FC<ShelfTabProps> = ({ onAskFile }) => {
  const [items, setItems] = useState<ShelfItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [gulping, setGulping] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [addingPath, setAddingPath] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(loadViewMode);
  const [downloadUrl, setDownloadUrl] = useState('');
  const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>('auto');
  const [downloadJob, setDownloadJob] = useState<DownloadJob | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [startingDownload, setStartingDownload] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const gulpTimer = useRef<number | null>(null);
  const completedDownloadRef = useRef<string | null>(null);

  const changeViewMode = (next: 'grid' | 'list') => {
    setViewMode(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Storage may be unavailable; the toggle still works for this session.
    }
  };

  const flashCopied = (id: string) => {
    setCopied(id);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 1200);
  };

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (gulpTimer.current !== null) window.clearTimeout(gulpTimer.current);
    },
    []
  );

  const addPaths = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return;
    try {
      const data = await shelfRequest<ShelfPayload>('/add', 'POST', { paths });
      setItems(data.items);
      setError(null);
    } catch {
      setError('Could not add those files.');
    }
  }, []);

  const addFromInput = async (event: React.FormEvent) => {
    event.preventDefault();
    let cleaned = pathInput.trim();
    if (
      cleaned.length >= 2 &&
      cleaned[0] === cleaned[cleaned.length - 1] &&
      (cleaned[0] === '"' || cleaned[0] === "'")
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    if (!cleaned) {
      setError('File not found.');
      return;
    }
    setAddingPath(true);
    try {
      const data = await shelfRequest<ShelfPayload>('/add', 'POST', { paths: [cleaned] });
      const present = data.items.some(
        (item) => item.path.toLowerCase() === cleaned.toLowerCase()
      );
      setItems(data.items);
      if (data.items.length > items.length || present) {
        setPathInput('');
        setError(null);
      } else {
        setError('File not found.');
      }
    } catch {
      setError('File not found.');
    } finally {
      setAddingPath(false);
    }
  };

  const loadShelf = useCallback(() => {
    shelfRequest<ShelfPayload>('')
      .then((data) => {
        setItems(data.items);
        setFailedThumbs({});
        setError(null);
      })
      .catch(() => {
        setError('The shelf could not be loaded.');
      });
  }, []);

  useEffect(() => {
    loadShelf();
    // A file dropped on the pill adds itself over HTTP, so the open tab needs
    // the nudge to show it.
    window.addEventListener('aether:shelf-updated', loadShelf);
    return () => {
      window.removeEventListener('aether:shelf-updated', loadShelf);
    };
  }, [loadShelf]);

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    const release = claimFileDrop();
    let unlisten: (() => void) | undefined;
    let disposed = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const { payload } = event;
        if (payload.type === 'enter' || payload.type === 'over') {
          setDragging(true);
        } else if (payload.type === 'leave') {
          setDragging(false);
        } else if (payload.type === 'drop') {
          setDragging(false);
          setGulping(true);
          if (gulpTimer.current !== null) window.clearTimeout(gulpTimer.current);
          gulpTimer.current = window.setTimeout(() => {
            gulpTimer.current = null;
            setGulping(false);
          }, 750);
          void addPaths(payload.paths);
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((err) => console.warn('Shelf drop listener failed:', err));
    return () => {
      disposed = true;
      unlisten?.();
      release();
    };
  }, [addPaths]);

  const pickFile = async () => {
    setPicking(true);
    try {
      const data = await shelfRequest<ShelfPayload & { cancelled: boolean }>(
        '/pick',
        'POST'
      );
      setItems(data.items);
      setError(null);
    } catch {
      setError('The file picker did not open.');
    } finally {
      setPicking(false);
    }
  };

  const copyFiles = async (paths: string[], id: string) => {
    setPending(id);
    try {
      await shelfRequest<{ ok: boolean }>('/copy', 'POST', { paths });
      flashCopied(id);
      setError(null);
    } catch {
      setError('Could not put the files on the clipboard.');
    } finally {
      setPending(null);
    }
  };

  const reveal = async (item: ShelfItem) => {
    setPending(item.id);
    try {
      await shelfRequest<{ ok: boolean }>('/reveal', 'POST', { path: item.path });
      setError(null);
    } catch {
      setError('Could not open Explorer for that item.');
    } finally {
      setPending(null);
    }
  };

  const remove = async (id: string) => {
    setPending(id);
    try {
      const data = await shelfRequest<ShelfPayload>(`/${id}`, 'DELETE');
      setItems(data.items);
      setError(null);
    } catch {
      setError('Could not remove that item.');
    } finally {
      setPending(null);
    }
  };

  const clearAll = async () => {
    setPending('clear');
    try {
      const data = await shelfRequest<ShelfPayload>('', 'DELETE');
      setItems(data.items);
      setError(null);
    } catch {
      setError('Could not clear the shelf.');
    } finally {
      setPending(null);
    }
  };

  const activeDownload =
    downloadJob && (downloadJob.status === 'queued' || downloadJob.status === 'downloading')
      ? downloadJob
      : null;
  const activeJobId = activeDownload?.id ?? null;
  const downloadPct = activeDownload
    ? Math.max(0, Math.min(100, Math.round(activeDownload.progress ?? 0)))
    : 0;

  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      downloadRequest<DownloadJob>(`/${activeJobId}`)
        .then((data) => {
          if (!cancelled) setDownloadJob(data);
        })
        .catch(() => undefined);
    }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobId]);

  useEffect(() => {
    if (!downloadJob || downloadJob.status !== 'done') return;
    if (completedDownloadRef.current === downloadJob.id) return;
    completedDownloadRef.current = downloadJob.id;
    loadShelf();
    window.dispatchEvent(new Event('aether:shelf-updated'));
  }, [downloadJob, loadShelf]);

  const startDownload = async (event: React.FormEvent) => {
    event.preventDefault();
    const url = downloadUrl.trim();
    if (!url) {
      setDownloadError('Paste a link to download.');
      return;
    }
    if (startingDownload || activeJobId) return;
    setStartingDownload(true);
    setDownloadError(null);
    try {
      const data = await downloadRequest<{ job: DownloadJob }>('/start', 'POST', {
        url,
        format: downloadFormat,
        add_to_shelf: true,
      });
      setDownloadJob(data.job);
      setDownloadUrl('');
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not start the download.');
    } finally {
      setStartingDownload(false);
    }
  };

  const cancelDownload = async () => {
    if (!activeDownload) return;
    try {
      const data = await downloadRequest<{ job: DownloadJob }>(
        `/${activeDownload.id}/cancel`,
        'POST'
      );
      setDownloadJob(data.job ?? { ...activeDownload, status: 'cancelled' });
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Could not cancel the download.');
    }
  };

  const existing = items.filter((item) => item.exists);
  const dropPhase: BoxGulpPhase = gulping ? 'gulp' : dragging ? 'hover' : 'idle';
  const addButton = (
    <button
      type="button"
      onClick={pickFile}
      disabled={picking}
      className="accent-fill flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[10px] font-semibold transition disabled:cursor-default disabled:opacity-60"
    >
      {picking ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
      Add file
    </button>
  );

  return (
    <div className="flex h-[430px] flex-col gap-3">
      <form onSubmit={startDownload} className="flex shrink-0 flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={downloadUrl}
            onChange={(event) => {
              setDownloadUrl(event.target.value);
              if (downloadError) setDownloadError(null);
              if (
                downloadJob &&
                downloadJob.status !== 'queued' &&
                downloadJob.status !== 'downloading'
              ) {
                setDownloadJob(null);
              }
            }}
            placeholder="Paste image, video, or file link..."
            aria-label="Download link"
            className="min-w-0 flex-1 rounded-lg border border-[var(--aether-line)] bg-transparent px-2.5 py-1.5 text-[10px] text-[var(--aether-text-1)] outline-none placeholder:text-[var(--aether-text-3)] focus:border-[var(--aether-accent)]/60"
          />
          <select
            value={downloadFormat}
            onChange={(event) => setDownloadFormat(event.target.value as DownloadFormat)}
            aria-label="Download format"
            className="shrink-0 rounded-lg border border-[var(--aether-line)] bg-[var(--aether-surface-2)] px-1.5 py-1.5 text-[10px] text-[var(--aether-text-1)] outline-none focus:border-[var(--aether-accent)]/60"
          >
            <option value="auto">Auto</option>
            <option value="video">MP4</option>
            <option value="audio">MP3</option>
          </select>
          <button
            type="submit"
            disabled={startingDownload || Boolean(activeJobId)}
            className="accent-fill flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold transition disabled:cursor-default disabled:opacity-60"
          >
            {startingDownload ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <Download size={11} />
            )}
            Download
          </button>
        </div>
        {activeDownload ? (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--aether-line)] px-2.5 py-1.5">
            <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--aether-surface-3)]">
              <div
                className="h-full rounded-full bg-[var(--aether-accent)] transition-[width] duration-200"
                style={{ width: `${downloadPct}%` }}
              />
            </div>
            <span className="shrink-0 font-mono text-[9px] text-[var(--aether-text-2)]">
              {downloadPct}%
            </span>
            <button
              type="button"
              onClick={() => void cancelDownload()}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[9px] text-[var(--aether-text-3)] transition hover:bg-[var(--aether-fill-2)] hover:text-[var(--aether-text-1)]"
            >
              Cancel
            </button>
          </div>
        ) : null}
        {downloadError || downloadJob?.status === 'error' ? (
          <p className="text-[9.5px] text-[var(--aether-danger)]">
            {downloadError || downloadJob?.error || 'Download failed.'}
          </p>
        ) : null}
        {downloadJob?.status === 'cancelled' ? (
          <p className="text-[9.5px] text-[var(--aether-text-3)]">Download cancelled.</p>
        ) : null}
      </form>

      <div className="flex shrink-0 items-center justify-between gap-2">
        <p className="text-[10px] text-[var(--aether-text-3)]">
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </p>
        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Shelf view"
            className="flex items-center gap-0.5 rounded-lg border border-[var(--aether-line)] p-0.5"
          >
            <button
              type="button"
              title="Grid view"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => changeViewMode('grid')}
              className={`flex h-6 w-6 items-center justify-center rounded-md transition ${
                viewMode === 'grid'
                  ? 'bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                  : 'text-[var(--aether-text-3)] hover:text-[var(--aether-text-1)]'
              }`}
            >
              <LayoutGrid size={12} />
            </button>
            <button
              type="button"
              title="List view"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => changeViewMode('list')}
              className={`flex h-6 w-6 items-center justify-center rounded-md transition ${
                viewMode === 'list'
                  ? 'bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                  : 'text-[var(--aether-text-3)] hover:text-[var(--aether-text-1)]'
              }`}
            >
              <List size={12} />
            </button>
          </div>
          {existing.length > 1 ? (
            <button
              type="button"
              onClick={() => copyFiles(existing.map((item) => item.path), 'all')}
              disabled={pending !== null}
              className="flex items-center gap-1 rounded-lg border border-[var(--aether-line)] px-2.5 py-1.5 text-[10px] font-medium text-[var(--aether-text-2)] transition hover:bg-[var(--aether-fill-2)] hover:text-[var(--aether-text-1)] disabled:cursor-default disabled:opacity-40"
            >
              {copied === 'all' ? <Check size={11} /> : <ClipboardCopy size={11} />}
              Copy all
            </button>
          ) : null}
          {items.length > 0 ? (
            <button
              type="button"
              onClick={clearAll}
              disabled={pending !== null}
              className="flex items-center gap-1 rounded-lg border border-[var(--aether-line)] px-2.5 py-1.5 text-[10px] font-medium text-[var(--aether-text-3)] transition hover:bg-[var(--aether-fill-2)] hover:text-[var(--aether-danger)] disabled:cursor-default disabled:opacity-40"
            >
              <Trash2 size={11} />
              Clear all
            </button>
          ) : null}
        </div>
      </div>

      <form onSubmit={addFromInput} className="flex shrink-0 items-center gap-1.5">
        <input
          type="text"
          value={pathInput}
          onChange={(event) => {
            setPathInput(event.target.value);
            if (error) setError(null);
          }}
          placeholder="Paste file path..."
          aria-label="File path to add"
          className="min-w-0 flex-1 rounded-lg border border-[var(--aether-line)] bg-transparent px-2.5 py-1.5 text-[10px] text-[var(--aether-text-1)] outline-none placeholder:text-[var(--aether-text-3)] focus:border-[var(--aether-accent)]/60"
        />
        <button
          type="submit"
          disabled={addingPath}
          className="accent-fill flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold transition disabled:cursor-default disabled:opacity-60"
        >
          {addingPath ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
          Add
        </button>
      </form>

      {items.length === 0 ? (
        <div
          className={`aether-panel flex min-h-0 flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-8 text-center transition ${
            dragging
              ? 'border-[var(--aether-accent)]/60 bg-[var(--aether-accent)]/5'
              : 'border-[var(--aether-line)]'
          }`}
        >
          <span className="grid h-11 w-11 place-items-center rounded-2xl border border-[var(--aether-line)] text-[var(--aether-text-3)]">
            {dropPhase !== 'idle' ? (
              <BoxGulpAnimation size={44} phase={dropPhase} />
            ) : (
              <Inbox size={20} />
            )}
          </span>
          <div>
            <p className="text-[12px] font-semibold text-[var(--aether-text-1)]">
              Drop files here or click Add
            </p>
            <p className="mt-0.5 text-[10px] text-[var(--aether-text-3)]">
              References only · manual cleanup
            </p>
          </div>
          {addButton}
        </div>
      ) : (
        <>
          <div
            className={`relative flex shrink-0 items-center justify-between gap-2 rounded-xl border border-dashed px-3 py-2 transition ${
              dropPhase !== 'idle'
                ? 'border-[var(--aether-accent)]/60 bg-[var(--aether-accent)]/5'
                : 'border-[var(--aether-line)]'
            }`}
          >
            <span className="truncate text-[10px] text-[var(--aether-text-3)]">
              {gulping
                ? 'Added to the shelf'
                : dragging
                  ? 'Release to add to the shelf'
                  : 'Drop files here to add more'}
            </span>
            {dropPhase !== 'idle' ? (
              <BoxGulpAnimation
                size={44}
                phase={dropPhase}
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
              />
            ) : null}
            {addButton}
          </div>

          <div
            className={`aether-panel min-h-0 flex-1 overflow-y-auto rounded-2xl border border-[var(--aether-line-soft)] ${
              viewMode === 'grid' ? 'grid grid-cols-2 content-start gap-2.5 p-2 sm:grid-cols-3' : 'p-1.5'
            }`}
          >
            {items.map((item) => {
              const Icon = item.is_dir ? Folder : FileIcon;
              const busy = pending === item.id;
              const hasThumb = Boolean(item.thumbnail_url) && !failedThumbs[item.id];
              const actionSize = viewMode === 'grid' ? 12 : 13;
              const actionClass = viewMode === 'grid' ? GRID_ACTION_BUTTON : ICON_BUTTON;
              const missingBadge = item.exists ? null : (
                <span
                  className="rounded px-1 py-px text-[8.5px] font-semibold uppercase tracking-wide"
                  style={{
                    color: 'var(--aether-danger)',
                    background: 'var(--aether-danger-soft)',
                  }}
                >
                  Missing
                </span>
              );
              const downloadedBadge = item.downloaded ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--aether-accent)]/40 bg-[var(--aether-accent)]/10 px-1.5 py-[1px] text-[8px] font-medium leading-none text-[var(--aether-accent-text)]">
                  <Download size={8} />
                  Downloaded
                </span>
              ) : null;
              const actions = (
                <>
                  {onAskFile && !item.is_dir ? (
                    <button
                      type="button"
                      title="Ask AI about this file"
                      aria-label={`Ask AI about ${item.name}`}
                      onClick={() => onAskFile(item.path)}
                      disabled={!item.exists || busy}
                      className={actionClass}
                    >
                      <Sparkles size={actionSize} className="text-[var(--aether-accent-text)]" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    title="Copy file"
                    aria-label={`Copy ${item.name}`}
                    onClick={() => copyFiles([item.path], item.id)}
                    disabled={!item.exists || busy}
                    className={actionClass}
                  >
                    {copied === item.id ? (
                      <Check size={actionSize} className="text-[var(--aether-accent-text)]" />
                    ) : (
                      <ClipboardCopy size={actionSize} />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Reveal in Explorer"
                    aria-label={`Reveal ${item.name} in Explorer`}
                    onClick={() => reveal(item)}
                    disabled={!item.exists || busy}
                    className={actionClass}
                  >
                    <Search size={actionSize} />
                  </button>
                  <button
                    type="button"
                    title="Remove from shelf"
                    aria-label={`Remove ${item.name} from the shelf`}
                    onClick={() => remove(item.id)}
                    disabled={busy}
                    className={actionClass}
                  >
                    {busy ? (
                      <Loader2 size={actionSize} className="animate-spin" />
                    ) : (
                      <X size={actionSize} />
                    )}
                  </button>
                </>
              );
              const startNativeDrag = (event: React.PointerEvent<HTMLDivElement>) => {
                if (!item.exists || event.button !== 0) return;
                if ((event.target as HTMLElement | null)?.closest('button, a, input')) return;
                const startX = event.clientX;
                const startY = event.clientY;
                let launched = false;

                const onMove = (move: PointerEvent) => {
                  if (launched) return;
                  const dist = Math.hypot(move.clientX - startX, move.clientY - startY);
                  if (dist < 6) return;
                  launched = true;
                  cleanup();
                  // Collapse the overlay first so the drop target underneath is exposed.
                  window.dispatchEvent(new Event('aether:collapse-overlay'));
                  void invoke('start_shelf_drag', { path: item.path }).catch(() => {
                    setError('Could not start dragging that file.');
                  });
                };

                const cleanup = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', cleanup);
                  window.removeEventListener('pointercancel', cleanup);
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', cleanup);
                window.addEventListener('pointercancel', cleanup);
              };

              const dragProps = isTauri()
                ? {
                    onPointerDown: startNativeDrag,
                  }
                : {
                    draggable: true,
                    onDragStart: (event: React.DragEvent<HTMLDivElement>) => {
                      event.dataTransfer.setData('text/plain', item.path);
                      event.dataTransfer.setData('text/uri-list', toFileUri(item.path));
                      event.dataTransfer.effectAllowed = 'copy' as const;
                    },
                  };

              if (viewMode === 'grid') {
                return (
                  <div
                    key={item.id}
                    {...dragProps}
                    title={item.exists ? 'Drag out to drop anywhere' : item.name}
                    className="group relative flex min-w-0 cursor-grab select-none flex-col gap-1 rounded-xl border border-[var(--aether-line-soft)] p-1.5 transition hover:border-[var(--aether-line)] hover:bg-[var(--aether-fill)] active:cursor-grabbing"
                  >
                    <div className="relative h-24 w-full overflow-hidden rounded-lg border border-[var(--aether-line)] bg-[var(--aether-fill)]">
                      {hasThumb ? (
                        <img
                          src={item.thumbnail_url ?? undefined}
                          loading="lazy"
                          alt=""
                          draggable={false}
                          onError={() =>
                            setFailedThumbs((prev) => ({ ...prev, [item.id]: true }))
                          }
                          className="pointer-events-none h-full w-full object-cover"
                        />
                      ) : (
                        <div className="grid h-full w-full place-items-center">
                          <Icon size={30} className="text-[var(--aether-text-3)]" />
                        </div>
                      )}
                      {missingBadge ? (
                        <span className="absolute top-1 left-1">{missingBadge}</span>
                      ) : null}
                      <div
                        className={`absolute top-1 right-1 flex items-center gap-0.5 rounded-lg border border-[var(--aether-line)] bg-[var(--aether-surface-2)]/95 p-0.5 shadow-sm backdrop-blur transition group-focus-within:opacity-100 group-hover:opacity-100 ${
                          busy || copied === item.id ? 'opacity-100' : 'opacity-0'
                        }`}
                      >
                        {actions}
                      </div>
                    </div>
                    <div className="min-w-0 px-0.5">
                      <p
                        title={item.name}
                        className="truncate text-[10.5px] text-[var(--aether-text-1)]"
                      >
                        {item.name}
                      </p>
                      <p className="flex flex-wrap items-center gap-1.5 text-[9px] text-[var(--aether-text-3)]">
                        <span>{item.is_dir ? 'Folder' : formatSize(item.size)}</span>
                        {downloadedBadge}
                      </p>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={item.id}
                  {...dragProps}
                  title={item.exists ? 'Drag out to drop anywhere' : item.name}
                  className="group flex cursor-grab select-none items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-[var(--aether-fill)] active:cursor-grabbing"
                >
                  {hasThumb ? (
                    <img
                      src={item.thumbnail_url ?? undefined}
                      loading="lazy"
                      alt=""
                      draggable={false}
                      onError={() =>
                        setFailedThumbs((prev) => ({ ...prev, [item.id]: true }))
                      }
                      className="pointer-events-none h-12 w-12 shrink-0 rounded-lg border border-[var(--aether-line)] object-cover"
                    />
                  ) : (
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-[var(--aether-line-soft)] bg-[var(--aether-fill)]">
                      <Icon size={20} className="text-[var(--aether-text-3)]" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] text-[var(--aether-text-1)]">
                      {item.name}
                    </p>
                    <p className="flex flex-wrap items-center gap-1.5 text-[9px] text-[var(--aether-text-3)]">
                      <span>{item.is_dir ? 'Folder' : formatSize(item.size)}</span>
                      {missingBadge}
                      {downloadedBadge}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">{actions}</div>
                </div>
              );
            })}
          </div>

          <p className="shrink-0 text-[9px] text-[var(--aether-text-3)]">
            References only · manual cleanup
          </p>
        </>
      )}

      {error ? (
        <p className="shrink-0 text-[9.5px] text-[var(--aether-danger)]">{error}</p>
      ) : null}
    </div>
  );
};