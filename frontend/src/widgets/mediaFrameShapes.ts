import type React from 'react';

/**
 * Dimension presets and Material-inspired shapes for the Media frame widget.
 *
 * Organic silhouettes use normalized `[0, 1]` `objectBoundingBox` SVG paths so
 * one definition clips the native card cleanly at any dimension.
 */

export type MediaFrameSize =
  | 'landscape'
  | 'square'
  | 'portrait'
  | 'wide'
  | 'large'
  | 'custom';

export const MEDIA_FRAME_MIN_SIZE = 80;
export const MEDIA_FRAME_MAX_WIDTH = 960;
export const MEDIA_FRAME_MAX_HEIGHT = 720;

export function clampFrameWidth(value: unknown, fallback = 320): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(MEDIA_FRAME_MIN_SIZE, Math.min(MEDIA_FRAME_MAX_WIDTH, n)));
}

export function clampFrameHeight(value: unknown, fallback = 220): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(MEDIA_FRAME_MIN_SIZE, Math.min(MEDIA_FRAME_MAX_HEIGHT, n)));
}

export type MediaFrameShape =
  | 'rounded'
  | 'circle'
  | 'squircle'
  | 'pill'
  | 'arch'
  | 'clover'
  | 'scallop'
  | 'flower';

export interface MediaFrameSizeOption {
  id: MediaFrameSize;
  label: string;
  width: number;
  height: number;
}

/** Default (`landscape`) plus 4 additional dimensions. */
export const MEDIA_FRAME_SIZES: MediaFrameSizeOption[] = [
  { id: 'landscape', label: 'Landscape', width: 320, height: 220 },
  { id: 'square', label: 'Square', width: 240, height: 240 },
  { id: 'portrait', label: 'Portrait', width: 220, height: 320 },
  { id: 'wide', label: 'Wide', width: 420, height: 180 },
  { id: 'large', label: 'Large', width: 360, height: 360 },
];

export const MEDIA_FRAME_SIZE_MAP: Record<
  Exclude<MediaFrameSize, 'custom'>,
  { width: number; height: number }
> = {
  landscape: { width: 320, height: 220 },
  square: { width: 240, height: 240 },
  portrait: { width: 220, height: 320 },
  wide: { width: 420, height: 180 },
  large: { width: 360, height: 360 },
};

export interface MediaFrameShapeOption {
  id: MediaFrameShape;
  label: string;
  /** True when the shape uses an SVG `objectBoundingBox` clip path. */
  usesClipPath: boolean;
}

export const MEDIA_FRAME_SHAPES: MediaFrameShapeOption[] = [
  { id: 'rounded', label: 'Rounded', usesClipPath: false },
  { id: 'circle', label: 'Circle', usesClipPath: false },
  { id: 'squircle', label: 'Squircle', usesClipPath: true },
  { id: 'pill', label: 'Pill', usesClipPath: false },
  { id: 'arch', label: 'Arch', usesClipPath: false },
  { id: 'clover', label: 'Clover', usesClipPath: true },
  { id: 'scallop', label: 'Cookie', usesClipPath: true },
  { id: 'flower', label: 'Flower', usesClipPath: true },
];

export const MEDIA_FRAME_SHAPE_IDS = MEDIA_FRAME_SHAPES.map((s) => s.id);
export const MEDIA_FRAME_SIZE_IDS: MediaFrameSize[] = [
  ...MEDIA_FRAME_SIZES.map((s) => s.id),
  'custom',
];

export function isMediaFrameSize(value: unknown): value is MediaFrameSize {
  return (
    typeof value === 'string' &&
    (MEDIA_FRAME_SIZE_IDS as string[]).includes(value)
  );
}

export function isMediaFrameShape(value: unknown): value is MediaFrameShape {
  return (
    typeof value === 'string' &&
    (MEDIA_FRAME_SHAPE_IDS as string[]).includes(value)
  );
}

