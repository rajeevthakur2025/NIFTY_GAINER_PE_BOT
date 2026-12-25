import { FNO_PE_DEFAULT_STOP_LOSS_PCT, FNO_PE_PROFIT_TARGET_PCT } from './livePeExit.ts';

export type FnoScannerStepState = 'WAITING' | 'ACTIVE' | 'DONE' | 'BLOCKED';

export interface FnoScannerWorkflowInput {
  connected: boolean;
  currentTime: string;
  scanStartTime: string;
  scanEndTime: string;
  liveEntryEndTime?: string;
  scanLoading: boolean;
  scanError: boolean;
  feedError: boolean;
  hasScan: boolean;
  rankingReady: boolean;
  scanMatchesWindow: boolean;
  hasCandidate: boolean;
  monitoring: boolean;
  candlesLoading: boolean;
  hasOpeningPrice: boolean;
  breakConfirmed: boolean;
  hasPeContract: boolean;
  hasOpenPosition: boolean;
  hasOpenPaperPosition?: boolean;
  hasOpenLivePosition?: boolean;
  stopLossPct?: number;
}

export interface FnoScannerWorkflowStep {
  id: 'snapshot' | 'candidate' | 'break' | 'position';
  title: string;
  state: FnoScannerStepState;
  detail: string;
}

export function getFnoScannerWorkflowSteps(input: FnoScannerWorkflowInput): FnoScannerWorkflowStep[] {
  const {
    connected,
    currentTime,
    scanStartTime,
    scanEndTime,
    liveEntryEndTime = '15:30',
    scanLoading,
    scanError,
    feedError,
    hasScan,
    rankingReady,
    scanMatchesWindow,
    hasCandidate,
    monitoring,
    candlesLoading,
    hasOpeningPrice,
    breakConfirmed,
    hasPeContract,
    hasOpenPosition,
    hasOpenPaperPosition = false,
    hasOpenLivePosition = false,
    stopLossPct = FNO_PE_DEFAULT_STOP_LOSS_PCT
  } = input;
  const scanStartMissed = !hasScan && !scanLoading && currentTime > scanStartTime;
  const scanWindowClosed = currentTime >= scanEndTime;
  const liveEntryWindowClosed = currentTime >= liveEntryEndTime;
  const snapshotBlocked = scanError || (hasScan && !rankingReady) || scanStartMissed;
  const positionExitTimes = [
    hasOpenPaperPosition ? `paper end ${scanEndTime}` : '',
    hasOpenLivePosition ? `live hard exit ${liveEntryEndTime}` : ''
  ].filter(Boolean).join(' · ') || `${scanEndTime} IST hard exit`;

  return [
    {
      id: 'snapshot',
      title: 'Capture provider loser list',
      state: !connected || scanError
        ? 'BLOCKED'
        : scanLoading
        ? 'ACTIVE'
        : snapshotBlocked || scanWindowClosed && !hasScan
        ? 'BLOCKED'
        : hasScan && rankingReady && scanMatchesWindow
        ? 'DONE'
        : monitoring || currentTime === scanStartTime
        ? 'ACTIVE'
        : 'WAITING',
      detail: !connected
        ? 'Connect an authenticated MStock Type B session before scanning.'
        : scanError
        ? 'The snapshot failed; resolve the scan message below. No later snapshot is substituted.'
        : scanLoading
        ? 'Requesting MStock’s NSE all-stocks losers and matching them to active F&O instruments.'
        : hasScan && !rankingReady
        ? 'Missing active-F&O mappings or invalid provider data block new entries.'
        : hasScan && scanMatchesWindow
        ? `Captured at ${scanStartTime} IST; this ranking remains fixed for the session.`
        : scanWindowClosed
        ? `The ${scanStartTime} scan window has passed; configure a future session window.`
        : scanStartMissed
        ? `The ${scanStartTime} snapshot minute was missed; no later ranking will be substituted.`
        : currentTime < scanStartTime
        ? `Waiting for ${scanStartTime} IST. Start monitoring before then to capture automatically.`
        : `Start monitoring to capture the ${scanStartTime} IST snapshot.`
    },
    {
      id: 'candidate',
      title: 'Fix the top returned F&O loser',
      state: !hasScan
        ? 'WAITING'
        : !rankingReady
        ? 'BLOCKED'
        : hasCandidate
        ? 'DONE'
        : 'BLOCKED',
      detail: !hasScan
        ? 'This step follows the provider’s NSE losers response.'
        : !rankingReady
        ? 'Missing active-F&O mappings or invalid provider data prevent a reliable selection.'
        : hasCandidate
        ? 'The most negative returned loser matching an active F&O stock is fixed for the session.'
        : 'No eligible F&O stock matched a negative mover in the returned list.'
    },
    {
      id: 'break',
      title: 'Wait for close below open',
      state: !hasCandidate
        ? hasScan && !rankingReady ? 'BLOCKED' : 'WAITING'
        : feedError
        ? 'BLOCKED'
        : breakConfirmed
        ? 'DONE'
        : liveEntryWindowClosed
        ? 'BLOCKED'
        : !monitoring
        ? 'WAITING'
        : candlesLoading || !hasOpeningPrice
        ? 'ACTIVE'
        : 'ACTIVE',
      detail: !hasCandidate
        ? 'A valid provider response with a returned eligible F&O loser is required first.'
        : feedError
        ? 'Fresh current-session candles are unavailable; entry checks are blocked.'
        : breakConfirmed
        ? 'A completed one-minute candle closed strictly below the 09:15 open.'
        : liveEntryWindowClosed
        ? `Fresh regular-session entry data is no longer available after ${liveEntryEndTime} IST.`
        : !monitoring
        ? `Start monitoring to watch ${scanStartTime}–${liveEntryEndTime} IST for fresh entries.`
        : candlesLoading || !hasOpeningPrice
        ? 'Waiting for fresh, date-verified underlying and option candles.'
        : 'Monitoring the fixed #1 loser; an intrabar low alone does not trigger.'
    },
    {
      id: 'position',
      title: 'Validate ATM PE and manage exit',
      state: hasOpenPosition
        ? 'ACTIVE'
        : !hasScan
        ? 'WAITING'
        : !rankingReady || !hasCandidate
        ? 'BLOCKED'
        : feedError && breakConfirmed
        ? 'BLOCKED'
        : hasPeContract
        ? 'ACTIVE'
        : 'WAITING',
      detail: hasOpenPosition
        ? `Position is monitored to +${FNO_PE_PROFIT_TARGET_PCT}% PE target, −${stopLossPct}% stop-loss, or ${positionExitTimes} IST.`
        : !hasScan
        ? 'This step follows the scan-start snapshot.'
        : !rankingReady || !hasCandidate
        ? 'No entry can proceed until a valid provider response has selected a returned F&O loser.'
        : feedError && breakConfirmed
        ? 'PE contract or premium validation failed; no stale value is substituted.'
        : hasPeContract
        ? 'ATM PE is selected; fresh premium, entry mode, and safety gates still apply.'
        : breakConfirmed
        ? 'The break passed; waiting for a fresh nearest-expiry ATM PE contract and premium.'
        : 'This step begins only after the completed-candle break is confirmed.'
    }
  ];
}