import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  Clock,
  Frame,
  ImagePlus,
  Layers,
  Music2,
  Palette,
  SlidersHorizontal,
} from 'lucide-react';
import type { AppearanceConfig, WidgetTheme } from '../../../types/ipc';
import { resolveAppearance } from '../../Island/appearance';
import {
  WIDGET_KINDS,
  widgetInstanceLabel,
  type DesktopWidget,
  type WidgetAppearanceOverrides,
  type WidgetKind,
} from '../../../widgets/types';
import {
  MEDIA_FRAME_MAX_HEIGHT,
  MEDIA_FRAME_MAX_WIDTH,
  MEDIA_FRAME_MIN_SIZE,
  MEDIA_FRAME_SHAPES,
  MEDIA_FRAME_SIZES,
  MEDIA_FRAME_SIZE_MAP,
  MEDIA_FRAME_SVG_PATHS,
  clampFrameHeight,
  clampFrameWidth,
  type MediaFrameShape,
} from '../../../widgets/mediaFrameShapes';
import {
  pickWidgetMedia,
  widgetMediaPatch,
} from '../../Widgets/MediaFrameWidget';
import {
  SettingsGroup,
  SettingsResetButton,
  SettingsToggleRow,
} from '../SettingsControls';
import {
  settingsCardClass,
  settingsChipClass,
  settingsHintClass,
  settingsLabelClass,
  settingsSecondaryButtonClass,
} from '../settingsStyles';
import { SurfaceSlider } from './SurfaceSliders';

interface WidgetSettingsProps {
  appearance: AppearanceConfig;
  onChange: (appearance: AppearanceConfig) => void;
  widgets: DesktopWidget[];
  onWidgetAppearanceChange: (id: string, patch: WidgetAppearanceOverrides) => void;
  onResetWidgetAppearance: (id: string) => void;
  onWidgetAlwaysOnTopChange: (id: string, value: boolean) => void;
}

const targetRowClass = (selected: boolean) =>
  `flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
    selected
      ? 'bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
      : 'text-[var(--aether-text-2)] hover:bg-[var(--aether-fill)] hover:text-[var(--aether-text-1)]'
  }`;

const KindIcon: React.FC<{ kind: DesktopWidget['kind']; size?: number }> = ({
  kind,
  size = 12,
}) => {
  if (kind === 'media') return <Music2 size={size} />;
  if (kind === 'clock') return <Clock size={size} />;
  if (kind === 'frame') return <Frame size={size} />;
  return <CalendarDays size={size} />;
};

