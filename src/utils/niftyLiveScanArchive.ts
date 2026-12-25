import type { LiveTradeScanDiagnostic } from './liveTradeExplainer.ts';

export interface NiftyLiveScanRank {
  rank: number;
  symbol: string;
  instrumentToken: string;
  marketDate: string;
  lastCandleTime: string;
  lastCandleTimestamp: number;
  prevCloseDate: string;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  ltp: number;
  gapPct: number;
  intradayChangePct: number;
  dataSource: 'MSTOCK_INTRADAY';
}

export interface NiftyLiveScanResult {
  ok: true;
  marketDate: string;
  dataReceivedAt: string;
  isLiveMStockData: true;
  dataNotice: string;
  readOnlyMode: boolean;
  totalScanned: number;
  ranked: NiftyLiveScanRank[];
  diagnostics: LiveTradeScanDiagnostic[];
}

export interface NiftyLiveScanSummary {
  id: string;
  marketDate: string;
  dataReceivedAt: string;
  savedAt: string;
  rankedCount: number;
  diagnosticCount: number;
}

export interface NiftyLiveScanSnapshot extends NiftyLiveScanSummary, NiftyLiveScanResult {}