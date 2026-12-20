import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { AppWindow, Monitor, RefreshCw, X } from 'lucide-react';
import type { CapturableWindow } from '../../types/ipc';

interface WindowPickerModalProps {
  windows: CapturableWindow[];
  onSelectWindow: (hwnd: number) => void;
  onSelectFullScreen: () => void;
  onClose: () => void;
  onRefresh: () => void;
}

// Each WINDOWS_LIST response is a fresh array; keying the list by identity
// remounts the selection so a refresh lands back on the top window.
const listIds = new WeakMap<CapturableWindow[], number>();
let nextListId = 0;
function listIdFor(windows: CapturableWindow[]): number {
  let id = listIds.get(windows);
  if (id === undefined) {
    id = ++nextListId;
    listIds.set(windows, id);
  }
  return id;
}

const rowClass = (selected: boolean) =>
  `flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition focus-visible:outline-none ${
    selected
      ? 'border-[var(--aether-line-strong)] bg-[var(--aether-fill-2)]'
      : 'border-transparent hover:bg-[var(--aether-fill)]'
  }`;

// Windows titles usually already end with the app name ("… - Visual Studio Code"),
// and UWP windows can leak their host process; hide the badge in those cases.
const HOST_APP_NAMES = new Set(['applicationframehost']);
function appBadge(appName: string | undefined, title: string): string {
  const label = (appName || '').replace(/\.exe$/i, '').trim();
  if (!label || HOST_APP_NAMES.has(label.toLowerCase())) return '';
  if (title.toLowerCase().includes(label.toLowerCase())) return '';
  return label;
}

const PickerBody: React.FC<WindowPickerModalProps> = ({
  windows,
  onSelectWindow,
  onSelectFullScreen,
  onClose,
  onRefresh,
}) => {
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowCount = windows.length + 1;
  const activeIndex = Math.min(selected, rowCount - 1);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        setSelected((current) => (Math.min(current, rowCount - 1) + 1) % rowCount);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        setSelected(
          (current) => (Math.min(current, rowCount - 1) - 1 + rowCount) % rowCount
        );
      } else if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (activeIndex === 0) {
          onSelectFullScreen();
        } else {
          onSelectWindow(windows[activeIndex - 1].hwnd);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [rowCount, activeIndex, windows, onSelectWindow, onSelectFullScreen, onClose]);

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-row-index="${activeIndex}"]`
    );
    row?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-[var(--aether-line-soft)] px-4 py-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--aether-fill)]">
          <AppWindow size={14} className="text-[var(--aether-text-2)]" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-[var(--aether-text-1)]">
            Window Screenshot
          </h3>
          <p className="text-[10px] text-[var(--aether-text-3)]">
            Pick a window to capture
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          title="Refresh window list"
          aria-label="Refresh window list"
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[var(--aether-line)] px-2 text-[10px] text-[var(--aether-text-2)] transition hover:border-[var(--aether-line-strong)] hover:text-[var(--aether-text-1)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--aether-line-strong)]"
        >
          <RefreshCw size={11} />
          Refresh
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Close"
          aria-label="Close window picker"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--aether-text-3)] transition hover:bg-[var(--aether-fill)] hover:text-[var(--aether-text-1)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--aether-line-strong)]"
        >
          <X size={14} />
        </button>
      </div>

      <div
        ref={listRef}
        role="listbox"
        aria-label="Windows"
        className="flex max-h-[360px] flex-col gap-1 overflow-y-auto px-2 py-2"
      >
        <button
          type="button"
          role="option"
          aria-selected={activeIndex === 0}
          data-row-index={0}
          onMouseEnter={() => setSelected(0)}
          onClick={onSelectFullScreen}
          className={rowClass(activeIndex === 0)}
        >
          <Monitor size={14} className="shrink-0 text-[var(--aether-text-3)]" />
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--aether-text-1)]">
            Full screen
          </span>
          <span className="shrink-0 text-[10px] text-[var(--aether-text-4)]">
            Entire display
          </span>
        </button>

        {windows.length === 0 ? (
          <div className="mx-1 mt-1 rounded-xl border border-dashed border-[var(--aether-line)] px-3 py-3 text-center text-[11px] text-[var(--aether-text-3)]">
            No capturable windows found. Refresh the list or capture the full screen.
          </div>
        ) : null}

        {windows.map((item, index) => {
          const rowIndex = index + 1;
          const isSelected = activeIndex === rowIndex;
          const badge = appBadge(item.app_name, item.title);
          return (
            <button
              key={`${item.hwnd}-${index}`}
              type="button"
              role="option"
              aria-selected={isSelected}
              data-row-index={rowIndex}
              onMouseEnter={() => setSelected(rowIndex)}
              onClick={() => onSelectWindow(item.hwnd)}
              className={rowClass(isSelected)}
            >
              <AppWindow
                size={14}
                className="shrink-0 text-[var(--aether-text-3)]"
              />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  {badge ? (
                    <span className="max-w-[130px] shrink-0 truncate rounded border border-[var(--aether-line-soft)] bg-[var(--aether-fill)] px-1.5 py-[1px] text-[9.5px] font-medium text-[var(--aether-text-2)]">
                      {badge}
                    </span>
                  ) : null}
                  <span
                    title={item.title}
                    className="min-w-0 truncate text-[11.5px] text-[var(--aether-text-1)]"
                  >
                    {item.title || 'Untitled window'}
                  </span>
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] text-[var(--aether-text-4)]">
                {item.width} × {item.height}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3 border-t border-[var(--aether-line-soft)] px-4 py-2 text-[9.5px] text-[var(--aether-text-3)]">
        <span className="flex items-center gap-1">
          <span className="font-mono text-[var(--aether-text-2)]">↑↓</span>
          choose
        </span>
        <span className="flex items-center gap-1">
          <span className="font-mono text-[var(--aether-text-2)]">↵</span>
          capture
        </span>
        <span className="ml-auto flex items-center gap-1">
          <span className="font-mono text-[var(--aether-text-2)]">esc</span>
          close
        </span>
      </div>
    </>
  );
};

export const WindowPickerModal: React.FC<WindowPickerModalProps> = (props) => {
  const { onClose } = props;
  return (
    <div
      data-aether-interactive
      className="aether-interactive fixed inset-0 z-[70] flex items-start justify-center bg-transparent pt-[14vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Window Screenshot"
        initial={{ opacity: 0, y: -6, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.13 }}
        className="glass-panel aether-grain flex max-h-[min(560px,calc(100vh-96px))] w-[min(520px,calc(100vw-40px))] flex-col overflow-hidden rounded-2xl border border-[var(--aether-line)] shadow-2xl"
      >
        <PickerBody key={listIdFor(props.windows)} {...props} />
      </motion.div>
    </div>
  );
};
