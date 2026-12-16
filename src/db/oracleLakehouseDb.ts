import { resolve } from 'node:path';
import {
  Instrument, InstrumentInput,
  Candle, CandleInput, Timeframe,
  Tick, TickInput,
  BhavcopyRow, BhavcopyInput,
  OptionChainSnapshot, OptionChainSnapshotInput,
  OpenContract, OpenContractInput,
  CorporateAction, CorporateActionInput, CorporateActionType,
  MarketCalendar, MarketCalendarInput,
  IngestionLog, IngestionLogInput, IngestionOperation, IngestionStatus,
  CandleQuery, TickQuery, BhavcopyQuery, OptionChainQuery, OpenContractQuery,
  DailyOHLCV, OptionIVSurface
} from './marketDataTypes';

/**
 * Reusable Oracle Cloud Autonomous Database / Lakehouse client for Node.js/TypeScript.
 *
 * Uses the official `oracledb` driver in Thin mode (no Instant Client required).
 * Reads credentials from `.env` / `process.env` (`ORACLE_DB_*`).
 *
 * Install driver when ready:
 *   npm install oracledb
 */

export interface OracleLakehouseConfig {
  user: string;
  password: string;
  connectString: string;
  connectionMode: OracleConnectionMode;
  walletDir?: string;
  walletPassword?: string;
  poolMin?: number;
  poolMax?: number;
  poolIncrement?: number;
  thickMode?: boolean;
}

export type OracleConnectionMode = 'tls' | 'mtls';

export interface OracleCandleRow {
  instrumentId: string;
  timeframe: string;
  candleTsIst: string;
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openInterest?: number;
  dataSource: string;
  ingestedAtUtc?: string;
}

export function loadOracleConfigFromEnv(
  overrides: Partial<OracleLakehouseConfig> = {}
): OracleLakehouseConfig {
  const user = (overrides.user ?? process.env.ORACLE_DB_USER ?? '').trim();
  const password = overrides.password ?? process.env.ORACLE_DB_PASSWORD ?? '';
  const connectString = (
    overrides.connectString ??
    process.env.ORACLE_DB_DSN ??
    process.env.ORACLE_CONNECT_STRING ??
    ''
  ).trim();
  const walletDirValue = (overrides.walletDir ?? process.env.ORACLE_WALLET_DIR ?? '').trim();
  const walletDir = walletDirValue ? resolve(walletDirValue) : undefined;
  const walletPassword = overrides.walletPassword ?? (process.env.ORACLE_WALLET_PASSWORD || undefined);
  const requestedMode = String(
    overrides.connectionMode ?? (walletDir && walletPassword ? 'mtls' : 'tls')
  ).trim().toLowerCase();

  if (!user || !password || !connectString) {
    throw new Error(
      'Missing Oracle DB credentials. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env'
    );
  }
  if (requestedMode !== 'tls' && requestedMode !== 'mtls') {
    throw new Error('Oracle connection mode must be "tls" or "mtls".');
  }
  if (requestedMode === 'mtls' && (!walletDir || !walletPassword)) {
    throw new Error('mTLS requires ORACLE_WALLET_DIR and ORACLE_WALLET_PASSWORD in the server .env file.');
  }

  return {
    user,
    password,
    connectString,
    connectionMode: requestedMode,
    walletDir,
    walletPassword,
    poolMin: overrides.poolMin ?? Number(process.env.ORACLE_POOL_MIN || 1),
    poolMax: overrides.poolMax ?? Number(process.env.ORACLE_POOL_MAX || 5),
    poolIncrement: overrides.poolIncrement ?? 1,
    thickMode: overrides.thickMode ?? process.env.ORACLE_THICK_MODE === 'true'
  };
}

export function buildOraclePoolOptions(config: OracleLakehouseConfig): Record<string, any> {
  const poolOpts: Record<string, any> = {
    user: config.user,
    password: config.password,
    connectString: config.connectString,
    poolMin: config.poolMin ?? 1,
    poolMax: config.poolMax ?? 5,
    poolIncrement: config.poolIncrement ?? 1
  };

  if (config.connectionMode === 'mtls') {
    if (!config.walletDir || !config.walletPassword) {
      throw new Error('mTLS requires ORACLE_WALLET_DIR and ORACLE_WALLET_PASSWORD in the server .env file.');
    }
    poolOpts.configDir = config.walletDir;
    poolOpts.walletLocation = config.walletDir;
    poolOpts.walletPassword = config.walletPassword;
  }

  return poolOpts;
}

export class OracleLakehouseDb {
  private readonly config: OracleLakehouseConfig;
  private oracledbMod: any = null;
  private pool: any = null;
  private poolInitPromise: Promise<any> | null = null;

  constructor(config?: Partial<OracleLakehouseConfig>) {
    this.config = loadOracleConfigFromEnv(config);
  }