/** Normalized `[0, 1]` SVG path strings for Google Material 3-style shapes. */
export const MEDIA_FRAME_SVG_PATHS: Partial<Record<MediaFrameShape, string>> = {
  squircle:
    'M 0.9940 0.5000 L 0.9935 0.6348 L 0.9920 0.6873 L 0.9895 0.7269 L 0.9859 0.7595 L 0.9813 0.7877 L 0.9757 0.8127 L 0.9690 0.8350 L 0.9613 0.8551 L 0.9524 0.8734 L 0.9424 0.8900 L 0.9313 0.9051 L 0.9188 0.9188 L 0.9051 0.9313 L 0.8900 0.9424 L 0.8734 0.9524 L 0.8551 0.9613 L 0.8350 0.9690 L 0.8127 0.9757 L 0.7877 0.9813 L 0.7595 0.9859 L 0.7269 0.9895 L 0.6873 0.9920 L 0.6348 0.9935 L 0.5000 0.9940 L 0.3652 0.9935 L 0.3127 0.9920 L 0.2731 0.9895 L 0.2405 0.9859 L 0.2123 0.9813 L 0.1873 0.9757 L 0.1650 0.9690 L 0.1449 0.9613 L 0.1266 0.9524 L 0.1100 0.9424 L 0.0949 0.9313 L 0.0812 0.9188 L 0.0687 0.9051 L 0.0576 0.8900 L 0.0476 0.8734 L 0.0387 0.8551 L 0.0310 0.8350 L 0.0243 0.8127 L 0.0187 0.7877 L 0.0141 0.7595 L 0.0105 0.7269 L 0.0080 0.6873 L 0.0065 0.6348 L 0.0060 0.5000 L 0.0065 0.3652 L 0.0080 0.3127 L 0.0105 0.2731 L 0.0141 0.2405 L 0.0187 0.2123 L 0.0243 0.1873 L 0.0310 0.1650 L 0.0387 0.1449 L 0.0476 0.1266 L 0.0576 0.1100 L 0.0687 0.0949 L 0.0812 0.0812 L 0.0949 0.0687 L 0.1100 0.0576 L 0.1266 0.0476 L 0.1449 0.0387 L 0.1650 0.0310 L 0.1873 0.0243 L 0.2123 0.0187 L 0.2405 0.0141 L 0.2731 0.0105 L 0.3127 0.0080 L 0.3652 0.0065 L 0.5000 0.0060 L 0.6348 0.0065 L 0.6873 0.0080 L 0.7269 0.0105 L 0.7595 0.0141 L 0.7877 0.0187 L 0.8127 0.0243 L 0.8350 0.0310 L 0.8551 0.0387 L 0.8734 0.0476 L 0.8900 0.0576 L 0.9051 0.0687 L 0.9188 0.0812 L 0.9313 0.0949 L 0.9424 0.1100 L 0.9524 0.1266 L 0.9613 0.1449 L 0.9690 0.1650 L 0.9757 0.1873 L 0.9813 0.2123 L 0.9859 0.2405 L 0.9895 0.2731 L 0.9920 0.3127 L 0.9935 0.3652 Z',
  clover:
    'M 0.9027 0.5000 L 0.9057 0.5266 L 0.9141 0.5545 L 0.9271 0.5850 L 0.9430 0.6187 L 0.9598 0.6561 L 0.9754 0.6969 L 0.9874 0.7404 L 0.9940 0.7852 L 0.9935 0.8298 L 0.9850 0.8722 L 0.9680 0.9105 L 0.9429 0.9429 L 0.9105 0.9680 L 0.8722 0.9850 L 0.8298 0.9935 L 0.7852 0.9940 L 0.7404 0.9874 L 0.6969 0.9754 L 0.6561 0.9598 L 0.6187 0.9430 L 0.5850 0.9271 L 0.5545 0.9141 L 0.5266 0.9057 L 0.5000 0.9027 L 0.4734 0.9057 L 0.4455 0.9141 L 0.4150 0.9271 L 0.3813 0.9430 L 0.3439 0.9598 L 0.3031 0.9754 L 0.2596 0.9874 L 0.2148 0.9940 L 0.1702 0.9935 L 0.1278 0.9850 L 0.0895 0.9680 L 0.0571 0.9429 L 0.0320 0.9105 L 0.0150 0.8722 L 0.0065 0.8298 L 0.0060 0.7852 L 0.0126 0.7404 L 0.0246 0.6969 L 0.0402 0.6561 L 0.0570 0.6187 L 0.0729 0.5850 L 0.0859 0.5545 L 0.0943 0.5266 L 0.0973 0.5000 L 0.0943 0.4734 L 0.0859 0.4455 L 0.0729 0.4150 L 0.0570 0.3813 L 0.0402 0.3439 L 0.0246 0.3031 L 0.0126 0.2596 L 0.0060 0.2148 L 0.0065 0.1702 L 0.0150 0.1278 L 0.0320 0.0895 L 0.0571 0.0571 L 0.0895 0.0320 L 0.1278 0.0150 L 0.1702 0.0065 L 0.2148 0.0060 L 0.2596 0.0126 L 0.3031 0.0246 L 0.3439 0.0402 L 0.3813 0.0570 L 0.4150 0.0729 L 0.4455 0.0859 L 0.4734 0.0943 L 0.5000 0.0973 L 0.5266 0.0943 L 0.5545 0.0859 L 0.5850 0.0729 L 0.6187 0.0570 L 0.6561 0.0402 L 0.6969 0.0246 L 0.7404 0.0126 L 0.7852 0.0060 L 0.8298 0.0065 L 0.8722 0.0150 L 0.9105 0.0320 L 0.9429 0.0571 L 0.9680 0.0895 L 0.9850 0.1278 L 0.9935 0.1702 L 0.9940 0.2148 L 0.9874 0.2596 L 0.9754 0.3031 L 0.9598 0.3439 L 0.9430 0.3813 L 0.9271 0.4150 L 0.9141 0.4455 L 0.9057 0.4734 Z',
  scallop:
    'M 0.9940 0.5000 L 0.9893 0.5256 L 0.9761 0.5500 L 0.9563 0.5723 L 0.9332 0.5921 L 0.9101 0.6099 L 0.8902 0.6268 L 0.8757 0.6442 L 0.8677 0.6637 L 0.8656 0.6863 L 0.8677 0.7123 L 0.8714 0.7412 L 0.8738 0.7716 L 0.8720 0.8012 L 0.8641 0.8279 L 0.8493 0.8493 L 0.8279 0.8641 L 0.8012 0.8720 L 0.7716 0.8738 L 0.7412 0.8714 L 0.7123 0.8677 L 0.6863 0.8656 L 0.6637 0.8677 L 0.6442 0.8757 L 0.6268 0.8902 L 0.6099 0.9101 L 0.5921 0.9332 L 0.5723 0.9563 L 0.5500 0.9761 L 0.5256 0.9893 L 0.5000 0.9940 L 0.4744 0.9893 L 0.4500 0.9761 L 0.4277 0.9563 L 0.4079 0.9332 L 0.3901 0.9101 L 0.3732 0.8902 L 0.3558 0.8757 L 0.3363 0.8677 L 0.3137 0.8656 L 0.2877 0.8677 L 0.2588 0.8714 L 0.2284 0.8738 L 0.1988 0.8720 L 0.1721 0.8641 L 0.1507 0.8493 L 0.1359 0.8279 L 0.1280 0.8012 L 0.1262 0.7716 L 0.1286 0.7412 L 0.1323 0.7123 L 0.1344 0.6863 L 0.1323 0.6637 L 0.1243 0.6442 L 0.1098 0.6268 L 0.0899 0.6099 L 0.0668 0.5921 L 0.0437 0.5723 L 0.0239 0.5500 L 0.0107 0.5256 L 0.0060 0.5000 L 0.0107 0.4744 L 0.0239 0.4500 L 0.0437 0.4277 L 0.0668 0.4079 L 0.0899 0.3901 L 0.1098 0.3732 L 0.1243 0.3558 L 0.1323 0.3363 L 0.1344 0.3137 L 0.1323 0.2877 L 0.1286 0.2588 L 0.1262 0.2284 L 0.1280 0.1988 L 0.1359 0.1721 L 0.1507 0.1507 L 0.1721 0.1359 L 0.1988 0.1280 L 0.2284 0.1262 L 0.2588 0.1286 L 0.2877 0.1323 L 0.3137 0.1344 L 0.3363 0.1323 L 0.3558 0.1243 L 0.3732 0.1098 L 0.3901 0.0899 L 0.4079 0.0668 L 0.4277 0.0437 L 0.4500 0.0239 L 0.4744 0.0107 L 0.5000 0.0060 L 0.5256 0.0107 L 0.5500 0.0239 L 0.5723 0.0437 L 0.5921 0.0668 L 0.6099 0.0899 L 0.6268 0.1098 L 0.6442 0.1243 L 0.6637 0.1323 L 0.6863 0.1344 L 0.7123 0.1323 L 0.7412 0.1286 L 0.7716 0.1262 L 0.8012 0.1280 L 0.8279 0.1359 L 0.8493 0.1507 L 0.8641 0.1721 L 0.8720 0.1988 L 0.8738 0.2284 L 0.8714 0.2588 L 0.8677 0.2877 L 0.8656 0.3137 L 0.8677 0.3363 L 0.8757 0.3558 L 0.8902 0.3732 L 0.9101 0.3901 L 0.9332 0.4079 L 0.9563 0.4277 L 0.9761 0.4500 L 0.9893 0.4744 Z',
  flower:
    'M 0.8310 0.5000 L 0.8365 0.5221 L 0.8518 0.5463 L 0.8740 0.5744 L 0.8984 0.6068 L 0.9201 0.6426 L 0.9343 0.6799 L 0.9375 0.7157 L 0.9278 0.7470 L 0.9056 0.7710 L 0.8730 0.7862 L 0.8336 0.7925 L 0.7917 0.7917 L 0.7514 0.7867 L 0.7160 0.7815 L 0.6873 0.7804 L 0.6655 0.7866 L 0.6491 0.8024 L 0.6358 0.8278 L 0.6226 0.8611 L 0.6068 0.8984 L 0.5866 0.9352 L 0.5614 0.9661 L 0.5319 0.9868 L 0.5000 0.9940 L 0.4681 0.9868 L 0.4386 0.9661 L 0.4134 0.9352 L 0.3932 0.8984 L 0.3774 0.8611 L 0.3642 0.8278 L 0.3509 0.8024 L 0.3345 0.7866 L 0.3127 0.7804 L 0.2840 0.7815 L 0.2486 0.7867 L 0.2083 0.7917 L 0.1664 0.7925 L 0.1270 0.7862 L 0.0944 0.7710 L 0.0722 0.7470 L 0.0625 0.7157 L 0.0657 0.6799 L 0.0799 0.6426 L 0.1016 0.6068 L 0.1260 0.5744 L 0.1482 0.5463 L 0.1635 0.5221 L 0.1690 0.5000 L 0.1635 0.4779 L 0.1482 0.4537 L 0.1260 0.4256 L 0.1016 0.3932 L 0.0799 0.3574 L 0.0657 0.3201 L 0.0625 0.2843 L 0.0722 0.2530 L 0.0944 0.2290 L 0.1270 0.2138 L 0.1664 0.2075 L 0.2083 0.2083 L 0.2486 0.2133 L 0.2840 0.2185 L 0.3127 0.2196 L 0.3345 0.2134 L 0.3509 0.1976 L 0.3642 0.1722 L 0.3774 0.1389 L 0.3932 0.1016 L 0.4134 0.0648 L 0.4386 0.0339 L 0.4681 0.0132 L 0.5000 0.0060 L 0.5319 0.0132 L 0.5614 0.0339 L 0.5866 0.0648 L 0.6068 0.1016 L 0.6226 0.1389 L 0.6358 0.1722 L 0.6491 0.1976 L 0.6655 0.2134 L 0.6873 0.2196 L 0.7160 0.2185 L 0.7514 0.2133 L 0.7917 0.2083 L 0.8336 0.2075 L 0.8730 0.2138 L 0.9056 0.2290 L 0.9278 0.2530 L 0.9375 0.2843 L 0.9343 0.3201 L 0.9201 0.3574 L 0.8984 0.3932 L 0.8740 0.4256 L 0.8518 0.4537 L 0.8365 0.4779 Z',
};

