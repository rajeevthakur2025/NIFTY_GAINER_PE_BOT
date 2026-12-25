export type FnoScanProgressPhase =
  | 'CONNECTING'
  | 'PREPARING'
  | 'FETCHING_MARKET_MOVERS'
  | 'RANKING'
  | 'COMPLETE'
  | 'FAILED';

export interface FnoScanProgress {
  phase: FnoScanProgressPhase;
  completed: number;
  total: number;
  currentSymbols: string[];
  startedAt: number;
  updatedAt: number;
  error?: string;
}

export interface FnoScanProgressView {
  title: string;
  detail: string;
  percentage: number | null;
  elapsedSeconds: number;
}

export function getFnoScanProgressView(progress: FnoScanProgress, now: number): FnoScanProgressView {
  const completed = Math.max(0, Math.min(progress.completed, progress.total));
  const percentage = progress.total > 0
    ? Math.floor((completed / progress.total) * 100)
    : null;
  const elapsedSeconds = Math.floor(Math.max(0, now - progress.startedAt) / 1000);

  switch (progress.phase) {
    case 'CONNECTING':
      return {
        title: 'Contacting scan service',
        detail: 'Request sent. Waiting for the server to start the F&O comparison.',
        percentage: null,
        elapsedSeconds
      };
    case 'PREPARING':
      return {
        title: 'Preparing eligible F&O universe',
        detail: 'Loading the current instrument master and identifying NSE stocks with active F&O contracts.',
        percentage: null,
        elapsedSeconds
      };
    case 'FETCHING_MARKET_MOVERS':
      return {
        title: 'Loading NSE all-stocks losers',
        detail: 'Requesting MStock’s returned loser list, then matching it to active NSE F&O contracts.',
        percentage: null,
        elapsedSeconds
      };
    case 'RANKING':
      return {
        title: 'Ranking returned F&O losers',
        detail: 'Sorting eligible matches by MStock’s provider percentage change.',
        percentage: 100,
        elapsedSeconds
      };
    case 'COMPLETE':
      return {
        title: `Snapshot captured · ${completed}/${progress.total}`,
        detail: 'The scan-start ranking is fixed for this session; it will not be re-ranked.',
        percentage: 100,
        elapsedSeconds
      };
    case 'FAILED':
      return {
        title: 'Scan could not be completed',
        detail: progress.error || 'The server could not finish the F&O comparison.',
        percentage: null,
        elapsedSeconds
      };
  }
}