const ThemeRow: React.FC<{
  label: string;
  hint: string;
  selected: boolean;
  onClick: () => void;
  preview: React.ReactNode;
}> = ({ label, hint, selected, onClick, preview }) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={`flex w-full items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition ${
      selected
        ? 'border-[var(--aether-accent)] bg-[var(--aether-fill)]'
        : 'border-[var(--aether-line)] bg-black/15 hover:border-[var(--aether-line-strong)]'
    }`}
  >
    <span aria-hidden className="shrink-0">
      {preview}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-[10.5px] font-medium text-[var(--aether-text-1)]">{label}</span>
      <span className="mt-0.5 block text-[9px] leading-snug text-[var(--aether-text-3)]">
        {hint}
      </span>
    </span>
    <span
      className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border ${
        selected
          ? 'border-[var(--aether-accent)]'
          : 'border-[var(--aether-line-strong)]'
      }`}
    >
      {selected ? (
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--aether-accent)]" />
      ) : null}
    </span>
  </button>
);

const DefaultThemePreview: React.FC<{ kind?: WidgetKind }> = ({ kind }) => {
  if (kind === 'clock') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-[var(--aether-line)] bg-[linear-gradient(145deg,rgba(32,32,36,0.95),rgba(18,18,22,0.95))]">
        <span className="absolute inset-x-0 top-1 text-center font-mono text-[9px] font-semibold leading-none text-[var(--aether-text-1)]">
          12:34
        </span>
        <span className="absolute left-1/2 top-3.5 h-0.5 w-5 -translate-x-1/2 rounded-full bg-[var(--aether-text-4)] opacity-70" />
      </span>
    );
  }
  if (kind === 'date') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-[var(--aether-line)] bg-[linear-gradient(145deg,rgba(32,32,36,0.95),rgba(18,18,22,0.95))]">
        <span className="absolute left-1 top-1 h-0.5 w-4 rounded-full bg-[var(--aether-text-3)] opacity-80" />
        <span className="absolute inset-x-1 bottom-1 grid grid-cols-4 gap-[2px]">
          {Array.from({ length: 8 }).map((_, index) => (
            <span
              key={index}
              className={`h-[3px] rounded-[1px] ${
                index === 5
                  ? 'bg-[var(--aether-accent)]'
                  : 'bg-[var(--aether-fill-3)]'
              }`}
            />
          ))}
        </span>
      </span>
    );
  }
  return (
    <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-[var(--aether-line)] bg-[linear-gradient(145deg,rgba(32,32,36,0.95),rgba(18,18,22,0.95))]">
      <span className="absolute left-1 top-1 h-2.5 w-2.5 rounded-[2px] bg-[var(--aether-fill-3)]" />
      <span className="absolute left-4 top-1.5 h-0.5 w-5 rounded-full bg-[var(--aether-text-3)] opacity-70" />
      <span className="absolute left-4 top-3 h-0.5 w-3.5 rounded-full bg-[var(--aether-text-4)] opacity-70" />
      <span className="absolute bottom-1 left-1 right-1 h-0.5 rounded-full bg-[var(--aether-fill-3)]">
        <span className="block h-full w-2/3 rounded-full bg-[var(--aether-accent)]" />
      </span>
    </span>
  );
};

const CozyThemePreview: React.FC<{ kind?: WidgetKind }> = ({ kind }) => {
  if (kind === 'clock') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-white/45 bg-[linear-gradient(135deg,#f7ddbd_0%,#edb9a6_38%,#cbaecb_68%,#9dbccd_100%)]">
        <span className="absolute inset-x-0 top-1 text-center font-mono text-[9px] font-semibold leading-none text-[#3a2a2c]">
          12:34
        </span>
        <span className="absolute left-1/2 top-3.5 h-1.5 w-5 -translate-x-1/2 rounded-full border border-white/40 bg-white/30" />
      </span>
    );
  }
  if (kind === 'date') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-white/45 bg-[linear-gradient(135deg,#f7ddbd_0%,#edb9a6_38%,#cbaecb_68%,#9dbccd_100%)]">
        <span className="absolute left-1 top-1 h-0.5 w-4 rounded-full bg-[#3a2a2c]/40" />
        <span className="absolute inset-x-1 bottom-1 grid grid-cols-4 gap-[2px]">
          {Array.from({ length: 8 }).map((_, index) => (
            <span
              key={index}
              className={`h-[3px] rounded-[1px] ${
                index === 5 ? 'bg-[var(--aether-accent)]' : 'bg-white/35'
              }`}
            />
          ))}
        </span>
      </span>
    );
  }
  return (
    <span className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md border border-white/45 bg-[linear-gradient(135deg,#f7ddbd_0%,#edb9a6_38%,#cbaecb_68%,#9dbccd_100%)]">
      <svg
        aria-hidden
        viewBox="0 0 30 20"
        className="absolute left-0 top-1/2 h-5 w-5 -translate-y-1/2 text-white/80"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
      >
        <path d="M-2 7 Q 2 3 6 7 T 14 7 T 22 7 T 30 7" />
        <path d="M-2 13 Q 2 17 6 13 T 14 13 T 22 13 T 30 13" opacity="0.6" />
      </svg>
      <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-[3px] bg-white/45 ring-1 ring-white/70" />
      <svg
        aria-hidden
        viewBox="0 0 30 20"
        className="absolute right-0 top-1/2 h-5 w-5 -translate-y-1/2 -scale-x-100 text-white/80"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
      >
        <path d="M-2 7 Q 2 3 6 7 T 14 7 T 22 7 T 30 7" />
        <path d="M-2 13 Q 2 17 6 13 T 14 13 T 22 13 T 30 13" opacity="0.6" />
      </svg>
    </span>
  );
};

/**
 * A tiny sheet of paper: ink rules, a printed numeral, and a halftone cover.
 * The preview only needs to communicate the print language, so it uses the
 * same palette as the real surface rather than theme tokens.
 */
const NewsprintThemePreview: React.FC<{ kind?: WidgetKind }> = ({ kind }) => {
  if (kind === 'clock') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden border border-[#1c1b18] bg-[#f4f1ea]">
        <span className="absolute inset-x-1 top-1 flex items-center justify-between font-serif text-[3.5px] font-semibold uppercase tracking-[0.12em] text-[#1c1b18]/70">
          <span>Local</span>
          <span className="font-mono tracking-normal">12H</span>
        </span>
        <span className="absolute inset-x-1 top-2.5 border-t border-[#1c1b18]/25 pt-[3px] text-center font-mono text-[9px] font-semibold leading-none text-[#1c1b18]">
          12:34
        </span>
        <span className="absolute inset-x-1 bottom-1 text-center font-serif text-[3.5px] leading-none text-[#1c1b18]/70">
          Saturday, 24 October
        </span>
      </span>
    );
  }
  if (kind === 'date') {
    return (
      <span className="relative block h-7 w-11 shrink-0 overflow-hidden border border-[#1c1b18] bg-[#f4f1ea]">
        <span className="absolute inset-x-1 top-1 flex items-center justify-between border-b border-[#1c1b18]/25 pb-[2px] font-serif text-[3.5px] uppercase tracking-[0.12em] text-[#1c1b18]/70">
          <span>The daily</span>
          <span className="font-mono tracking-normal">2026</span>
        </span>
        <span className="absolute left-1 top-[9px] font-serif text-[16px] font-semibold leading-none text-[#1c1b18]">
          24
        </span>
        <span className="absolute bottom-1 left-1 right-1 border-t border-[#1c1b18]/30 pt-[2px] font-serif text-[4px] uppercase tracking-[0.12em] text-[#1c1b18]/75">
          October
        </span>
      </span>
    );
  }
  return (
    <span className="relative block h-7 w-11 shrink-0 overflow-hidden border border-[#1c1b18] bg-[#f4f1ea]">
      <span
        className="absolute left-1 top-1 h-[11px] w-[11px] border border-[#1c1b18]/40 bg-[#1c1b18]/10"
        style={{
          backgroundImage:
            'radial-gradient(#1c1b18 0.35px, transparent 0.45px)',
          backgroundSize: '2px 2px',
        }}
      />
      <span className="absolute left-[15px] top-1 border-b border-[#1c1b18]/20 pb-[1px] font-serif text-[3.5px] font-semibold uppercase tracking-[0.12em] text-[#1c1b18]/70">
        Now playing
      </span>
      <span className="absolute left-[15px] top-[13px] h-[2px] w-[17px] bg-[#1c1b18]/65" />
      <span className="absolute left-[15px] top-[18px] h-[1px] w-[12px] bg-[#1c1b18]/30" />
      <span className="absolute inset-x-1 bottom-[4px] flex items-center justify-between border-t border-dashed border-[#1c1b18]/25 pt-[1px] font-mono text-[2.8px] leading-none text-[#1c1b18]/70">
        <span>[Prev]</span>
        <span>[Play]</span>
        <span>[Next]</span>
      </span>
    </span>
  );
};

/**
 * A blue drafting slip: navy stock, a fine grid, square mono blocks, and a
 * cyan rule. The preview only needs to communicate the technical language, so
 * it uses the surface palette directly rather than theme tokens.
 */
const BlueprintThemePreview: React.FC<{ kind?: WidgetKind }> = ({ kind }) => {
  const shell =
    'relative block h-7 w-11 shrink-0 overflow-hidden border border-[#8dcbf0]/50';
  const grid = {
    backgroundColor: '#091828',
    backgroundImage:
      'linear-gradient(rgba(138,200,238,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(138,200,238,0.14) 1px, transparent 1px)',
    backgroundSize: '5px 5px',
  };

  if (kind === 'clock') {
    return (
      <span className={shell} style={grid}>
        <span className="absolute inset-x-1 top-[3px] flex items-center justify-between border-b border-[#8dcbf0]/40 pb-[1px] font-mono text-[2.8px] uppercase tracking-[0.14em] text-[#8dcbf0]/80">
          <span>Local</span>
          <span>24H</span>
        </span>
        <span className="absolute inset-x-0 top-[10px] text-center font-mono text-[9px] font-semibold leading-none tracking-[-0.04em] text-[#dcebf7]">
          12:34
        </span>
        <span className="absolute inset-x-1 bottom-[3px] flex items-center justify-between border-t border-[#8dcbf0]/30 pt-[1px] font-mono text-[2.5px] uppercase tracking-[0.1em] text-[#8dcbf0]/70">
          <span>Sat 24 Oct</span>
          <span className="h-[2px] w-[2px] bg-[var(--aether-accent)]" />
        </span>
      </span>
    );
  }
  if (kind === 'date') {
    return (
      <span className={shell} style={grid}>
        <span className="absolute inset-x-1 top-[3px] flex items-baseline justify-between border-b border-[#8dcbf0]/40 pb-[1px]">
          <span className="font-mono text-[4px] font-semibold uppercase tracking-[0.1em] text-[#dcebf7]">
            October
          </span>
          <span className="font-mono text-[2.6px] text-[#8dcbf0]/70">2026</span>
        </span>
        <span className="absolute inset-x-1 top-[10px] grid grid-cols-7 gap-px">
          {Array.from({ length: 21 }).map((_, index) => (
            <span
              key={index}
              className={`h-[3px] ${
                index === 16
                  ? 'bg-[var(--aether-accent)]'
                  : 'border border-[#8dcbf0]/25 bg-[#8dcbf0]/5'
              }`}
            />
          ))}
        </span>
        <span className="absolute inset-x-1 bottom-[2.5px] border-t border-[#8dcbf0]/30 pt-[1px] font-mono text-[2.4px] uppercase tracking-[0.1em] text-[#8dcbf0]/70">
          W43 / D297
        </span>
      </span>
    );
  }
  return (
    <span className={shell} style={grid}>
      <span className="absolute left-[3px] top-[3px] h-[11px] w-[11px] overflow-hidden border border-[#8dcbf0]/55">
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(rgba(220,240,255,0.25) 1px, transparent 1px), linear-gradient(90deg, rgba(220,240,255,0.25) 1px, transparent 1px)',
            backgroundSize: '4px 4px',
          }}
        />
        <span className="absolute inset-[3px] bg-[#8dcbf0]/25" />
      </span>
      <span className="absolute left-[17px] top-[4px] h-[1.5px] w-[20px] bg-[#dcebf7]/80" />
      <span className="absolute left-[17px] top-[8px] h-[1px] w-[14px] bg-[#8dcbf0]/50" />
      <span className="absolute left-[17px] top-[12px] border-l border-[#8dcbf0]/40 pl-[2px] font-mono text-[2.6px] uppercase leading-none tracking-[0.08em] text-[#8dcbf0]/70">
        Audio in
      </span>
      <span className="absolute inset-x-[3px] bottom-[5px] h-[1.5px] bg-[#8dcbf0]/20">
        <span className="block h-full w-1/2 bg-[var(--aether-accent)]" />
      </span>
      <span className="absolute inset-x-[3px] bottom-[2px] flex items-center justify-between font-mono text-[2.4px] uppercase tracking-[0.1em] text-[#8dcbf0]/70">
        <span>01:12</span>
        <span>Transmit</span>
      </span>
    </span>
  );
};

/** A static three-colour mesh behind frosted glass. */
const AuraThemePreview: React.FC<{ kind?: WidgetKind }> = ({ kind }) => {
  const mesh =
    'radial-gradient(60% 70% at 18% 20%, rgba(124,108,242,0.92), transparent 72%), radial-gradient(55% 65% at 84% 20%, rgba(232,135,176,0.82), transparent 70%), radial-gradient(75% 80% at 48% 104%, rgba(95,199,190,0.9), transparent 74%)';

  return (
    <span
      className="relative block h-7 w-11 shrink-0 overflow-hidden rounded-md"
      style={{ backgroundColor: '#171821', backgroundImage: mesh }}
    >
      {kind === 'clock' ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-sans text-[10px] font-extralight leading-none tracking-[-0.04em] text-white">
            12:34
          </span>
          <span className="mt-[2px] font-sans text-[3px] font-light tracking-[0.08em] text-white/65">
            SATURDAY 24 OCT
          </span>
        </span>
      ) : kind === 'date' ? (
        <span className="absolute inset-[3px] rounded-[3px] border border-white/20 bg-white/10 p-[2px]">
          <span className="grid grid-cols-4 gap-[1.5px]">
            {Array.from({ length: 8 }).map((_, index) => (
              <span
                key={index}
                className={`h-[2px] rounded-[0.5px] ${
                  index === 5 ? 'bg-[var(--aether-accent)]' : 'bg-white/40'
                }`}
              />
            ))}
          </span>
        </span>
      ) : (
        <>
          <span className="absolute left-[4px] top-1/2 h-[13px] w-[13px] -translate-y-1/2 rounded-[3px] bg-white/35 shadow-[0_2px_5px_rgba(0,0,0,0.25)] ring-1 ring-white/45" />
          <span className="absolute left-[21px] top-[5px] h-[2px] w-[18px] rounded-full bg-white/80" />
          <span className="absolute left-[21px] top-[10px] h-[1px] w-[13px] rounded-full bg-white/50" />
          <span className="absolute inset-x-[4px] bottom-[4px] h-[1.5px] rounded-full bg-white/20">
            <span className="block h-full w-3/5 rounded-full bg-white/85" />
          </span>
        </>
      )}
    </span>
  );
};

const ShapeGlyph: React.FC<{ shape: MediaFrameShape; active: boolean }> = ({
  shape,
  active,
}) => {
  const fill = active ? 'var(--aether-accent)' : 'currentColor';
  const opacity = active ? 0.85 : 0.4;
  const svgPath = MEDIA_FRAME_SVG_PATHS[shape];
  if (svgPath) {
    return (
      <svg
        aria-hidden
        viewBox="0 0 1 1"
        className="h-5 w-5 shrink-0"
      >
        <path d={svgPath} fill={fill} fillOpacity={opacity} />
      </svg>
    );
  }
  const style: React.CSSProperties =
    shape === 'circle'
      ? { borderRadius: '50%' }
      : shape === 'pill'
        ? { borderRadius: '9999px', height: 14, width: 22 }
        : shape === 'arch'
          ? { borderRadius: '9999px 9999px 4px 4px', height: 20, width: 16 }
          : { borderRadius: 5 };
  return (
    <span
      aria-hidden
      className="inline-block h-5 w-5 shrink-0"
      style={{
        ...style,
        backgroundColor: active ? 'var(--aether-accent)' : 'currentColor',
        opacity,
      }}
    />
  );
};

/**
 * Desktop widgets.
 *
 * The popped-out widgets are their own windows, so their surface is styled
 * separately from the notch and the island. The tree at the top picks the
 * shared defaults or one widget; only the sections that apply to that target
 * are shown, so a date widget never offers a clock face or a media theme.
 */
export const WidgetSettings: React.FC<WidgetSettingsProps> = ({
  appearance,
  onChange,
  widgets,
  onWidgetAppearanceChange,
  onResetWidgetAppearance,
  onWidgetAlwaysOnTopChange,
}) => {
  const [selectedId, setSelectedId] = useState('');

  // A removed widget must not leave the picker pointing at nothing.
  useEffect(() => {
    if (selectedId && !widgets.some((widget) => widget.id === selectedId)) {
      setSelectedId('');
    }
  }, [selectedId, widgets]);

  const selected = widgets.find((widget) => widget.id === selectedId) ?? null;
  // Show the tree in the same order as the Controls → Widgets list, not in
  // the order the widgets happened to be added.
  const orderedWidgets = [...widgets].sort(
    (a, b) => WIDGET_KINDS.indexOf(a.kind) - WIDGET_KINDS.indexOf(b.kind)
  );
  const effective = selected
    ? resolveAppearance({ ...appearance, ...selected.appearance })
    : appearance;

  const update = (patch: WidgetAppearanceOverrides) => {
    if (selected) {
      onWidgetAppearanceChange(selected.id, patch);
      return;
    }
    // "All widgets" edits the shared defaults. Existing widgets may already
    // carry a per-widget override for the same key, which would keep shadowing
    // the shared value; write the new value through to every widget as well so
    // the control actually reaches all of them. The global value stays the
    // default for widgets added later.
    onChange({ ...appearance, ...patch } as AppearanceConfig);
    widgets.forEach((widget) => onWidgetAppearanceChange(widget.id, patch));
  };

  // The picker runs on the daemon, which hands back a token URL; the frame only
  // ever stores that URL, never the file path.
  const chooseFrameMedia = async () => {
    const patch = widgetMediaPatch(await pickWidgetMedia());
    if (patch) update(patch);
  };

  /**
   * A theme click also lays down its starting surface: paper and blueprint want
   * square corners, full opacity, and heavier stock or grid grain; aura wants
   * the opposite. The sliders below keep working normally afterwards, so the
   * preset is a starting point rather than a locked style.
   */
  const applyTheme = (theme: WidgetTheme) => {
    if (theme === 'newsprint') {
      update({
        widget_theme: theme,
        widget_opacity: 1,
        widget_grain: 12,
        widget_radius: 0,
        widget_text_color: '',
      });
      return;
    }
    if (theme === 'blueprint') {
      update({
        widget_theme: theme,
        widget_opacity: 1,
        widget_grain: 4,
        widget_radius: 0,
        widget_text_color: '',
      });
      return;
    }
    if (theme === 'aura') {
      update({
        widget_theme: theme,
        widget_opacity: 0.88,
        widget_grain: 6,
        widget_radius: 28,
        widget_text_color: '',
      });
      return;
    }
    update({ widget_theme: theme });
  };

  const textColor = effective.widget_text_color;
  // Theme and clock-face controls only make sense for one concrete widget, so
  // the shared "All widgets" view stays a clean surface section. A frame is a
  // single pinned file, so the media themes have nothing to style.
  const showTheme = Boolean(selected) && selected?.kind !== 'frame';
  const showClockFace = selected?.kind === 'clock';
  const frameFit = selected?.appearance?.widget_media_fit ?? 'cover';
  const frameSize = selected?.appearance?.widget_media_size ?? 'landscape';
  const frameShape = selected?.appearance?.widget_media_shape ?? 'rounded';
  const frameMediaName = selected?.appearance?.widget_media_name ?? '';
  const activeFrameDims =
    frameSize === 'custom'
      ? {
          width: clampFrameWidth(selected?.appearance?.widget_media_width, 320),
          height: clampFrameHeight(selected?.appearance?.widget_media_height, 220),
        }
      : MEDIA_FRAME_SIZE_MAP[frameSize];
  const [customW, setCustomW] = useState(String(activeFrameDims.width));
  const [customH, setCustomH] = useState(String(activeFrameDims.height));

  useEffect(() => {
    setCustomW(String(activeFrameDims.width));
    setCustomH(String(activeFrameDims.height));
  }, [selected?.id, activeFrameDims.width, activeFrameDims.height]);

  const applyCustomSize = () => {
    const width = clampFrameWidth(customW, activeFrameDims.width);
    const height = clampFrameHeight(customH, activeFrameDims.height);
    setCustomW(String(width));
    setCustomH(String(height));
    update({
      widget_media_size: 'custom',
      widget_media_width: width,
      widget_media_height: height,
    });
  };
  const themeTitle =
    selected?.kind === 'date'
      ? 'Calendar theme'
      : selected?.kind === 'clock'
        ? 'Clock theme'
        : 'Media theme';
  const targetLabel = selected
    ? widgetInstanceLabel(selected, widgets)
    : 'All widgets';
  const textColorLower = textColor.toLowerCase();
  const customColor =
    Boolean(textColor) && textColorLower !== '#ffffff' && textColorLower !== '#000000';

  return (
    <div className="flex flex-col gap-4 pb-2">
      <SettingsGroup
        icon={<Layers size={13} />}
        title="Widgets"
        action={
          <span className="text-[9px] text-[var(--aether-text-3)]">
            {widgets.length} on desktop
          </span>
        }
      >
        <div className={`${settingsCardClass} p-1.5`}>
          <button
            type="button"
            aria-pressed={!selected}
            onClick={() => setSelectedId('')}
            className={targetRowClass(!selected)}
          >
            <span
              className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border ${
                !selected
                  ? 'border-[var(--aether-line-strong)] bg-[var(--aether-fill-2)]'
                  : 'border-transparent bg-[var(--aether-fill)] text-[var(--aether-text-3)]'
              }`}
            >
              <Layers size={12} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-medium">All widgets</span>
              <span className="block text-[9px] text-[var(--aether-text-3)]">
                Shared defaults
              </span>
            </span>
            {!selected ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--aether-accent)]" />
            ) : null}
          </button>

          <div className="ml-[19px] mt-0.5 space-y-0.5 border-l border-[var(--aether-line)] pl-1.5">
            {orderedWidgets.map((widget) => {
              const active = widget.id === selectedId;
              return (
                <button
                  key={widget.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedId(widget.id)}
                  className={targetRowClass(active)}
                >
                  <span
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${
                      active
                        ? 'bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                        : 'bg-[var(--aether-fill)] text-[var(--aether-text-3)]'
                    }`}
                  >
                    <KindIcon kind={widget.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10.5px] font-medium">
                      {widgetInstanceLabel(widget, widgets)}
                    </span>
                    <span className="block text-[9px] text-[var(--aether-text-3)]">
                      {widget.always_on_top ? 'On top, draggable' : 'Pinned to desktop'}
                    </span>
                  </span>
                  {active ? (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--aether-accent)]" />
                  ) : null}
                </button>
              );
            })}

            {orderedWidgets.length === 0 ? (
              <p className="px-2 py-1.5 text-[9px] leading-snug text-[var(--aether-text-3)]">
                No widgets yet. Add one from Controls → Widgets.
              </p>
            ) : null}
          </div>

          {selected ? (
            <div className="mt-1 border-t border-[var(--aether-line-soft)] px-2.5 py-2">
              <SettingsToggleRow
                label="Keep on top"
                hint="Drag to move. Turn off to pin this widget to the desktop."
                checked={selected.always_on_top}
                onChange={(value) => onWidgetAlwaysOnTopChange(selected.id, value)}
              />
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[9px] text-[var(--aether-text-3)]">
            <span className="h-1 w-1 shrink-0 rounded-full bg-[var(--aether-accent)]" />
            {selected ? (
              <span className="truncate">Editing {targetLabel} only</span>
            ) : (
              <span className="truncate">Defaults for every widget</span>
            )}
          </span>
          {selected ? (
            <SettingsResetButton
              onClick={() => onResetWidgetAppearance(selected.id)}
              label="Reset overrides"
              title="Reset this widget's appearance overrides"
              ariaLabel="Reset widget appearance overrides"
            />
          ) : null}
        </div>
      </SettingsGroup>

      {selected?.kind === 'frame' ? (
        <SettingsGroup
          icon={<ImagePlus size={13} />}
          title="Media frame"
          hint="Pin one image or a looping muted video. It fills the frame edge to edge."
        >
          <div className={`${settingsCardClass} px-2.5 py-2`}>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void chooseFrameMedia()}
                className={settingsSecondaryButtonClass}
              >
                <ImagePlus size={12} />
                Choose image or video
              </button>
              {frameMediaName ? (
                <button
                  type="button"
                  onClick={() =>
                    update({
                      widget_media_url: '',
                      widget_media_type: undefined,
                      widget_media_name: '',
                    })
                  }
                  className={settingsChipClass(false)}
                >
                  Clear
                </button>
              ) : null}
            </div>
            {frameMediaName ? (
              <p className={`${settingsHintClass} mt-1.5 truncate`} title={frameMediaName}>
                {frameMediaName}
              </p>
            ) : null}

            <div className="mt-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className={settingsLabelClass}>Fit mode</span>
                <span className="font-mono text-[9px] text-[var(--aether-text-3)]">
                  {frameFit === 'cover' ? 'Fill' : 'Fit'}
                </span>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-pressed={frameFit === 'cover'}
                  onClick={() => update({ widget_media_fit: 'cover' })}
                  className={settingsChipClass(frameFit === 'cover')}
                >
                  Fill
                </button>
                <button
                  type="button"
                  aria-pressed={frameFit === 'contain'}
                  onClick={() => update({ widget_media_fit: 'contain' })}
                  className={settingsChipClass(frameFit === 'contain')}
                >
                  Fit
                </button>
              </div>
              <p className={`${settingsHintClass} mt-1`}>
                Fill crops to the frame; Fit shows the whole image or video.
              </p>
            </div>

            <div className="mt-3 border-t border-[var(--aether-line-soft)] pt-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className={settingsLabelClass}>Dimensions</span>
                <span className="font-mono text-[9px] text-[var(--aether-text-3)]">
                  {activeFrameDims.width} × {activeFrameDims.height}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {MEDIA_FRAME_SIZES.map((option) => {
                  const active = frameSize === option.id;
                  const maxDim = Math.max(option.width, option.height);
                  const previewW = Math.max(10, Math.round((option.width / maxDim) * 20));
                  const previewH = Math.max(10, Math.round((option.height / maxDim) * 20));
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ widget_media_size: option.id })}
                      className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center transition ${
                        active
                          ? 'border-[var(--aether-accent)] bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                          : 'border-[var(--aether-line)] bg-black/15 text-[var(--aether-text-2)] hover:border-[var(--aether-line-strong)] hover:text-[var(--aether-text-1)]'
                      }`}
                    >
                      <span className="grid h-5 w-5 place-items-center">
                        <span
                          aria-hidden
                          className={`rounded-[3px] border ${
                            active
                              ? 'border-[var(--aether-accent)] bg-[var(--aether-accent)]/25'
                              : 'border-current/50 bg-current/10'
                          }`}
                          style={{ width: previewW, height: previewH }}
                        />
                      </span>
                      <span className="text-[9.5px] font-medium leading-none">
                        {option.label}
                      </span>
                      <span className="font-mono text-[7.5px] leading-none text-[var(--aether-text-3)]">
                        {option.width}×{option.height}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={frameSize === 'custom'}
                  onClick={() =>
                    update({
                      widget_media_size: 'custom',
                      widget_media_width: activeFrameDims.width,
                      widget_media_height: activeFrameDims.height,
                    })
                  }
                  className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center transition ${
                    frameSize === 'custom'
                      ? 'border-[var(--aether-accent)] bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                      : 'border-[var(--aether-line)] bg-black/15 text-[var(--aether-text-2)] hover:border-[var(--aether-line-strong)] hover:text-[var(--aether-text-1)]'
                  }`}
                >
                  <span className="grid h-5 w-5 place-items-center">
                    <span
                      aria-hidden
                      className={`h-4 w-4 rounded-[3px] border border-dashed ${
                        frameSize === 'custom'
                          ? 'border-[var(--aether-accent)] bg-[var(--aether-accent)]/20'
                          : 'border-current/50 bg-current/10'
                      }`}
                    />
                  </span>
                  <span className="text-[9.5px] font-medium leading-none">
                    Custom
                  </span>
                  <span className="font-mono text-[7.5px] leading-none text-[var(--aether-text-3)]">
                    W×H px
                  </span>
                </button>
              </div>
              {frameSize === 'custom' ? (
                <div className="mt-2 flex items-end gap-2">
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-[8.5px] uppercase tracking-[0.08em] text-[var(--aether-text-3)]">
                      Width ({MEDIA_FRAME_MIN_SIZE}–{MEDIA_FRAME_MAX_WIDTH})
                    </span>
                    <input
                      type="number"
                      min={MEDIA_FRAME_MIN_SIZE}
                      max={MEDIA_FRAME_MAX_WIDTH}
                      value={customW}
                      onChange={(e) => setCustomW(e.target.value)}
                      onBlur={applyCustomSize}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') applyCustomSize();
                      }}
                      className="w-full rounded-lg border border-[var(--aether-line)] bg-black/25 px-2 py-1 font-mono text-[10.5px] text-[var(--aether-text-1)] outline-none focus:border-[var(--aether-accent)]"
                    />
                  </label>
                  <span className="pb-1.5 font-mono text-[10px] text-[var(--aether-text-3)]">
                    ×
                  </span>
                  <label className="min-w-0 flex-1">
                    <span className="mb-1 block text-[8.5px] uppercase tracking-[0.08em] text-[var(--aether-text-3)]">
                      Height ({MEDIA_FRAME_MIN_SIZE}–{MEDIA_FRAME_MAX_HEIGHT})
                    </span>
                    <input
                      type="number"
                      min={MEDIA_FRAME_MIN_SIZE}
                      max={MEDIA_FRAME_MAX_HEIGHT}
                      value={customH}
                      onChange={(e) => setCustomH(e.target.value)}
                      onBlur={applyCustomSize}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') applyCustomSize();
                      }}
                      className="w-full rounded-lg border border-[var(--aether-line)] bg-black/25 px-2 py-1 font-mono text-[10.5px] text-[var(--aether-text-1)] outline-none focus:border-[var(--aether-accent)]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={applyCustomSize}
                    className={settingsChipClass(true)}
                  >
                    Apply
                  </button>
                </div>
              ) : null}
            </div>

            <div className="mt-3 border-t border-[var(--aether-line-soft)] pt-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className={settingsLabelClass}>Shape</span>
                <span className="font-mono text-[9px] text-[var(--aether-text-3)]">
                  {MEDIA_FRAME_SHAPES.find((s) => s.id === frameShape)?.label ?? 'Rounded'}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {MEDIA_FRAME_SHAPES.map((option) => {
                  const active = frameShape === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ widget_media_shape: option.id })}
                      className={`flex flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center transition ${
                        active
                          ? 'border-[var(--aether-accent)] bg-[var(--aether-fill-2)] text-[var(--aether-text-1)]'
                          : 'border-[var(--aether-line)] bg-black/15 text-[var(--aether-text-2)] hover:border-[var(--aether-line-strong)] hover:text-[var(--aether-text-1)]'
                      }`}
                    >
                      <ShapeGlyph shape={option.id} active={active} />
                      <span className="text-[9.5px] font-medium leading-none">
                        {option.label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className={`${settingsHintClass} mt-1.5`}>
                {frameShape === 'rounded'
                  ? 'Uses the Corners slider below. Try Square or Large for circular and clover shapes.'
                  : 'Preset shapes override the Corners slider. Controls center inside the shape on hover.'}
              </p>
            </div>
          </div>
        </SettingsGroup>
      ) : null}

      {showTheme ? (
        <SettingsGroup
          icon={<Palette size={13} />}
          title={themeTitle}
          hint="Choose the look of this widget. Each theme starts from a matching surface preset."
        >
          <div className="space-y-1.5">
            <ThemeRow
              label="Default glass"
              hint={
                selected?.kind === 'date'
                  ? 'Dark glass calendar with inset grid'
                  : selected?.kind === 'clock'
                    ? 'Dark glass face with a large time'
                    : 'Compact session card with progress and transport'
              }
              selected={effective.widget_theme === 'default'}
              onClick={() => applyTheme('default')}
              preview={<DefaultThemePreview kind={selected?.kind} />}
            />
            <ThemeRow
              label="Cozy glow"
              hint="Warm translucent wash with soft accents"
              selected={effective.widget_theme === 'cozy'}
              onClick={() => applyTheme('cozy')}
              preview={<CozyThemePreview kind={selected?.kind} />}
            />
            <ThemeRow
              label="E-Ink / Newsprint"
              hint="Warm paper, ink rules, serif and mono print"
              selected={effective.widget_theme === 'newsprint'}
              onClick={() => applyTheme('newsprint')}
              preview={<NewsprintThemePreview kind={selected?.kind} />}
            />
            <ThemeRow
              label="Technical / Blueprint"
              hint="Deep drafting grid, mono type, square rules"
              selected={effective.widget_theme === 'blueprint'}
              onClick={() => applyTheme('blueprint')}
              preview={<BlueprintThemePreview kind={selected?.kind} />}
            />
            <ThemeRow
              label="Ambient Aura"
              hint="Borderless frosted glass over a colour mesh"
              selected={effective.widget_theme === 'aura'}
              onClick={() => applyTheme('aura')}
              preview={<AuraThemePreview kind={selected?.kind} />}
            />
          </div>
          <p className="mt-1.5 text-[9px] leading-snug text-[var(--aether-text-3)]">
            {effective.widget_theme === 'newsprint'
              ? selected?.kind === 'media'
                ? 'A printed ticket: halftone cover, bracket transport, and an ink progress rule. Hover the cover to bring colour back.'
                : selected?.kind === 'clock'
                  ? 'A printed clock: mono numerals under a serif masthead, with no glass, blur, or shadow.'
                  : 'A daily front page: the date set large, with edition week and day counters.'
              : effective.widget_theme === 'blueprint'
                ? selected?.kind === 'media'
                  ? 'A test-bench readout: duotone proof cover, mono data fields, and a ticked progress rail. Hover the cover to bring colour back.'
                  : selected?.kind === 'clock'
                    ? 'A drafting-table instrument: mono numerals between thin rules, with the format tag and a boxed seconds readout.'
                    : 'A ruled calendar grid: thin cell lines, a solid accent block for today, and ISO week and day counters.'
                : effective.widget_theme === 'aura'
                  ? 'The static mesh follows the current cover, or the desktop wallpaper when nothing is playing.'
                  : selected?.kind === 'media'
                    ? 'Cozy drops the timeline and transport. Hover the artwork to play or pause; the waves follow the music and drift at rest.'
                    : 'Cozy swaps the dark glass for a warm wash and keeps the same layout and controls.'}
          </p>
          <p className="mt-1 text-[9px] leading-snug text-[var(--aether-text-3)]">
            The theme sets opacity, grain, corners, and Auto text once. The surface controls below still change them.
          </p>
        </SettingsGroup>
      ) : null}

      <SettingsGroup
        icon={<SlidersHorizontal size={13} />}
        title={selected ? `${targetLabel} surface` : 'Widget surface'}
        hint={
          selected
            ? 'Only this widget changes.'
            : 'Shared defaults; text and icons stay readable at any transparency.'
        }
      >
        <div className="grid grid-cols-3 gap-x-3 gap-y-2">
          <SurfaceSlider
            label="Transparency"
            min={0}
            max={100}
            value={Math.round(effective.widget_opacity * 100)}
            onChange={(value) => update({ widget_opacity: value / 100 })}
          />
          <SurfaceSlider
            label="Grain"
            min={0}
            max={100}
            value={effective.widget_grain}
            onChange={(widget_grain) => update({ widget_grain })}
          />
          <SurfaceSlider
            label="Corners"
            min={0}
            max={32}
            suffix="px"
            value={effective.widget_radius}
            onChange={(widget_radius) => update({ widget_radius })}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className={settingsLabelClass}>Text color</span>
            <span className="font-mono text-[9px] text-[var(--aether-text-3)]">
              {textColor || 'Auto'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => update({ widget_text_color: '' })}
              className={settingsChipClass(!textColor)}
            >
              Auto
            </button>
            <button
              type="button"
              onClick={() => update({ widget_text_color: '#ffffff' })}
              className={settingsChipClass(textColorLower === '#ffffff')}
            >
              White
            </button>
            <button
              type="button"
              onClick={() => update({ widget_text_color: '#000000' })}
              className={settingsChipClass(textColorLower === '#000000')}
            >
              Black
            </button>
            <label className={`${settingsChipClass(customColor)} ml-auto cursor-pointer`}>
              <input
                type="color"
                value={textColor || '#ffffff'}
                onChange={(event) => update({ widget_text_color: event.target.value })}
                className="h-3.5 w-3.5 cursor-pointer rounded-full border-0 bg-transparent p-0"
                aria-label="Custom widget text color"
              />
              Custom
            </label>
          </div>
          <p className={`${settingsHintClass} mt-1`}>
            Auto follows the theme: white on dark, black on light.
          </p>
        </div>
      </SettingsGroup>

      {showClockFace ? (
        <SettingsGroup
          icon={<Clock size={13} />}
          title="Clock face"
          hint={
            selected
              ? 'These clock face settings apply to this widget only.'
              : 'Choose what every clock widget shows beside the time.'
          }
        >
          <div className={settingsCardClass}>
            <div className="px-2.5 py-2">
              <SettingsToggleRow
                label="Show seconds"
                hint="A small seconds counter sits beside the minutes."
                checked={effective.widget_clock_seconds}
                onChange={(widget_clock_seconds) => update({ widget_clock_seconds })}
              />
            </div>
            <div className="border-t border-[var(--aether-line-soft)] px-2.5 py-2">
              <SettingsToggleRow
                label="Show day and date"
                hint="The weekday and date appear under the time."
                checked={effective.widget_clock_daydate}
                onChange={(widget_clock_daydate) => update({ widget_clock_daydate })}
              />
            </div>
          </div>
        </SettingsGroup>
      ) : null}
    </div>
  );
};