/**
 * Builds a CSS `mask-image` SVG data URI for an organic shape so hardware-
 * accelerated `<video>` layers clip reliably with smooth anti-aliased edges
 * in Chromium/WebView2 (where `clip-path: url(#...)` is often ignored).
 */
export function shapeMaskUrl(shape: MediaFrameShape): string | null {
  const path = MEDIA_FRAME_SVG_PATHS[shape];
  if (!path) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="none"><path d="${path}" fill="black"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Inline border-radius / CSS mask style for a Media frame card & its media. */
export function mediaFrameShapeStyle(
  shape: MediaFrameShape,
  radius: number
): {
  borderRadius: string | number;
  maskImage?: string;
  isClipped: boolean;
  insetControls: boolean;
} {
  switch (shape) {
    case 'circle':
      return {
        borderRadius: '50%',
        isClipped: false,
        insetControls: true,
      };
    case 'pill':
      return {
        borderRadius: '9999px',
        isClipped: false,
        insetControls: true,
      };
    case 'arch':
      return {
        borderRadius: '9999px 9999px 28px 28px',
        isClipped: false,
        insetControls: true,
      };
    case 'squircle':
    case 'clover':
    case 'scallop':
    case 'flower': {
      const maskImage = shapeMaskUrl(shape);
      return {
        borderRadius: 0,
        maskImage: maskImage ?? undefined,
        isClipped: true,
        insetControls: true,
      };
    }
    case 'rounded':
    default:
      return {
        borderRadius: radius,
        isClipped: false,
        insetControls: false,
      };
  }
}

/** Helper CSSProperties that enforce clipping on `<video>` & `<img>` layers. */
export function mediaFrameMaskCss(
  shape: MediaFrameShape,
  radius: number
): React.CSSProperties {
  const info = mediaFrameShapeStyle(shape, radius);
  if (info.maskImage) {
    return {
      borderRadius: 0,
      maskImage: info.maskImage,
      WebkitMaskImage: info.maskImage,
      maskSize: '100% 100%',
      WebkitMaskSize: '100% 100%',
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskMode: 'alpha',
      transform: 'translateZ(0)',
    };
  }
  return {
    borderRadius: info.borderRadius,
    transform: 'translateZ(0)',
  };
}