  private async loadDriver(): Promise<any> {
    if (this.oracledbMod) return this.oracledbMod;
    let mod: any;
    try {
      // Dynamic import keeps `tsc --noEmit` clean even before `npm install oracledb`
      const pkgName = 'oracledb';
      mod = await import(pkgName);
    } catch {
      throw new Error('Package "oracledb" is not installed. Run: npm install oracledb');
    }
    const oracledb = mod.default ?? mod;
    if (this.config.thickMode && typeof oracledb.initOracleClient === 'function') {
      oracledb.initOracleClient();
    }
    oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
    this.oracledbMod = oracledb;
    return oracledb;
  }

  async initPool(): Promise<any> {
    if (this.pool) return this.pool;
    if (this.poolInitPromise) return this.poolInitPromise;

    this.poolInitPromise = (async () => {
      const oracledb = await this.loadDriver();
      const poolOpts = buildOraclePoolOptions(this.config);
      this.pool = await oracledb.createPool(poolOpts);
      return this.pool;
    })();

    try {
      return await this.poolInitPromise;
    } finally {
      this.poolInitPromise = null;
    }
  }

  async withConnection<T>(fn: (connection: any, oracledb: any) => Promise<T>): Promise<T> {
    const pool = await this.initPool();
    const connection = await pool.getConnection();
    try {
      return await fn(connection, this.oracledbMod);
    } finally {
      await connection.close();
    }
  }

  async healthCheck(): Promise<boolean> {
    return this.withConnection(async conn => {
      const res = await conn.execute('SELECT 1 AS OK FROM DUAL');
      return Array.isArray(res?.rows) && res.rows.length > 0;
    });
  }

