import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Expand, ImagePlus, Move, RotateCcw, Shrink } from 'lucide-react';
import {
  mediaFrameMaskCss,
  type MediaFrameShape,
} from '../../widgets/mediaFrameShapes';
import type { WidgetAppearanceOverrides } from '../../widgets/types';

const API_BASE = 'http://127.0.0.1:8765';

function clampPct(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

export interface PickedWidgetMedia {
  /** Token-scoped URL the daemon serves the file on. */
  url: string;
  mediaType: 'image' | 'video';
  name: string;
}

/**
 * Opens the native picker through the daemon and returns the token URL.
 *
 * The webview never receives the real path: the daemon keeps the token -> path
 * map, so no filesystem scope or disabled origin security is needed.
 */
export async function pickWidgetMedia(): Promise<PickedWidgetMedia | null> {
  try {
    const response = await fetch(`${API_BASE}/api/system/widget-media/pick`, {
      method: 'POST',
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data?.cancelled || typeof data?.url !== 'string' || !data.url) return null;
    return {
      url: data.url,
      mediaType: data.media_type === 'video' ? 'video' : 'image',
      name: typeof data.name === 'string' ? data.name : '',
    };
  } catch (err) {
    console.error('Widget media picker failed:', err);
    return null;
  }
}

/** The appearance patch a picked file maps to, or null when cancelled. */
export function widgetMediaPatch(
  picked: PickedWidgetMedia | null
): WidgetAppearanceOverrides | null {
  if (!picked) return null;
  return {
    widget_media_url: picked.url,
    widget_media_type: picked.mediaType,
    widget_media_name: picked.name,
    widget_media_pos_x: 50,
    widget_media_pos_y: 50,
  };
}

interface MediaFrameWidgetProps {
  url?: string;
  mediaType?: 'image' | 'video';
  fit?: 'cover' | 'contain';
  posX?: number;
  posY?: number;
  shape?: MediaFrameShape;
  radius?: number;
  /** Centers hover controls away from clipped corners on shaped frames. */
  insetControls?: boolean;
  onUpdateAppearance: (patch: WidgetAppearanceOverrides) => void;
}

/**
 * A frame that shows one image or one looping muted video, edge to edge.
 *
 * The window is a pure renderer, so picking a file or repositioning reports the
 * new appearance back to the main window rather than storing anything locally.
 */
export const MediaFrameWidget: React.FC<MediaFrameWidgetProps> = ({
  url,
  mediaType = 'image',
  fit = 'cover',
  posX = 50,
  posY = 50,
  shape = 'rounded',
  radius = 16,
  insetControls = false,
  onUpdateAppearance,
}) => {
  const [hovered, setHovered] = useState(false);
  const [repositioning, setRepositioning] = useState(false);
  const [draftPos, setDraftPos] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Remember which URL failed instead of resetting a flag in an effect, so a
  // new URL gets a fresh attempt without an extra render.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const activeX = draftPos?.x ?? posX;
  const activeY = draftPos?.y ?? posY;

  useEffect(() => {
    if (!repositioning) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRepositioning(false);
        setDraftPos(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [repositioning]);

  const choose = useCallback(() => {
    setRepositioning(false);
    setDraftPos(null);
    void pickWidgetMedia().then((picked) => {
      const patch = widgetMediaPatch(picked);
      if (patch) onUpdateAppearance(patch);
    });
  }, [onUpdateAppearance]);

  const toggleFit = useCallback(() => {
    onUpdateAppearance({ widget_media_fit: fit === 'cover' ? 'contain' : 'cover' });
  }, [fit, onUpdateAppearance]);

  const resetPosition = useCallback(() => {
    setDraftPos(null);
    onUpdateAppearance({ widget_media_pos_x: 50, widget_media_pos_y: 50 });
  }, [onUpdateAppearance]);

  const onPanStart = useCallback(
    (event: React.PointerEvent) => {
      if (!repositioning || event.button !== 0) return;
      if ((event.target as HTMLElement | null)?.closest('button')) return;
      // Stop the native window drag handler in WidgetFrame from taking over.
      event.stopPropagation();
      event.preventDefault();

      const rect = containerRef.current?.getBoundingClientRect();
      const scaleW = Math.max(120, rect?.width ?? 240);
      const scaleH = Math.max(120, rect?.height ?? 240);
      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const startX = activeX;
      const startY = activeY;
      let latest = { x: startX, y: startY };

      const onMove = (move: PointerEvent) => {
        // Natural photo panning: dragging right shifts focus left so the image follows the cursor.
        const dxPct = ((move.clientX - startClientX) / scaleW) * 100;
        const dyPct = ((move.clientY - startClientY) / scaleH) * 100;
        latest = {
          x: clampPct(startX - dxPct),
          y: clampPct(startY - dyPct),
        };
        setDraftPos(latest);
      };

      const onEnd = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
        setDraftPos(null);
        onUpdateAppearance({
          widget_media_pos_x: latest.x,
          widget_media_pos_y: latest.y,
        });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [repositioning, activeX, activeY, onUpdateAppearance]
  );

  const hasMedia = Boolean(url) && failedUrl !== url;
  const objectFit = fit === 'contain' ? 'object-contain' : 'object-cover';
  // Apply the mask/radius directly onto the `<video>` / `<img>` wrapper as well
  // so hardware-accelerated video overlays clip identically in every shape.
  const mediaClipStyle: React.CSSProperties = {
    ...mediaFrameMaskCss(shape, radius),
    objectPosition: `${activeX}% ${activeY}%`,
  };
  const actionClass =
    'flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/70';

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden ${
        repositioning ? 'cursor-move' : ''
      }`}
      style={{ isolation: 'isolate' }}
      onPointerDown={onPanStart}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {hasMedia ? (
        mediaType === 'video' ? (
          <video
            key={url}
            src={url}
            autoPlay
            loop
            muted
            playsInline
            onError={() => setFailedUrl(url ?? null)}
            style={mediaClipStyle}
            className={`pointer-events-none h-full w-full ${objectFit}`}
          />
        ) : (
          <img
            key={url}
            src={url}
            alt=""
            draggable={false}
            onError={() => setFailedUrl(url ?? null)}
            style={mediaClipStyle}
            className={`pointer-events-none h-full w-full ${objectFit}`}
          />
        )
      ) : (
        <button
          type="button"
          onClick={choose}
          title="Choose an image or video for this frame"
          className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[var(--aether-text-3)] transition hover:text-[var(--aether-text-1)]"
        >
          <ImagePlus size={18} />
          <span className="text-[9px] font-medium">Add image or video</span>
        </button>
      )}

      {hasMedia && repositioning ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/15">
          <span className="rounded-full bg-black/60 px-2.5 py-1 text-[9.5px] font-medium text-white backdrop-blur-sm">
            Drag to position
          </span>
        </div>
      ) : null}

      {hasMedia ? (
        <div
          className={`absolute z-20 flex items-center gap-1 transition-opacity duration-150 ${
            insetControls ? 'bottom-3 left-1/2 -translate-x-1/2' : 'bottom-1.5 right-1.5'
          } ${hovered || repositioning ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          {repositioning ? (
            <>
              <button
                type="button"
                onClick={resetPosition}
                aria-label="Center media"
                title="Reset to center (50% / 50%)"
                className={actionClass}
              >
                <RotateCcw size={12} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepositioning(false);
                  setDraftPos(null);
                }}
                aria-label="Done positioning"
                title="Done positioning"
                className="flex h-6 items-center gap-1 rounded-full bg-[var(--aether-accent)] px-2 text-[9.5px] font-medium text-white shadow-sm transition hover:brightness-110"
              >
                <Check size={11} />
                Done
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setRepositioning(true)}
                aria-label="Reposition media"
                title="Drag image or video to adjust position"
                className={actionClass}
              >
                <Move size={12} />
              </button>
              <button
                type="button"
                onClick={toggleFit}
                aria-label={fit === 'cover' ? 'Fit whole media' : 'Fill the frame'}
                title={fit === 'cover' ? 'Show the whole media' : 'Fill the frame'}
                className={actionClass}
              >
                {fit === 'cover' ? <Shrink size={12} /> : <Expand size={12} />}
              </button>
              <button
                type="button"
                onClick={choose}
                aria-label="Change media"
                title="Change image or video"
                className={actionClass}
              >
                <ImagePlus size={12} />
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
};