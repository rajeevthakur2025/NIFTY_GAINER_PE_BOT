// Shared MStock / live PE trade types (moved verbatim from server.ts)
interface MStockSession {
  sessionId: string;
  apiKey: string;
  clientCode: string;
  password: string;
  totpSecret: string;
  apiType: 'typea' | 'typeb';
  accessToken: string | null;
  pendingRequestToken: string | null;
  authenticated: boolean;
  createdAt: number;
}

interface ScripRecord {
  token: string;
  symbol: string;
  name: string;
  expiry: string;
  strike: number;
  lotSize: number;
  instrumentType: string;
  exchange: string;
}

type LivePeTradeStatus =
  | 'ENTRY_SUBMITTING'
  | 'ENTRY_UNCONFIRMED'
  | 'ENTRY_PENDING'
  | 'ENTRY_CANCEL_PENDING'
  | 'ENTRY_REJECTED'
  | 'ENTRY_CANCELLED'
  | 'OPEN'
  | 'EXIT_UNCONFIRMED'
  | 'EXIT_PENDING'
  | 'EXIT_REJECTED'
  | 'CLOSED';

interface LivePeTrade {
  id: string;
  clientCodeHash: string;
  sessionId: string | null;
  tradeDate: string;
  underlyingSymbol: string;
  strategyType?: 'NIFTY_OPENING_DROP' | 'FNO_OPENING_BREAK' | 'POC_FNO_OPEN_BREAK';
  rank: number;
  peSymbol: string;
  peToken: string;
  lotSize: number;
  quantity: number;
  openingDropPct: number;
  openingGapPct?: number | null;
  waitMinutes: number;
  targetProfitPct: number;
  entryStartTime: string;
  entryEndTime: string;
  entryAtMs: number;
  entryFilledAtMs: number | null;
  exitAtMs: number;
  hardExitAtMs: number;
  entryOrderId: string | null;
  entryOrderTag: string;
  entryFilledQty: number;
  entryAveragePrice: number | null;
  currentPrice: number | null;
  currentPriceAsOfMs?: number | null;
  exitOrderId: string | null;
  exitOrderTag: string;
  exitFilledQty: number;
  exitAveragePrice: number | null;
  status: LivePeTradeStatus;
  exitReason: string | null;
  error: string | null;
  isManaging: boolean;
}

export type { MStockSession, ScripRecord, LivePeTradeStatus, LivePeTrade };
