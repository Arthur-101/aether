/**
 * Shared contract for the desktop widgets.
 *
 * A widget lives in its own native window (see `src-tauri/src/widgets.rs`), so
 * types and event names have to stay in one place: the main window owns the
 * widget list and the widget windows only render what they are told.
 */

import type {
  AppearanceConfig,
  AudioOutputDevice,
  MediaSnapshot,
  TimeFormat,
  WidgetTheme,
} from '../types/ipc';
import {
  MEDIA_FRAME_SIZE_MAP,
  clampFrameHeight,
  clampFrameWidth,
  type MediaFrameShape,
  type MediaFrameSize,
} from './mediaFrameShapes';

export type WidgetKind = 'media' | 'clock' | 'date' | 'frame';

export const WIDGET_KINDS: WidgetKind[] = ['media', 'clock', 'date', 'frame'];

/**
 * How many copies of a kind may sit on the desktop at once. The frame is the
 * only kind that is useful more than once, so it gets four slots.
 */
export const MAX_WIDGET_INSTANCES: Record<WidgetKind, number> = {
  media: 1,
  clock: 1,
  date: 1,
  frame: 4,
};

export interface DesktopWidget {
  id: string;
  kind: WidgetKind;
  /** Top-left corner in logical (CSS) pixels, matching the window builder. */
  x: number;
  y: number;
  /**
   * `true` keeps the widget above every other window. `false` pins it to the
   * desktop, so the user's windows cover it and typing is never interrupted.
   */
  always_on_top: boolean;
  /**
   * Per-widget appearance overrides. Missing keys fall back to the shared
   * widget settings, so a widget only stores what the user changed.
   */
  appearance?: WidgetAppearanceOverrides;
}

/** The subset of appearance settings that can differ per widget. */
export interface WidgetAppearanceOverrides {
  widget_opacity?: number;
  widget_grain?: number;
  widget_pop?: number;
  widget_radius?: number;
  widget_text_color?: string;
  widget_clock_seconds?: boolean;
  widget_clock_daydate?: boolean;
  /** Card look shared by the media, clock, and date widgets. */
  widget_theme?: WidgetTheme;
  /** Token-scoped URL of the image or video pinned in a frame widget. */
  widget_media_url?: string;
  widget_media_type?: 'image' | 'video';
  /** File name shown in Settings; the URL alone is a random token. */
  widget_media_name?: string;
  /** `cover` fills the card, `contain` shows the whole file. */
  widget_media_fit?: 'cover' | 'contain';
  /** Focal point X (0-100%) for `object-position` inside a media frame. */
  widget_media_pos_x?: number;
  /** Focal point Y (0-100%) for `object-position` inside a media frame. */
  widget_media_pos_y?: number;
  /** Preset dimension (or `'custom'`) for a media frame widget. */
  widget_media_size?: MediaFrameSize;
  /** Custom width in logical (CSS) px when `widget_media_size === 'custom'`. */
  widget_media_width?: number;
  /** Custom height in logical (CSS) px when `widget_media_size === 'custom'`. */
  widget_media_height?: number;
  /** Frame silhouette (Google Material-style shapes for media frames). */
  widget_media_shape?: MediaFrameShape;
}

export interface WidgetSize {
  width: number;
  height: number;
}

/**
 * Default fixed content sizes per widget kind. Media frames can also choose
 * from `MEDIA_FRAME_SIZES` or `'custom'` via `widget_media_size`.
 */
export const WIDGET_SIZES: Record<WidgetKind, WidgetSize> = {
  media: { width: 360, height: 236 },
  clock: { width: 272, height: 128 },
  date: { width: 280, height: 320 },
  frame: { width: 320, height: 220 },
};

/** Effective logical (CSS) size of one placed widget instance. */
export function resolveWidgetSize(widget: Pick<DesktopWidget, 'kind' | 'appearance'>): WidgetSize {
  if (widget.kind === 'frame' && widget.appearance?.widget_media_size) {
    if (widget.appearance.widget_media_size === 'custom') {
      return {
        width: clampFrameWidth(widget.appearance.widget_media_width, WIDGET_SIZES.frame.width),
        height: clampFrameHeight(widget.appearance.widget_media_height, WIDGET_SIZES.frame.height),
      };
    }
    const preset = MEDIA_FRAME_SIZE_MAP[widget.appearance.widget_media_size];
    if (preset) return preset;
  }
  return WIDGET_SIZES[widget.kind];
}

/**
 * Physical pixels per logical (CSS) pixel on the display the widget lives on.
 *
 * Tauri's own `scaleFactor()` reports `1.0` on this machine while WebView2
 * paints at `1.12`, so the two disagree and a native window sized from the
 * builder comes out ~11% small. The device pixel ratio is the value the webview
 * actually renders with, so it is what converts the CSS layout used everywhere
 * else into the physical rectangle the window manager expects.
 */
export function deviceScale(): number {
  const ratio = window.devicePixelRatio || 1;
  return ratio > 0 ? ratio : 1;
}

export const WIDGET_LABELS: Record<WidgetKind, string> = {
  media: 'Media player',
  clock: 'Clock',
  date: 'Date',
  frame: 'Media frame',
};

export const WIDGET_DESCRIPTIONS: Record<WidgetKind, string> = {
  media: 'Now playing with transport controls',
  clock: 'Live time in the app time format',
  date: 'Day, date, and month',
  frame: 'Pinned image or looping video',
};

/**
 * `Media frame 2` when several widgets of a kind are placed, else the plain
 * label. Both widget lists number copies the same way.
 */
export function widgetInstanceLabel(
  widget: DesktopWidget,
  widgets: DesktopWidget[]
): string {
  const sameKind = widgets.filter((other) => other.kind === widget.kind);
  if (sameKind.length < 2) return WIDGET_LABELS[widget.kind];
  return `${WIDGET_LABELS[widget.kind]} ${sameKind.indexOf(widget) + 1}`;
}

/** Payload the main window broadcasts to every widget window. */
export interface WidgetStatePayload {
  appearance: AppearanceConfig;
  theme: 'light' | 'dark';
  timeFormat: TimeFormat;
  media: MediaSnapshot | null;
  /** The active output endpoint is shown in the media widget's header pill. */
  audioDevices: AudioOutputDevice[];
  /**
   * Current desktop wallpaper thumbnail as a data URI. The aura widget theme
   * tints itself from this when no media artwork is available.
   */
  wallpaper: string | null;
  widgets: DesktopWidget[];
}

/** Five smoothed wave levels plus the overall energy, sent while playing. */
export interface AudioLevelPayload {
  levels: number[];
  energy: number;
  playing: boolean;
}

/* Tauri event names. `aether://` keeps them apart from backend event types. */
export const WIDGET_STATE_EVENT = 'aether://widget-state';
export const WIDGET_STATE_REQUEST = 'aether://widget-state-request';
export const WIDGET_MOVED_EVENT = 'aether://widget-moved';
export const WIDGET_MEDIA_CONTROL_EVENT = 'aether://widget-media-control';
export const WIDGET_AUDIO_EVENT = 'aether://widget-audio';
export const WIDGET_PIN_EVENT = 'aether://widget-pin';
export const WIDGET_REMOVE_EVENT = 'aether://widget-remove';

export interface WidgetMoveMessage {
  id: string;
  x: number;
  y: number;
}

export interface WidgetPinMessage {
  id: string;
  always_on_top: boolean;
}

export interface WidgetIdMessage {
  id: string;
}
