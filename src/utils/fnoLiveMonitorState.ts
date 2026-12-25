import {
  getFnoLiveEntryEndTime,
  isValidFnoLiveScanWindow,
  isValidFnoScanWindow,
  isValidFnoScanWindowMode,
  type FnoScanWindowMode
} from './fnoOpeningBreakStrategy.ts';
import { isValidFnoStopLossPct } from './livePeExit.ts';

export interface FnoUnresolvedTrade {
  status: string;
}

export interface FnoMonitoringStartState {
  sessionConnected: boolean;
  scanStartTime: string;
  scanEndTime: string;
  currentTime: string;
}

export interface FnoEntryExecutionInput {
  windowMode: FnoScanWindowMode;
  signalValid: boolean;
  autoPaperTrade: boolean;
  autoLiveTrade: boolean;
  liveGateEnabled: boolean;
}

export function getFnoEntryExecutionModes(input: FnoEntryExecutionInput) {
  const confirmationRequired = input.windowMode === 'CUSTOM' && input.signalValid;
  const automatic = input.windowMode !== 'CUSTOM' && input.signalValid;
  return {
    confirmationRequired,
    paper: automatic && input.autoPaperTrade,
    live: automatic && input.autoLiveTrade && input.liveGateEnabled
  };
}

export function getFnoLiveEntrySettingsError(input: {
  windowMode: unknown;
  scanStartTime: string;
  scanEndTime: string;
  liveEntryEndTime?: string;
  stopLossPct: number;
  userConfirmed: boolean;
}): 'INVALID_WINDOW' | 'INVALID_STOP_LOSS' | 'CONFIRMATION_REQUIRED' | null {
  if (!isValidFnoScanWindowMode(input.windowMode, input.scanStartTime, input.scanEndTime)) return 'INVALID_WINDOW';
  const expectedLiveEnd = getFnoLiveEntryEndTime(input.scanStartTime, input.scanEndTime);
  const liveEntryEndTime = input.liveEntryEndTime || expectedLiveEnd;
  if (!expectedLiveEnd || liveEntryEndTime !== expectedLiveEnd || !isValidFnoLiveScanWindow(input.scanStartTime, liveEntryEndTime)) return 'INVALID_WINDOW';
  if (!isValidFnoStopLossPct(input.stopLossPct)) return 'INVALID_STOP_LOSS';
  if (input.windowMode === 'CUSTOM' && !input.userConfirmed) return 'CONFIRMATION_REQUIRED';
  return null;
}

export function hasFnoUnresolvedPositions(paperTrades: FnoUnresolvedTrade[], liveTrades: FnoUnresolvedTrade[]): boolean {
  return paperTrades.some(trade => trade.status === 'OPEN_PAPER') ||
    liveTrades.some(trade => !['CLOSED', 'ENTRY_REJECTED', 'ENTRY_CANCELLED'].includes(trade.status));
}

export function canStartFnoMonitoring(state: FnoMonitoringStartState): boolean {
  return state.sessionConnected && isValidFnoScanWindow(state.scanStartTime, state.scanEndTime) &&
    state.currentTime < state.scanEndTime;
}