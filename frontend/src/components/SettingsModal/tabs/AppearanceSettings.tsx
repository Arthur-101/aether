import React, { useState } from 'react';
import {
  AppWindow,
  ChevronDown,
  ChevronRight,
  Cpu,
  LayoutGrid,
  LayoutPanelTop,
  MonitorCog,
  Moon,
  Palette,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type {
  ActiveWindowMode,
  AppearanceConfig,
  BarPlacement,
  BarStyle,
  GlowStyle,
  TaskbarAppsConfig,
  TaskbarAppsState,
  ThemeMode,
  TimeFormat,
} from '../../../types/ipc';
import { DEFAULT_TAB_IDS } from '../../Island/tabRegistry';
import {
  SettingsGroup,
  SettingsResetButton,
  SettingsToggleRow,
} from '../SettingsControls';
import {
  settingsChipClass,
  settingsInputClass,
  settingsSegmentClass,
} from '../settingsStyles';
import { ButtonColorSettings } from './ButtonColorSettings';
import { DashboardTabsSettings } from './DashboardTabsSettings';
import { SurfaceSlider } from './SurfaceSliders';
import { TaskbarAppsSettings } from './TaskbarAppsSettings';

const GLOW_OPTIONS: { id: GlowStyle; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'soft', label: 'Soft' },
  { id: 'glass', label: 'Glass' },
  { id: 'neon', label: 'Neon' },
  { id: 'pulse', label: 'Pulse' },
];

const THEME_OPTIONS: {
  id: ThemeMode;
  label: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  {
    id: 'system',
    label: 'System',
    description: 'Follow Windows',
    icon: MonitorCog,
  },
  { id: 'light', label: 'Light', description: 'Always light', icon: Sun },
  { id: 'dark', label: 'Dark', description: 'Always dark', icon: Moon },
];

const TIME_FORMAT_OPTIONS: { id: TimeFormat; label: string; example: string }[] = [
  { id: '12h', label: '12-hour', example: '5:14 pm' },
  { id: '24h', label: '24-hour', example: '17:14' },
];

const BAR_STYLE_OPTIONS: {
  id: BarStyle;
  label: string;
  description: string;
}[] = [
  {
    id: 'notch',
    label: 'Notch / Pill',
    description: 'Compact pill with hover app deck',
  },
  {
    id: 'full_bar',
    label: 'Full Bar',
    description: 'Single edge-to-edge top bar',
  },
];

const PLACEMENT_OPTIONS: { id: BarPlacement; label: string }[] = [
  { id: 'attached', label: 'Attached to top' },
  { id: 'floating', label: 'Floating' },
];

const ACTIVE_WINDOW_MODE_OPTIONS: { id: ActiveWindowMode; label: string }[] = [
  { id: 'icon_and_name', label: 'Icon + Name' },
  { id: 'icon_only', label: 'Icon only' },
];

const barStyleCardClass = (active: boolean) =>
  `flex flex-col rounded-lg border p-2 text-left transition focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--aether-accent)] ${
    active
      ? 'border-[var(--aether-accent)] bg-[var(--aether-accent)]/12'
      : 'border-[var(--aether-line)] bg-black/15 hover:border-[var(--aether-line-strong)]'
  }`;

/** Drop-animation rate: 0.5x-2.0x in tenths, shown as "1.0x". */
const SpeedSlider: React.FC<{
  label: string;
  value: number;
  onChange: (value: number) => void;
}> = ({ label, value, onChange }) => (
  <label className="block min-w-0">
    <span className="flex items-center justify-between gap-2 text-[10px] leading-none">
      <span className="truncate text-[var(--aether-text-2)]">{label}</span>
      <span className="font-mono text-[var(--aether-text-1)]">{value.toFixed(1)}x</span>
    </span>
    <input
      type="range"
      min={0.5}
      max={2}
      step={0.1}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      style={{ '--fill': `${((value - 0.5) / 1.5) * 100}%` } as React.CSSProperties}
      className="win-slider mt-1.5 h-4 w-full cursor-pointer"
      aria-label={label}
    />
  </label>
);

interface AppearanceSettingsProps {
  appearance: AppearanceConfig;
  brandName: string;
  onBrandNameChange: (value: string) => void;
  taskbarApps: TaskbarAppsConfig;
  taskbarState: TaskbarAppsState | null;
  onChange: (appearance: AppearanceConfig) => void;
  onTaskbarChange: (taskbarApps: TaskbarAppsConfig) => void;
  onRefreshTaskbar: () => void;
}

