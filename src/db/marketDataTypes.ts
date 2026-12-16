/**
 * Market Data Type Definitions for Oracle Lakehouse
 * Extends existing types with persistent market data structures
 */

import { OracleConnectionMode } from './oracleLakehouseDb';

// ============================================
// INSTRUMENT MASTER
// ============================================

export interface Instrument {
  instrumentId: number;
  symbol: string;
  name: string | null;
  exchange: 'NSE' | 'BSE';
  segment: 'EQ' | 'FO' | 'CDS';
  instrumentType: 'EQ' | 'FUT' | 'CE' | 'PE';
  underlyingSymbol: string | null;
  expiryDate: Date | null;
  strikePrice: number | null;
  optionType: 'CE' | 'PE' | null;
  lotSize: number | null;
  tickSize: number | null;
  isActive: boolean;
  isNifty50: boolean;
  isNifty500: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface InstrumentInput {
  symbol: string;
  name?: string;
  exchange: 'NSE' | 'BSE';
  segment: 'EQ' | 'FO' | 'CDS';
  instrumentType: 'EQ' | 'FUT' | 'CE' | 'PE';
  underlyingSymbol?: string;
  expiryDate?: Date;
  strikePrice?: number;
  optionType?: 'CE' | 'PE';
  lotSize?: number;
  tickSize?: number;
  isActive?: boolean;
  isNifty50?: boolean;
  isNifty500?: boolean;
}

// ============================================
// CANDLE / OHLCV DATA
// ============================================

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w';

export interface Candle {
  candleId: number;
  instrumentId: number;
  timeframe: Timeframe;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  volume: number;
  vwap: number | null;
  oi: number | null;
  oiChange: number | null;
  timestamp: Date;
  isComplete: boolean;
  source: string;
  createdAt: Date;
}

export interface CandleInput {
  instrumentId: number;
  timeframe: Timeframe;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  volume?: number;
  vwap?: number;
  oi?: number;
  oiChange?: number;
  timestamp: Date;
  isComplete?: boolean;
  source?: string;
}

// ============================================
// TICK DATA
// ============================================

export interface Tick {
  tickId: number;
  instrumentId: number;
  price: number;
  volume: number;
  bidPrice: number | null;
  askPrice: number | null;
  bidQty: number | null;
  askQty: number | null;
  oi: number | null;
  timestamp: Date;
  source: string;
  createdAt: Date;
}

export interface TickInput {
  instrumentId: number;
  price: number;
  volume: number;
  bidPrice?: number;
  askPrice?: number;
  bidQty?: number;
  askQty?: number;
  oi?: number;
  timestamp: Date;
  source?: string;
}

// ============================================
// BHAVCOPY
// ============================================

export interface BhavcopyRow {
  bhavcopyId: number;
  tradeDate: Date;
  symbol: string;
  series: string;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  closePrice: number | null;
  lastPrice: number | null;
  prevClose: number | null;
  volume: number | null;
  value: number | null;
  trades: number | null;
  isin: string | null;
  instrumentType: string | null;
  expiryDate: Date | null;
  strikePrice: number | null;
  optionType: 'CE' | 'PE' | null;
  oi: number | null;
  oiChange: number | null;
  underlying: string | null;
  sourceFile: string | null;
  createdAt: Date;
}

export interface BhavcopyInput {
  tradeDate: Date;
  symbol: string;
  series: string;
  openPrice?: number;
  highPrice?: number;
  lowPrice?: number;
  closePrice?: number;
  lastPrice?: number;
  prevClose?: number;
  volume?: number;
  value?: number;
  trades?: number;
  isin?: string;
  instrumentType?: string;
  expiryDate?: Date;
  strikePrice?: number;
  optionType?: 'CE' | 'PE';
  oi?: number;
  oiChange?: number;
  underlying?: string;
  sourceFile?: string;
}

// ============================================
// OPTION CHAIN SNAPSHOTS
// ============================================

export interface OptionChainSnapshot {
  snapshotId: number;
  underlyingSymbol: string;
  expiryDate: Date;
  strikePrice: number;
  optionType: 'CE' | 'PE';
  instrumentId: number | null;
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  lastPrice: number | null;
  bidPrice: number | null;
  askPrice: number | null;
  bidQty: number | null;
  askQty: number | null;
  volume: number | null;
  oi: number | null;
  oiChange: number | null;
  oiChangePct: number | null;
  vwap: number | null;
  snapshotTime: Date;
  source: string;
  createdAt: Date;
}

export interface OptionChainSnapshotInput {
  underlyingSymbol: string;
  expiryDate: Date;
  strikePrice: number;
  optionType: 'CE' | 'PE';
  instrumentId?: number;
  iv?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
  lastPrice?: number;
  bidPrice?: number;
  askPrice?: number;
  bidQty?: number;
  askQty?: number;
  volume?: number;
  oi?: number;
  oiChange?: number;
  oiChangePct?: number;
  vwap?: number;
  snapshotTime: Date;
  source?: string;
}

// ============================================
// OPEN CONTRACTS / POSITIONS
// ============================================

export interface OpenContract {
  contractId: number;
  instrumentId: number;
  quantity: number;
  avgEntryPrice: number;
  currentPrice: number | null;
  unrealizedPnl: number | null;
  realizedPnl: number;
  strategyName: string | null;
  entryTime: Date;
  lastUpdateTime: Date;
  isActive: boolean;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OpenContractInput {
  instrumentId: number;
  quantity: number;
  avgEntryPrice: number;
  currentPrice?: number;
  unrealizedPnl?: number;
  realizedPnl?: number;
  strategyName?: string;
  entryTime: Date;
  isActive?: boolean;
  notes?: string;
}

// ============================================
// CORPORATE ACTIONS
// ============================================

export type CorporateActionType = 'SPLIT' | 'BONUS' | 'DIVIDEND' | 'MERGER' | 'RIGHTS';

export interface CorporateAction {
  actionId: number;
  symbol: string;
  exDate: Date;
  actionType: CorporateActionType;
  ratioNumerator: number | null;
  ratioDenominator: number | null;
  dividendAmount: number | null;
  recordDate: Date | null;
  description: string | null;
  isProcessed: boolean;
  createdAt: Date;
}

export interface CorporateActionInput {
  symbol: string;
  exDate: Date;
  actionType: CorporateActionType;
  ratioNumerator?: number;
  ratioDenominator?: number;
  dividendAmount?: number;
  recordDate?: Date;
  description?: string;
}

// ============================================
// MARKET CALENDAR
// ============================================

export interface MarketCalendar {
  calendarId: number;
  tradeDate: Date;
  exchange: 'NSE' | 'BSE';
  isTradingDay: boolean;
  sessionType: 'NORMAL' | 'MORNING' | 'EVENING' | 'BLOCK';
  description: string | null;
}

export interface MarketCalendarInput {
  tradeDate: Date;
  exchange: 'NSE' | 'BSE';
  isTradingDay?: boolean;
  sessionType?: 'NORMAL' | 'MORNING' | 'EVENING' | 'BLOCK';
  description?: string;
}

// ============================================
// DATA INGESTION LOG
// ============================================

export type IngestionOperation = 'INSERT' | 'UPDATE' | 'MERGE' | 'DELETE';
export type IngestionStatus = 'SUCCESS' | 'PARTIAL' | 'FAILED';

export interface IngestionLog {
  logId: number;
  tableName: string;
  operation: IngestionOperation;
  recordsProcessed: number;
  recordsInserted: number;
  recordsUpdated: number;
  recordsFailed: number;
  startTime: Date;
  endTime: Date | null;
  status: IngestionStatus;
  errorMessage: string | null;
  source: string | null;
  createdAt: Date;
}

export interface IngestionLogInput {
  tableName: string;
  operation: IngestionOperation;
  recordsProcessed?: number;
  recordsInserted?: number;
  recordsUpdated?: number;
  recordsFailed?: number;
  startTime: Date;
  endTime?: Date;
  status: IngestionStatus;
  errorMessage?: string;
  source?: string;
}

// ============================================
// QUERY FILTERS & PAGINATION
// ============================================

export interface CandleQuery {
  instrumentId?: number;
  symbol?: string;
  timeframe?: Timeframe;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
  onlyComplete?: boolean;
}

export interface TickQuery {
  instrumentId?: number;
  symbol?: string;
  from?: Date;
  to?: Date;
  limit?: number;
  offset?: number;
}

export interface BhavcopyQuery {
  tradeDate?: Date;
  fromDate?: Date;
  toDate?: Date;
  symbol?: string;
  series?: string;
  instrumentType?: string;
  underlying?: string;
  limit?: number;
  offset?: number;
}

export interface OptionChainQuery {
  underlyingSymbol?: string;
  expiryDate?: Date;
  strikePrice?: number;
  optionType?: 'CE' | 'PE';
  fromTime?: Date;
  toTime?: Date;
  limit?: number;
  offset?: number;
}

export interface OpenContractQuery {
  instrumentId?: number;
  symbol?: string;
  strategyName?: string;
  isActive?: boolean;
  limit?: number;
  offset?: number;
}

// ============================================
// AGGREGATION RESULTS
// ============================================

export interface DailyOHLCV {
  symbol: string;
  tradeDate: Date;
  timeframe: Timeframe;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  volume: number;
  vwap: number;
}

export interface OptionIVSurface {
  underlyingSymbol: string;
  expiryDate: Date;
  strikePrice: number;
  optionType: 'CE' | 'PE';
  avgIv: number;
  minIv: number;
  maxIv: number;
  snapshotCount: number;
  lastSnapshot: Date;
}

// ============================================
// ORACLE CONFIG EXTENSION
// ============================================

export interface MarketDataOracleConfig {
  user: string;
  password: string;
  connectString: string;
  poolMin: number;
  poolMax: number;
  poolIncrement: number;
  connectionMode: OracleConnectionMode;
  // Market data specific
  enablePartitioning: boolean;
  candleRetentionDays: number;
  tickRetentionDays: number;
  bhavcopyRetentionDays: number;
}