import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';

/**
 * Native drops are webview-wide, so a tab that owns them (Shelf) claims the
 * event while it is mounted and Quick Chat ignores the same drop.
 */
let dropClaims = 0;

export function claimFileDrop(): () => void {
  dropClaims += 1;
  return () => {
    dropClaims = Math.max(0, dropClaims - 1);
  };
}

export interface TauriFileDropState {
  isDraggingFile: boolean;
  /** Timestamp of the last accepted drop, or 0 before the first one. */
  lastDropAt: number;
}

/**
 * Handles files dropped anywhere on the transparent overlay.
 * While the Radial Wheel owns a drag, its slice action is authoritative and
 * the native Tauri drop must not attach the file to Quick Chat as well.
 */
export function useTauriFileDrop(
  onFileDrop: (filePath: string) => void,
  wheelFile: string | null
): TauriFileDropState {
  const wheelOpen = useRef(false);
  const suppressUntil = useRef(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [lastDropAt, setLastDropAt] = useState(0);

  if (wheelFile) {
    wheelOpen.current = true;
  } else if (wheelOpen.current) {
    // WebSocket and native drop events can arrive in either order, so keep
    // suppressing Explorer drops briefly after the wheel closes. Matching the
    // exact path is unreliable (the wheel may hold a different path than the
    // one Windows reports), so any drop landing in this window is treated as
    // belonging to the wheel rather than leaking into Quick Chat.
    wheelOpen.current = false;
    suppressUntil.current = Date.now() + 1500;
  }

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    let unlisten: (() => void) | undefined;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setIsDraggingFile(true);
          return;
        }
        if (event.payload.type === 'leave') {
          setIsDraggingFile(false);
          return;
        }
        if (event.payload.type !== 'drop') return;

        setIsDraggingFile(false);
        if (dropClaims > 0) return;
        if (wheelOpen.current || Date.now() < suppressUntil.current) return;

        setLastDropAt(Date.now());
        event.payload.paths.forEach((filePath) => onFileDrop(filePath));
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch((error) => console.warn('Tauri file drop listener failed:', error));
    return () => unlisten?.();
  }, [onFileDrop]);

  return { isDraggingFile, lastDropAt };
}