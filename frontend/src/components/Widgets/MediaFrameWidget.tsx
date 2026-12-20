import React, { useCallback, useState } from 'react';
import { Expand, ImagePlus, Shrink } from 'lucide-react';
import type { WidgetAppearanceOverrides } from '../../widgets/types';

const API_BASE = 'http://127.0.0.1:8765';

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
  };
}

interface MediaFrameWidgetProps {
  url?: string;
  mediaType?: 'image' | 'video';
  fit?: 'cover' | 'contain';
  /** Centers hover controls away from clipped corners on shaped frames. */
  insetControls?: boolean;
  onUpdateAppearance: (patch: WidgetAppearanceOverrides) => void;
}

/**
 * A frame that shows one image or one looping muted video, edge to edge.
 *
 * The window is a pure renderer, so picking a file reports the new appearance
 * back to the main window rather than storing anything locally.
 */
export const MediaFrameWidget: React.FC<MediaFrameWidgetProps> = ({
  url,
  mediaType = 'image',
  fit = 'cover',
  insetControls = false,
  onUpdateAppearance,
}) => {
  const [hovered, setHovered] = useState(false);
  // Remember which URL failed instead of resetting a flag in an effect, so a
  // new URL gets a fresh attempt without an extra render.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const choose = useCallback(() => {
    void pickWidgetMedia().then((picked) => {
      const patch = widgetMediaPatch(picked);
      if (patch) onUpdateAppearance(patch);
    });
  }, [onUpdateAppearance]);

  const toggleFit = useCallback(() => {
    onUpdateAppearance({ widget_media_fit: fit === 'cover' ? 'contain' : 'cover' });
  }, [fit, onUpdateAppearance]);

  const hasMedia = Boolean(url) && failedUrl !== url;
  const objectFit = fit === 'contain' ? 'object-contain' : 'object-cover';
  const actionClass =
    'flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/70';

  return (
    <div
      className="relative h-full w-full overflow-hidden"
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
            className={`pointer-events-none h-full w-full ${objectFit}`}
          />
        ) : (
          <img
            key={url}
            src={url}
            alt=""
            draggable={false}
            onError={() => setFailedUrl(url ?? null)}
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

      {hasMedia ? (
        <div
          className={`absolute z-20 flex items-center gap-1 transition-opacity duration-150 ${
            insetControls ? 'bottom-3 left-1/2 -translate-x-1/2' : 'bottom-1.5 right-1.5'
          } ${hovered ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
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
        </div>
      ) : null}
    </div>
  );
};