export const AppearanceSettings: React.FC<AppearanceSettingsProps> = ({
  appearance,
  brandName,
  onBrandNameChange,
  taskbarApps,
  taskbarState,
  onChange,
  onTaskbarChange,
  onRefreshTaskbar,
}) => {
  const update = (patch: Partial<AppearanceConfig>) =>
    onChange({ ...appearance, ...patch });

  const barStyle: BarStyle = appearance.bar_style === 'full_bar' ? 'full_bar' : 'notch';
  const isFullBar = barStyle === 'full_bar';
  const barPlacement: BarPlacement =
    appearance.bar_placement === 'floating' ? 'floating' : 'attached';
  const showActiveWindow = appearance.full_bar_show_active_window ?? true;
  const activeWindowMode: ActiveWindowMode =
    appearance.full_bar_active_window_mode === 'icon_only'
      ? 'icon_only'
      : 'icon_and_name';
  const stackTaskbar = appearance.full_bar_stack_taskbar ?? true;
  const fullBarHeight = appearance.full_bar_height ?? 38;

  const autoHideHint = isFullBar
    ? appearance.auto_hide_pill
      ? 'Floats over windows while auto-hide is on'
      : 'Space reserved for bar when auto-hide is off'
    : 'Hides the pill until the pointer reaches the top edge';

  const indicatorKeys = [
    'pill_show_clock',
    'pill_show_media',
    'pill_show_cpu',
    'pill_show_gpu',
    'pill_show_temp',
    'pill_show_ram',
  ] as const;
  const indicatorsOn = indicatorKeys.filter((key) => appearance[key]).length;
  const allIndicatorsOn = indicatorsOn === indicatorKeys.length;
  const setAllIndicators = (checked: boolean) =>
    update({
      pill_show_clock: checked,
      pill_show_media: checked,
      pill_show_cpu: checked,
      pill_show_gpu: checked,
      pill_show_temp: checked,
      pill_show_ram: checked,
    });
  const [showIndicators, setShowIndicators] = useState(false);
  const IndicatorChevron = showIndicators ? ChevronDown : ChevronRight;

  return (
    <div className="flex flex-col gap-4 pb-2">
      <SettingsGroup icon={<LayoutPanelTop size={13} />} title="Bar & placement">
        <div className="grid grid-cols-2 gap-1.5">
          {BAR_STYLE_OPTIONS.map((option) => {
            const active = barStyle === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => update({ bar_style: option.id })}
                className={barStyleCardClass(active)}
              >
                <span className="mb-1.5 flex h-9 items-start justify-center rounded-md border border-[var(--aether-line-soft)] bg-black/20 p-1">
                  {option.id === 'notch' ? (
                    <span className="h-2.5 w-16 rounded-b-full border border-t-0 border-[var(--aether-line-strong)] bg-[var(--aether-fill-3)]" />
                  ) : (
                    <span className="h-1.5 w-full rounded-[2px] bg-[var(--aether-fill-3)]" />
                  )}
                </span>
                <span className="text-[10px] font-medium text-[var(--aether-text-1)]">
                  {option.label}
                </span>
                <span className="mt-0.5 text-[9px] leading-snug text-[var(--aether-text-3)]">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>

        <div>
          <span className="mb-1 block text-[10px] text-[var(--aether-text-2)]">
            Placement
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {PLACEMENT_OPTIONS.map((option) => {
              const active = barPlacement === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => update({ bar_placement: option.id })}
                  className={`${settingsSegmentClass(active)} font-medium`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <SettingsToggleRow
          label="Auto-hide"
          hint={autoHideHint}
          checked={appearance.auto_hide_pill}
          onChange={(auto_hide_pill) => update({ auto_hide_pill })}
        />

        {isFullBar ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-[var(--aether-line)] bg-black/10 p-2.5">
            <SurfaceSlider
              label="Bar height"
              min={30}
              max={52}
              suffix=" px"
              value={fullBarHeight}
              onChange={(full_bar_height) => update({ full_bar_height })}
            />
            <SettingsToggleRow
              label="Show active window"
              hint="Places the focused app on the left side of the bar."
              checked={showActiveWindow}
              onChange={(full_bar_show_active_window) =>
                update({ full_bar_show_active_window })
              }
            />
            {showActiveWindow ? (
              <div>
                <span className="mb-1 block text-[10px] text-[var(--aether-text-2)]">
                  Active window display
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {ACTIVE_WINDOW_MODE_OPTIONS.map((option) => {
                    const active = activeWindowMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          update({ full_bar_active_window_mode: option.id })
                        }
                        className={`${settingsSegmentClass(active)} font-medium`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div>
              <span className="mb-1 block text-[10px] text-[var(--aether-text-2)]">
                Taskbar icons
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={stackTaskbar}
                  onClick={() => update({ full_bar_stack_taskbar: true })}
                  className={`${settingsSegmentClass(stackTaskbar)} font-medium`}
                >
                  Book stack
                </button>
                <button
                  type="button"
                  aria-pressed={!stackTaskbar}
                  onClick={() => update({ full_bar_stack_taskbar: false })}
                  className={`${settingsSegmentClass(!stackTaskbar)} font-medium`}
                >
                  Always expanded
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </SettingsGroup>

      <SettingsGroup icon={<SlidersHorizontal size={13} />} title="Theme & surface">
        <div className="grid grid-cols-3 gap-1.5">
          {THEME_OPTIONS.map((option) => {
            const active = appearance.theme_mode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                title={option.description}
                onClick={() => update({ theme_mode: option.id })}
                className={`${settingsSegmentClass(active)} font-medium`}
              >
                <option.icon size={12} />
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <SurfaceSlider
            label="Pill opacity"
            min={0}
            value={appearance.pill_opacity * 100}
            onChange={(value) => update({ pill_opacity: value / 100 })}
          />
          <SurfaceSlider
            label="Island opacity"
            min={0}
            value={appearance.island_opacity * 100}
            onChange={(value) => update({ island_opacity: value / 100 })}
          />
          <SurfaceSlider
            label="Pill grain"
            min={0}
            value={appearance.pill_grain}
            onChange={(pill_grain) => update({ pill_grain })}
          />
          <SurfaceSlider
            label="Island grain"
            min={0}
            value={appearance.island_grain}
            onChange={(island_grain) => update({ island_grain })}
          />
          <SurfaceSlider
            label="Pill pop"
            min={0}
            value={appearance.pill_pop}
            onChange={(pill_pop) => update({ pill_pop })}
          />
          <SurfaceSlider
            label="Island pop"
            min={0}
            value={appearance.island_pop}
            onChange={(island_pop) => update({ island_pop })}
          />
          <div className="col-span-2">
            <SpeedSlider
              label="Drop animation speed"
              value={appearance.drop_anim_speed ?? 1}
              onChange={(drop_anim_speed) => update({ drop_anim_speed })}
            />
          </div>
        </div>
        <div className="grid grid-cols-[76px_1fr] items-center gap-2">
          <label
            htmlFor="aether-brand-name"
            className="text-[10px] text-[var(--aether-text-2)]"
          >
            Brand name
          </label>
          <input
            id="aether-brand-name"
            value={brandName}
            maxLength={24}
            onChange={(event) => onBrandNameChange(event.target.value)}
            placeholder="Aether"
            spellCheck={false}
            className={`${settingsInputClass} w-full`}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        icon={<Cpu size={13} />}
        title="Indicators & time"
        hint="Choose what the bar shows. The clock turns itself back on when every stat is hidden."
      >
        <div className="grid grid-cols-[76px_1fr] items-center gap-2">
          <span className="text-[10px] text-[var(--aether-text-2)]">Time format</span>
          <div className="grid grid-cols-2 gap-1.5">
            {TIME_FORMAT_OPTIONS.map((option) => {
              const active = appearance.time_format === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => update({ time_format: option.id })}
                  className={`${settingsSegmentClass(active)}`}
                >
                  <span className="font-semibold">{option.label}</span>
                  <span className="font-mono text-[9px] text-[var(--aether-text-3)]">
                    {option.example}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowIndicators((open) => !open)}
            aria-expanded={showIndicators}
            aria-label={showIndicators ? 'Hide readouts' : 'Show readouts'}
            title={showIndicators ? 'Hide readouts' : 'Show readouts'}
            className="rounded p-1 text-[var(--aether-text-3)] transition hover:bg-[var(--aether-fill)] hover:text-[var(--aether-text-1)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--aether-accent)]"
          >
            <IndicatorChevron size={13} />
          </button>
          <div className="min-w-0 flex-1">
            <SettingsToggleRow
              label="Show all"
              hint={`${indicatorsOn} of ${indicatorKeys.length} readouts on`}
              checked={allIndicatorsOn}
              onChange={setAllIndicators}
            />
          </div>
        </div>
        {showIndicators ? (
          <div className="flex flex-col gap-1.5 border-t border-[var(--aether-line-soft)] pt-1.5 pl-7">
            <SettingsToggleRow
              label="Clock"
              hint="Stays on automatically when every other readout is hidden."
              checked={appearance.pill_show_clock}
              onChange={(checked) => update({ pill_show_clock: checked })}
            />
            <SettingsToggleRow
              label="Media animation"
              hint="Now-playing bars while audio is playing."
              checked={appearance.pill_show_media}
              onChange={(checked) => update({ pill_show_media: checked })}
            />
            <SettingsToggleRow
              label="CPU usage"
              hint="CPU load percentage beside the clock."
              checked={appearance.pill_show_cpu}
              onChange={(checked) => update({ pill_show_cpu: checked })}
            />
            <SettingsToggleRow
              label="GPU usage"
              hint="Shows a dash when no GPU sensor is available."
              checked={appearance.pill_show_gpu}
              onChange={(checked) => update({ pill_show_gpu: checked })}
            />
            <SettingsToggleRow
              label="GPU temperature"
              hint="Shows a dash when no GPU sensor is available."
              checked={appearance.pill_show_temp}
              onChange={(checked) => update({ pill_show_temp: checked })}
            />
            <SettingsToggleRow
              label="RAM usage"
              hint="Memory load percentage beside the clock."
              checked={appearance.pill_show_ram}
              onChange={(checked) => update({ pill_show_ram: checked })}
            />
          </div>
        ) : null}
      </SettingsGroup>

      <SettingsGroup icon={<Palette size={13} />} title="Accent & glow">
        <ButtonColorSettings appearance={appearance} onChange={onChange} />
        <div className="grid grid-cols-5 gap-1.5">
          {GLOW_OPTIONS.map((option) => {
            const active = appearance.glow_style === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => update({ glow_style: option.id })}
                aria-pressed={active}
                className={`${settingsChipClass(active)} w-full justify-center`}
              >
                <span
                  aria-hidden
                  className="h-2 w-2 rounded-full"
                  style={{
                    background:
                      option.id === 'off'
                        ? 'transparent'
                        : 'radial-gradient(circle, var(--aether-accent), transparent 70%)',
                    boxShadow:
                      option.id === 'off'
                        ? 'none'
                        : '0 0 6px -1px var(--aether-accent)',
                  }}
                />
                {option.label}
              </button>
            );
          })}
        </div>
        <SettingsToggleRow
          label="Match the playing app"
          hint="Spotify stays green; other players use their own colour."
          checked={appearance.glow_color === 'source'}
          onChange={(checked) =>
            update({ glow_color: checked ? 'source' : 'theme' })
          }
        />
      </SettingsGroup>

      <SettingsGroup
        icon={<LayoutGrid size={13} />}
        title="Dashboard tabs"
        action={
          <SettingsResetButton
            onClick={() => update({ dashboard_tabs: [...DEFAULT_TAB_IDS] })}
            title="Reset tab order and visibility"
            ariaLabel="Reset dashboard tabs"
          />
        }
      >
        <DashboardTabsSettings
          visible={appearance.dashboard_tabs}
          tabLabels={appearance.dashboard_tab_labels ?? 'icon_and_label'}
          onChange={(dashboard_tabs) => update({ dashboard_tabs })}
          onTabLabelsChange={(dashboard_tab_labels) =>
            update({ dashboard_tab_labels })
          }
        />
      </SettingsGroup>

      <SettingsGroup icon={<AppWindow size={13} />} title="Taskbar apps">
        <TaskbarAppsSettings
          config={taskbarApps}
          state={taskbarState}
          onChange={onTaskbarChange}
          onRefresh={onRefreshTaskbar}
        />
      </SettingsGroup>
    </div>
  );
};
