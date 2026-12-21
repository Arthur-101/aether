import React from 'react';
import type { DashboardTabId, SpeedTestResult, SystemStats } from '../../types/ipc';
import type { NotesApi } from '../../types/notes';
import type { ClockTasksTab as ClockTasksTabType } from './ClockTasksTab';
import type { IslandControls as IslandControlsType } from './IslandControls';
import type { PowerTab as PowerTabType } from './PowerTab';
import type { QuickChat as QuickChatType } from './QuickChat';
import type { WallpaperTab as WallpaperTabType } from './WallpaperTab';

const CalculatorTab = React.lazy(() =>
  import('./CalculatorTab').then((module) => ({ default: module.CalculatorTab }))
);
const ClockTasksTab = React.lazy(() =>
  import('./ClockTasksTab').then((module) => ({ default: module.ClockTasksTab }))
);
const IslandControls = React.lazy(() =>
  import('./IslandControls').then((module) => ({ default: module.IslandControls }))
);
const PowerTab = React.lazy(() =>
  import('./PowerTab').then((module) => ({ default: module.PowerTab }))
);
const QuickChat = React.lazy(() =>
  import('./QuickChat').then((module) => ({ default: module.QuickChat }))
);
const ShelfTab = React.lazy(() =>
  import('./ShelfTab').then((module) => ({ default: module.ShelfTab }))
);
const StatsTab = React.lazy(() =>
  import('./StatsTab').then((module) => ({ default: module.StatsTab }))
);
const WallpaperTab = React.lazy(() =>
  import('./WallpaperTab').then((module) => ({ default: module.WallpaperTab }))
);
const NotesTab = React.lazy(() =>
  import('./NotesTab').then((module) => ({ default: module.NotesTab }))
);

interface IslandTabContentProps {
  tab: DashboardTabId;
  systemStats: SystemStats | null;
  speedTest: SpeedTestResult | null;
  controls: React.ComponentProps<typeof IslandControlsType>;
  chat: React.ComponentProps<typeof QuickChatType>;
  clock: React.ComponentProps<typeof ClockTasksTabType>;
  wallpaper: React.ComponentProps<typeof WallpaperTabType>;
  power: React.ComponentProps<typeof PowerTabType>;
  notes: NotesApi;
  onAskFile?: (filePath: string) => void;
  onRunSpeedTest: (durationSeconds: number) => void;
}

const TabFallback: React.FC<{ label?: string }> = ({ label }) => (
  <div className="flex items-center justify-center py-8 text-[10px] text-[var(--aether-text-3)]">
    {label ?? 'Loading…'}
  </div>
);

export const IslandTabContent: React.FC<IslandTabContentProps> = ({
  tab,
  systemStats,
  speedTest,
  controls,
  chat,
  clock,
  wallpaper,
  power,
  notes,
  onAskFile,
  onRunSpeedTest,
}) => {
  if (tab === 'controls') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <IslandControls {...controls} />
      </React.Suspense>
    );
  }
  if (tab === 'chat') {
    return (
      <React.Suspense fallback={<TabFallback label="Loading chat…" />}>
        <QuickChat {...chat} />
      </React.Suspense>
    );
  }
  if (tab === 'calc') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <CalculatorTab />
      </React.Suspense>
    );
  }
  if (tab === 'clock') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <ClockTasksTab {...clock} />
      </React.Suspense>
    );
  }
  if (tab === 'stats') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <StatsTab
          stats={systemStats}
          speedTest={speedTest}
          onRunSpeedTest={onRunSpeedTest}
        />
      </React.Suspense>
    );
  }
  if (tab === 'notes') {
    return (
      <React.Suspense fallback={<TabFallback label="Loading notes…" />}>
        <NotesTab notes={notes} />
      </React.Suspense>
    );
  }
  if (tab === 'wallpaper') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <WallpaperTab {...wallpaper} />
      </React.Suspense>
    );
  }
  if (tab === 'shelf') {
    return (
      <React.Suspense fallback={<TabFallback />}>
        <ShelfTab onAskFile={onAskFile} />
      </React.Suspense>
    );
  }
  return (
    <React.Suspense fallback={<TabFallback />}>
      <PowerTab {...power} />
    </React.Suspense>
  );
};