  async query<T = Record<string, any>>(sql: string, binds: Record<string, any> | any[] = {}): Promise<T[]> {
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds);
      return (res?.rows ?? []) as T[];
    });
  }

  async execute(
    sql: string,
    binds: Record<string, any> | any[] = {},
    autoCommit = true
  ): Promise<number> {
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { autoCommit });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  /**
   * Idempotent batch upsert into MARKET_CANDLES (aligned with marketDb.ts Oracle DDL).
   */
  async upsertCandles(candles: OracleCandleRow[]): Promise<number> {
    if (!candles.length) return 0;
    const nowUtc = new Date().toISOString();
    const sql = `
      MERGE INTO MARKET_CANDLES tgt
      USING (
        SELECT
          :instrumentId  AS instrument_id,
          :timeframe     AS timeframe,
          :candleTsIst   AS candle_ts_ist,
          :tradeDate     AS trade_date,
          :openPrice     AS open_price,
          :highPrice     AS high_price,
          :lowPrice      AS low_price,
          :closePrice    AS close_price,
          :volume        AS volume,
          :openInterest  AS open_interest,
          :dataSource    AS data_source,
          :ingestedAtUtc AS ingested_at_utc
        FROM DUAL
      ) src
      ON (
        tgt.instrument_id = src.instrument_id
        AND tgt.timeframe = src.timeframe
        AND tgt.candle_ts_ist = src.candle_ts_ist
      )
      WHEN MATCHED THEN UPDATE SET
        tgt.trade_date      = src.trade_date,
        tgt.open_price      = src.open_price,
        tgt.high_price      = src.high_price,
        tgt.low_price       = src.low_price,
        tgt.close_price     = src.close_price,
        tgt.volume          = src.volume,
        tgt.open_interest   = src.open_interest,
        tgt.data_source     = src.data_source,
        tgt.ingested_at_utc = src.ingested_at_utc
      WHEN NOT MATCHED THEN INSERT (
        instrument_id, timeframe, candle_ts_ist, trade_date,
        open_price, high_price, low_price, close_price,
        volume, open_interest, data_source, ingested_at_utc
      ) VALUES (
        src.instrument_id, src.timeframe, src.candle_ts_ist, src.trade_date,
        src.open_price, src.high_price, src.low_price, src.close_price,
        src.volume, src.open_interest, src.data_source, src.ingested_at_utc
      )`;

    const binds = candles.map(c => ({
      instrumentId: c.instrumentId,
      timeframe: c.timeframe,
      candleTsIst: c.candleTsIst,
      tradeDate: c.tradeDate,
      openPrice: c.open,
      highPrice: c.high,
      lowPrice: c.low,
      closePrice: c.close,
      volume: c.volume ?? 0,
      openInterest: c.openInterest ?? 0,
      dataSource: c.dataSource,
      ingestedAtUtc: c.ingestedAtUtc ?? nowUtc
    }));

    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true });
      return Number(res?.rowsAffected ?? candles.length);
    });
  }

  // ============================================
  // MARKET DATA METHODS
  // ============================================

  // --- INSTRUMENTS ---
  async upsertInstrument(inst: InstrumentInput): Promise<number> {
    const sql = `
      MERGE INTO instruments t
      USING (SELECT :symbol symbol, :exchange exchange, :segment segment FROM dual) s
      ON (t.symbol = s.symbol AND t.exchange = s.exchange AND t.segment = s.segment)
      WHEN MATCHED THEN UPDATE SET
        name = :name,
        instrument_type = :instrumentType,
        underlying_symbol = :underlyingSymbol,
        expiry_date = :expiryDate,
        strike_price = :strikePrice,
        option_type = :optionType,
        lot_size = :lotSize,
        tick_size = :tickSize,
        is_active = :isActive,
        is_nifty50 = :isNifty50,
        is_nifty500 = :isNifty500,
        updated_at = CURRENT_TIMESTAMP
      WHEN NOT MATCHED THEN INSERT (
        symbol, name, exchange, segment, instrument_type,
        underlying_symbol, expiry_date, strike_price, option_type,
        lot_size, tick_size, is_active, is_nifty50, is_nifty500
      ) VALUES (
        :symbol, :name, :exchange, :segment, :instrumentType,
        :underlyingSymbol, :expiryDate, :strikePrice, :optionType,
        :lotSize, :tickSize, :isActive, :isNifty50, :isNifty500
      )`;
    const binds = {
      symbol: inst.symbol,
      name: inst.name || null,
      exchange: inst.exchange,
      segment: inst.segment,
      instrumentType: inst.instrumentType,
      underlyingSymbol: inst.underlyingSymbol || null,
      expiryDate: inst.expiryDate || null,
      strikePrice: inst.strikePrice || null,
      optionType: inst.optionType || null,
      lotSize: inst.lotSize || null,
      tickSize: inst.tickSize || null,
      isActive: inst.isActive ? 1 : 0,
      isNifty50: inst.isNifty50 ? 1 : 0,
      isNifty500: inst.isNifty500 ? 1 : 0,
    };
    return this.withConnection(async conn => {
      await conn.execute(sql, binds, { autoCommit: true });
      // Return instrument_id
      const res = await conn.execute(
        `SELECT instrument_id FROM instruments WHERE symbol = :symbol AND exchange = :exchange AND segment = :segment`,
        { symbol: inst.symbol, exchange: inst.exchange, segment: inst.segment }
      );
      return Number(res.rows?.[0]?.[0] ?? 0);
    });
  }

  async bulkUpsertInstruments(instruments: InstrumentInput[]): Promise<number> {
    if (instruments.length === 0) return 0;
    const sql = `
      MERGE INTO instruments t
      USING (SELECT :symbol symbol, :exchange exchange, :segment segment FROM dual) s
      ON (t.symbol = s.symbol AND t.exchange = s.exchange AND t.segment = s.segment)
      WHEN MATCHED THEN UPDATE SET
        name = :name, instrument_type = :instrumentType, underlying_symbol = :underlyingSymbol,
        expiry_date = :expiryDate, strike_price = :strikePrice, option_type = :optionType,
        lot_size = :lotSize, tick_size = :tickSize, is_active = :isActive,
        is_nifty50 = :isNifty50, is_nifty500 = :isNifty500, updated_at = CURRENT_TIMESTAMP
      WHEN NOT MATCHED THEN INSERT (
        symbol, name, exchange, segment, instrument_type,
        underlying_symbol, expiry_date, strike_price, option_type,
        lot_size, tick_size, is_active, is_nifty50, is_nifty500
      ) VALUES (
        :symbol, :name, :exchange, :segment, :instrumentType,
        :underlyingSymbol, :expiryDate, :strikePrice, :optionType,
        :lotSize, :tickSize, :isActive, :isNifty50, :isNifty500
      )`;
    const binds = instruments.map(inst => ({
      symbol: inst.symbol,
      name: inst.name || null,
      exchange: inst.exchange,
      segment: inst.segment,
      instrumentType: inst.instrumentType,
      underlyingSymbol: inst.underlyingSymbol || null,
      expiryDate: inst.expiryDate || null,
      strikePrice: inst.strikePrice || null,
      optionType: inst.optionType || null,
      lotSize: inst.lotSize || null,
      tickSize: inst.tickSize || null,
      isActive: inst.isActive ? 1 : 0,
      isNifty50: inst.isNifty50 ? 1 : 0,
      isNifty500: inst.isNifty500 ? 1 : 0,
    }));
    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true, batchErrors: true });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  async getInstrument(symbol: string, exchange: string = 'NSE', segment: string = 'EQ'): Promise<Instrument | null> {
    const sql = `SELECT * FROM instruments WHERE symbol = :symbol AND exchange = :exchange AND segment = :segment`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { symbol, exchange, segment }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows?.[0] as Instrument ?? null;
    });
  }

  async getInstrumentsByUnderlying(underlying: string, activeOnly: boolean = true): Promise<Instrument[]> {
    let sql = `SELECT * FROM instruments WHERE underlying_symbol = :underlying`;
    if (activeOnly) sql += ` AND is_active = 1`;
    sql += ` ORDER BY expiry_date, strike_price, option_type`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { underlying }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as Instrument[];
    });
  }

  async getNifty50Instruments(): Promise<Instrument[]> {
    const sql = `SELECT * FROM instruments WHERE is_nifty50 = 1 AND is_active = 1 ORDER BY symbol`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, [], { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as Instrument[];
    });
  }

  async getNifty500Instruments(): Promise<Instrument[]> {
    const sql = `SELECT * FROM instruments WHERE is_nifty500 = 1 AND is_active = 1 ORDER BY symbol`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, [], { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as Instrument[];
    });
  }

  // --- CANDLES ---
  async upsertCandlesNew(candles: CandleInput[]): Promise<number> {
    if (candles.length === 0) return 0;
    const sql = `
      MERGE INTO candles t
      USING (SELECT :instrumentId instrument_id, :timeframe timeframe, :timestamp timestamp FROM dual) s
      ON (t.instrument_id = s.instrument_id AND t.timeframe = s.timeframe AND t.timestamp = s.timestamp)
      WHEN MATCHED THEN UPDATE SET
        open_price = :openPrice, high_price = :highPrice, low_price = :lowPrice, close_price = :closePrice,
        volume = :volume, vwap = :vwap, oi = :oi, oi_change = :oiChange,
        is_complete = :isComplete, source = :source
      WHEN NOT MATCHED THEN INSERT (
        instrument_id, timeframe, open_price, high_price, low_price, close_price,
        volume, vwap, oi, oi_change, timestamp, is_complete, source
      ) VALUES (
        :instrumentId, :timeframe, :openPrice, :highPrice, :lowPrice, :closePrice,
        :volume, :vwap, :oi, :oiChange, :timestamp, :isComplete, :source
      )`;
    const binds = candles.map(c => ({
      instrumentId: c.instrumentId,
      timeframe: c.timeframe,
      openPrice: c.openPrice,
      highPrice: c.highPrice,
      lowPrice: c.lowPrice,
      closePrice: c.closePrice,
      volume: c.volume ?? 0,
      vwap: c.vwap ?? null,
      oi: c.oi ?? null,
      oiChange: c.oiChange ?? null,
      timestamp: c.timestamp,
      isComplete: c.isComplete ? 1 : 0,
      source: c.source || 'MSTOCK',
    }));
    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true, batchErrors: true });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  async getCandles(query: CandleQuery): Promise<Candle[]> {
    let sql = `SELECT c.*, i.symbol FROM candles c JOIN instruments i ON c.instrument_id = i.instrument_id WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (query.instrumentId) { sql += ` AND c.instrument_id = :instrumentId`; binds.instrumentId = query.instrumentId; }
    if (query.symbol) { sql += ` AND i.symbol = :symbol`; binds.symbol = query.symbol; }
    if (query.timeframe) { sql += ` AND c.timeframe = :timeframe`; binds.timeframe = query.timeframe; }
    if (query.from) { sql += ` AND c.timestamp >= :from`; binds.from = query.from; }
    if (query.to) { sql += ` AND c.timestamp <= :to`; binds.to = query.to; }
    if (query.onlyComplete) { sql += ` AND c.is_complete = 1`; }
    sql += ` ORDER BY c.timestamp DESC`;
    if (query.limit) { sql += ` FETCH FIRST :limit ROWS ONLY`; binds.limit = query.limit; }
    if (query.offset) { sql += ` OFFSET :offset ROWS`; binds.offset = query.offset; }

    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as Candle[];
    });
  }

  async getLatestCandle(instrumentId: number, timeframe: Timeframe): Promise<Candle | null> {
    const sql = `SELECT * FROM candles WHERE instrument_id = :instrumentId AND timeframe = :timeframe ORDER BY timestamp DESC FETCH FIRST 1 ROW ONLY`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { instrumentId, timeframe }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows?.[0] as Candle ?? null;
    });
  }

  // --- TICKS ---
  async insertTicks(ticks: TickInput[]): Promise<number> {
    if (ticks.length === 0) return 0;
    const sql = `INSERT INTO ticks (instrument_id, price, volume, bid_price, ask_price, bid_qty, ask_qty, oi, timestamp, source)
      VALUES (:instrumentId, :price, :volume, :bidPrice, :askPrice, :bidQty, :askQty, :oi, :timestamp, :source)`;
    const binds = ticks.map(t => ({
      instrumentId: t.instrumentId,
      price: t.price,
      volume: t.volume,
      bidPrice: t.bidPrice ?? null,
      askPrice: t.askPrice ?? null,
      bidQty: t.bidQty ?? null,
      askQty: t.askQty ?? null,
      oi: t.oi ?? null,
      timestamp: t.timestamp,
      source: t.source || 'MSTOCK',
    }));
    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true, batchErrors: true });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  async getTicks(query: TickQuery): Promise<Tick[]> {
    let sql = `SELECT t.*, i.symbol FROM ticks t JOIN instruments i ON t.instrument_id = i.instrument_id WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (query.instrumentId) { sql += ` AND t.instrument_id = :instrumentId`; binds.instrumentId = query.instrumentId; }
    if (query.symbol) { sql += ` AND i.symbol = :symbol`; binds.symbol = query.symbol; }
    if (query.from) { sql += ` AND t.timestamp >= :from`; binds.from = query.from; }
    if (query.to) { sql += ` AND t.timestamp <= :to`; binds.to = query.to; }
    sql += ` ORDER BY t.timestamp DESC`;
    if (query.limit) { sql += ` FETCH FIRST :limit ROWS ONLY`; binds.limit = query.limit; }
    if (query.offset) { sql += ` OFFSET :offset ROWS`; binds.offset = query.offset; }

    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as Tick[];
    });
  }

  // --- BHAVCOPY ---
  async upsertBhavcopy(rows: BhavcopyInput[]): Promise<number> {
    if (rows.length === 0) return 0;
    const sql = `
      MERGE INTO bhavcopy t
      USING (SELECT :tradeDate trade_date, :symbol symbol, :series series,
               :instrumentType instrument_type, :expiryDate expiry_date,
               :strikePrice strike_price, :optionType option_type FROM dual) s
      ON (t.trade_date = s.trade_date AND t.symbol = s.symbol AND t.series = s.series
          AND (t.instrument_type = s.instrument_type OR (t.instrument_type IS NULL AND s.instrument_type IS NULL))
          AND (t.expiry_date = s.expiry_date OR (t.expiry_date IS NULL AND s.expiry_date IS NULL))
          AND (t.strike_price = s.strike_price OR (t.strike_price IS NULL AND s.strike_price IS NULL))
          AND (t.option_type = s.option_type OR (t.option_type IS NULL AND s.option_type IS NULL)))
      WHEN MATCHED THEN UPDATE SET
        open_price = :openPrice, high_price = :highPrice, low_price = :lowPrice, close_price = :closePrice,
        last_price = :lastPrice, prev_close = :prevClose, volume = :volume, value = :value,
        trades = :trades, isin = :isin, oi = :oi, oi_change = :oiChange, underlying = :underlying,
        source_file = :sourceFile
      WHEN NOT MATCHED THEN INSERT (
        trade_date, symbol, series, open_price, high_price, low_price, close_price,
        last_price, prev_close, volume, value, trades, isin,
        instrument_type, expiry_date, strike_price, option_type,
        oi, oi_change, underlying, source_file
      ) VALUES (
        :tradeDate, :symbol, :series, :openPrice, :highPrice, :lowPrice, :closePrice,
        :lastPrice, :prevClose, :volume, :value, :trades, :isin,
        :instrumentType, :expiryDate, :strikePrice, :optionType,
        :oi, :oiChange, :underlying, :sourceFile
      )`;
    const binds = rows.map(r => ({
      tradeDate: r.tradeDate,
      symbol: r.symbol,
      series: r.series,
      openPrice: r.openPrice ?? null,
      highPrice: r.highPrice ?? null,
      lowPrice: r.lowPrice ?? null,
      closePrice: r.closePrice ?? null,
      lastPrice: r.lastPrice ?? null,
      prevClose: r.prevClose ?? null,
      volume: r.volume ?? null,
      value: r.value ?? null,
      trades: r.trades ?? null,
      isin: r.isin ?? null,
      instrumentType: r.instrumentType ?? null,
      expiryDate: r.expiryDate ?? null,
      strikePrice: r.strikePrice ?? null,
      optionType: r.optionType ?? null,
      oi: r.oi ?? null,
      oiChange: r.oiChange ?? null,
      underlying: r.underlying ?? null,
      sourceFile: r.sourceFile ?? null,
    }));
    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true, batchErrors: true });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  async getBhavcopy(query: BhavcopyQuery): Promise<BhavcopyRow[]> {
    let sql = `SELECT * FROM bhavcopy WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (query.tradeDate) { sql += ` AND trade_date = :tradeDate`; binds.tradeDate = query.tradeDate; }
    if (query.fromDate) { sql += ` AND trade_date >= :fromDate`; binds.fromDate = query.fromDate; }
    if (query.toDate) { sql += ` AND trade_date <= :toDate`; binds.toDate = query.toDate; }
    if (query.symbol) { sql += ` AND symbol = :symbol`; binds.symbol = query.symbol; }
    if (query.series) { sql += ` AND series = :series`; binds.series = query.series; }
    if (query.instrumentType) { sql += ` AND instrument_type = :instrumentType`; binds.instrumentType = query.instrumentType; }
    if (query.underlying) { sql += ` AND underlying = :underlying`; binds.underlying = query.underlying; }
    sql += ` ORDER BY trade_date DESC, symbol`;
    if (query.limit) { sql += ` FETCH FIRST :limit ROWS ONLY`; binds.limit = query.limit; }
    if (query.offset) { sql += ` OFFSET :offset ROWS`; binds.offset = query.offset; }

    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as BhavcopyRow[];
    });
  }

  // --- OPTION CHAIN ---
  async upsertOptionChainSnapshots(snapshots: OptionChainSnapshotInput[]): Promise<number> {
    if (snapshots.length === 0) return 0;
    const sql = `
      MERGE INTO option_chain_snapshots t
      USING (SELECT :underlyingSymbol underlying_symbol, :expiryDate expiry_date,
               :strikePrice strike_price, :optionType option_type, :snapshotTime snapshot_time FROM dual) s
      ON (t.underlying_symbol = s.underlying_symbol AND t.expiry_date = s.expiry_date
          AND t.strike_price = s.strike_price AND t.option_type = s.option_type
          AND t.snapshot_time = s.snapshot_time)
      WHEN MATCHED THEN UPDATE SET
        instrument_id = :instrumentId, iv = :iv, delta = :delta, gamma = :gamma,
        theta = :theta, vega = :vega, last_price = :lastPrice, bid_price = :bidPrice,
        ask_price = :askPrice, bid_qty = :bidQty, ask_qty = :askQty, volume = :volume,
        oi = :oi, oi_change = :oiChange, oi_change_pct = :oiChangePct, vwap = :vwap,
        source = :source
      WHEN NOT MATCHED THEN INSERT (
        underlying_symbol, expiry_date, strike_price, option_type, instrument_id,
        iv, delta, gamma, theta, vega, last_price, bid_price, ask_price,
        bid_qty, ask_qty, volume, oi, oi_change, oi_change_pct, vwap,
        snapshot_time, source
      ) VALUES (
        :underlyingSymbol, :expiryDate, :strikePrice, :optionType, :instrumentId,
        :iv, :delta, :gamma, :theta, :vega, :lastPrice, :bidPrice, :askPrice,
        :bidQty, :askQty, :volume, :oi, :oiChange, :oiChangePct, :vwap,
        :snapshotTime, :source
      )`;
    const binds = snapshots.map(s => ({
      underlyingSymbol: s.underlyingSymbol,
      expiryDate: s.expiryDate,
      strikePrice: s.strikePrice,
      optionType: s.optionType,
      instrumentId: s.instrumentId ?? null,
      iv: s.iv ?? null,
      delta: s.delta ?? null,
      gamma: s.gamma ?? null,
      theta: s.theta ?? null,
      vega: s.vega ?? null,
      lastPrice: s.lastPrice ?? null,
      bidPrice: s.bidPrice ?? null,
      askPrice: s.askPrice ?? null,
      bidQty: s.bidQty ?? null,
      askQty: s.askQty ?? null,
      volume: s.volume ?? null,
      oi: s.oi ?? null,
      oiChange: s.oiChange ?? null,
      oiChangePct: s.oiChangePct ?? null,
      vwap: s.vwap ?? null,
      snapshotTime: s.snapshotTime,
      source: s.source || 'MSTOCK',
    }));
    return this.withConnection(async conn => {
      const res = await conn.executeMany(sql, binds, { autoCommit: true, batchErrors: true });
      return Number(res?.rowsAffected ?? 0);
    });
  }

  async getOptionChain(query: OptionChainQuery): Promise<OptionChainSnapshot[]> {
    let sql = `SELECT * FROM option_chain_snapshots WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (query.underlyingSymbol) { sql += ` AND underlying_symbol = :underlyingSymbol`; binds.underlyingSymbol = query.underlyingSymbol; }
    if (query.expiryDate) { sql += ` AND expiry_date = :expiryDate`; binds.expiryDate = query.expiryDate; }
    if (query.strikePrice !== undefined) { sql += ` AND strike_price = :strikePrice`; binds.strikePrice = query.strikePrice; }
    if (query.optionType) { sql += ` AND option_type = :optionType`; binds.optionType = query.optionType; }
    if (query.fromTime) { sql += ` AND snapshot_time >= :fromTime`; binds.fromTime = query.fromTime; }
    if (query.toTime) { sql += ` AND snapshot_time <= :toTime`; binds.toTime = query.toTime; }
    sql += ` ORDER BY snapshot_time DESC, strike_price, option_type`;
    if (query.limit) { sql += ` FETCH FIRST :limit ROWS ONLY`; binds.limit = query.limit; }
    if (query.offset) { sql += ` OFFSET :offset ROWS`; binds.offset = query.offset; }

    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as OptionChainSnapshot[];
    });
  }

  async getLatestOptionChain(underlyingSymbol: string, expiryDate: Date): Promise<OptionChainSnapshot[]> {
    const sql = `
      SELECT * FROM option_chain_snapshots
      WHERE underlying_symbol = :underlyingSymbol
        AND expiry_date = :expiryDate
        AND snapshot_time = (SELECT MAX(snapshot_time) FROM option_chain_snapshots
                              WHERE underlying_symbol = :underlyingSymbol AND expiry_date = :expiryDate)
      ORDER BY strike_price, option_type`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { underlyingSymbol, expiryDate }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as OptionChainSnapshot[];
    });
  }

  // --- OPEN CONTRACTS ---
  async upsertOpenContract(contract: OpenContractInput): Promise<number> {
    const sql = `
      MERGE INTO open_contracts t
      USING (SELECT :instrumentId instrument_id FROM dual) s
      ON (t.instrument_id = s.instrument_id AND t.is_active = 1)
      WHEN MATCHED THEN UPDATE SET
        quantity = :quantity, avg_entry_price = :avgEntryPrice, current_price = :currentPrice,
        unrealized_pnl = :unrealizedPnl, realized_pnl = :realizedPnl,
        strategy_name = :strategyName, last_update_time = CURRENT_TIMESTAMP,
        is_active = :isActive, notes = :notes, updated_at = CURRENT_TIMESTAMP
      WHEN NOT MATCHED THEN INSERT (
        instrument_id, quantity, avg_entry_price, current_price, unrealized_pnl,
        realized_pnl, strategy_name, entry_time, is_active, notes
      ) VALUES (
        :instrumentId, :quantity, :avgEntryPrice, :currentPrice, :unrealizedPnl,
        :realizedPnl, :strategyName, :entryTime, :isActive, :notes
      )`;
    const binds = {
      instrumentId: contract.instrumentId,
      quantity: contract.quantity,
      avgEntryPrice: contract.avgEntryPrice,
      currentPrice: contract.currentPrice ?? null,
      unrealizedPnl: contract.unrealizedPnl ?? null,
      realizedPnl: contract.realizedPnl ?? 0,
      strategyName: contract.strategyName ?? null,
      entryTime: contract.entryTime,
      isActive: contract.isActive ? 1 : 0,
      notes: contract.notes ?? null,
    };
    return this.withConnection(async conn => {
      await conn.execute(sql, binds, { autoCommit: true });
      const res = await conn.execute(
        `SELECT contract_id FROM open_contracts WHERE instrument_id = :instrumentId AND is_active = 1`,
        { instrumentId: contract.instrumentId }
      );
      return Number(res.rows?.[0]?.[0] ?? 0);
    });
  }

  async getOpenContracts(query: OpenContractQuery): Promise<OpenContract[]> {
    let sql = `SELECT oc.*, i.symbol FROM open_contracts oc JOIN instruments i ON oc.instrument_id = i.instrument_id WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (query.instrumentId) { sql += ` AND oc.instrument_id = :instrumentId`; binds.instrumentId = query.instrumentId; }
    if (query.symbol) { sql += ` AND i.symbol = :symbol`; binds.symbol = query.symbol; }
    if (query.strategyName) { sql += ` AND oc.strategy_name = :strategyName`; binds.strategyName = query.strategyName; }
    if (query.isActive !== undefined) { sql += ` AND oc.is_active = :isActive`; binds.isActive = query.isActive ? 1 : 0; }
    sql += ` ORDER BY oc.entry_time DESC`;
    if (query.limit) { sql += ` FETCH FIRST :limit ROWS ONLY`; binds.limit = query.limit; }
    if (query.offset) { sql += ` OFFSET :offset ROWS`; binds.offset = query.offset; }

    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as OpenContract[];
    });
  }

  async closeOpenContract(instrumentId: number, realizedPnl: number): Promise<number> {
    const sql = `UPDATE open_contracts SET is_active = 0, realized_pnl = :realizedPnl, last_update_time = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE instrument_id = :instrumentId AND is_active = 1`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { instrumentId, realizedPnl }, { autoCommit: true });
      return Number(res.rowsAffected ?? 0);
    });
  }

  // --- CORPORATE ACTIONS ---
  async upsertCorporateAction(action: CorporateActionInput): Promise<number> {
    const sql = `
      MERGE INTO corporate_actions t
      USING (SELECT :symbol symbol, :exDate ex_date, :actionType action_type FROM dual) s
      ON (t.symbol = s.symbol AND t.ex_date = s.ex_date AND t.action_type = s.action_type)
      WHEN MATCHED THEN UPDATE SET
        ratio_numerator = :ratioNumerator, ratio_denominator = :ratioDenominator,
        dividend_amount = :dividendAmount, record_date = :recordDate, description = :description
      WHEN NOT MATCHED THEN INSERT (
        symbol, ex_date, action_type, ratio_numerator, ratio_denominator,
        dividend_amount, record_date, description
      ) VALUES (
        :symbol, :exDate, :actionType, :ratioNumerator, :ratioDenominator,
        :dividendAmount, :recordDate, :description
      )`;
    const binds = {
      symbol: action.symbol,
      exDate: action.exDate,
      actionType: action.actionType,
      ratioNumerator: action.ratioNumerator ?? null,
      ratioDenominator: action.ratioDenominator ?? null,
      dividendAmount: action.dividendAmount ?? null,
      recordDate: action.recordDate ?? null,
      description: action.description ?? null,
    };
    return this.withConnection(async conn => {
      await conn.execute(sql, binds, { autoCommit: true });
      return 1;
    });
  }

  async getUnprocessedCorporateActions(): Promise<CorporateAction[]> {
    const sql = `SELECT * FROM corporate_actions WHERE is_processed = 0 ORDER BY ex_date`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, [], { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as CorporateAction[];
    });
  }

  async markCorporateActionProcessed(actionId: number): Promise<void> {
    const sql = `UPDATE corporate_actions SET is_processed = 1 WHERE action_id = :actionId`;
    return this.withConnection(async conn => {
      await conn.execute(sql, { actionId }, { autoCommit: true });
    });
  }

  // --- MARKET CALENDAR ---
  async upsertMarketCalendar(cal: MarketCalendarInput): Promise<void> {
    const sql = `
      MERGE INTO market_calendar t
      USING (SELECT :tradeDate trade_date, :exchange exchange FROM dual) s
      ON (t.trade_date = s.trade_date AND t.exchange = s.exchange)
      WHEN MATCHED THEN UPDATE SET
        is_trading_day = :isTradingDay, session_type = :sessionType, description = :description
      WHEN NOT MATCHED THEN INSERT (trade_date, exchange, is_trading_day, session_type, description)
      VALUES (:tradeDate, :exchange, :isTradingDay, :sessionType, :description)`;
    const binds = {
      tradeDate: cal.tradeDate,
      exchange: cal.exchange,
      isTradingDay: cal.isTradingDay ? 1 : 0,
      sessionType: cal.sessionType || 'NORMAL',
      description: cal.description ?? null,
    };
    return this.withConnection(async conn => {
      await conn.execute(sql, binds, { autoCommit: true });
    });
  }

  async isTradingDay(date: Date, exchange: string = 'NSE'): Promise<boolean> {
    const sql = `SELECT is_trading_day FROM market_calendar WHERE trade_date = :date AND exchange = :exchange`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { date, exchange });
      return Number(res.rows?.[0]?.[0] ?? 1) === 1;
    });
  }

  // --- INGESTION LOG ---
  async logIngestion(log: IngestionLogInput): Promise<void> {
    const sql = `INSERT INTO data_ingestion_log (table_name, operation, records_processed, records_inserted, records_updated, records_failed, start_time, end_time, status, error_message, source)
      VALUES (:tableName, :operation, :recordsProcessed, :recordsInserted, :recordsUpdated, :recordsFailed, :startTime, :endTime, :status, :errorMessage, :source)`;
    const binds = {
      tableName: log.tableName,
      operation: log.operation,
      recordsProcessed: log.recordsProcessed ?? 0,
      recordsInserted: log.recordsInserted ?? 0,
      recordsUpdated: log.recordsUpdated ?? 0,
      recordsFailed: log.recordsFailed ?? 0,
      startTime: log.startTime,
      endTime: log.endTime ?? null,
      status: log.status,
      errorMessage: log.errorMessage ?? null,
      source: log.source ?? null,
    };
    return this.withConnection(async conn => {
      await conn.execute(sql, binds, { autoCommit: true });
    });
  }

  async getIngestionLogs(tableName?: string, limit: number = 100): Promise<IngestionLog[]> {
    let sql = `SELECT * FROM data_ingestion_log WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (tableName) { sql += ` AND table_name = :tableName`; binds.tableName = tableName; }
    sql += ` ORDER BY start_time DESC FETCH FIRST :limit ROWS ONLY`;
    binds.limit = limit;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, binds, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as IngestionLog[];
    });
  }

  // --- ANALYTICS ---
  async getDailyOHLCV(symbol: string, from: Date, to: Date, timeframe: Timeframe = '1d'): Promise<DailyOHLCV[]> {
    const sql = `
      SELECT i.symbol, c.timestamp::DATE as trade_date, c.timeframe,
        FIRST_VALUE(c.open_price) OVER (PARTITION BY i.instrument_id, c.timeframe, c.timestamp::DATE ORDER BY c.timestamp) as open_price,
        MAX(c.high_price) as high_price, MIN(c.low_price) as low_price,
        LAST_VALUE(c.close_price) OVER (PARTITION BY i.instrument_id, c.timeframe, c.timestamp::DATE ORDER BY c.timestamp
          ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) as close_price,
        SUM(c.volume) as volume, AVG(c.vwap) as vwap
      FROM candles c JOIN instruments i ON c.instrument_id = i.instrument_id
      WHERE i.symbol = :symbol AND c.timeframe = :timeframe AND c.timestamp >= :from AND c.timestamp <= :to
      GROUP BY i.symbol, c.timestamp::DATE, c.timeframe
      ORDER BY trade_date DESC`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { symbol, timeframe, from, to }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as DailyOHLCV[];
    });
  }

  async getOptionIVSurface(underlyingSymbol: string, expiryDate: Date): Promise<OptionIVSurface[]> {
    const sql = `
      SELECT underlying_symbol, expiry_date, strike_price, option_type,
        AVG(iv) as avg_iv, MIN(iv) as min_iv, MAX(iv) as max_iv,
        COUNT(*) as snapshot_count, MAX(snapshot_time) as last_snapshot
      FROM option_chain_snapshots
      WHERE underlying_symbol = :underlyingSymbol AND expiry_date = :expiryDate AND iv IS NOT NULL
      GROUP BY underlying_symbol, expiry_date, strike_price, option_type
      ORDER BY strike_price, option_type`;
    return this.withConnection(async conn => {
      const res = await conn.execute(sql, { underlyingSymbol, expiryDate }, { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT });
      return res.rows as OptionIVSurface[];
    });
  }

  // --- SCHEMA INITIALIZATION ---
  async initializeMarketDataSchema(): Promise<void> {
    // This would read and execute the marketDataSchema.sql file
    // For now, just log that schema should be initialized
    console.log('[MarketData] Schema initialization should be run via SQL*Plus or migration tool');
    console.log('[MarketData] Run: sqlplus user/pass@db @src/db/marketDataSchema.sql');
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.close(5);
      this.pool = null;
    }
  }
}

let sharedOracleDb: OracleLakehouseDb | null = null;

export function getOracleLakehouseDb(): OracleLakehouseDb {
  if (!sharedOracleDb) {
    sharedOracleDb = new OracleLakehouseDb();
  }
  return sharedOracleDb;
}
