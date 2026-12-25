import { resolve } from 'node:path';
import crypto from 'node:crypto';
import {
  Instrument, InstrumentInput,
  Candle, CandleInput, Timeframe,
  Tick, TickInput,
  OptionChainSnapshot, OptionChainSnapshotInput,
  OpenContract, OpenContractInput,
  CorporateAction, CorporateActionInput,
  MarketCalendar, MarketCalendarInput,
  IngestionLog, IngestionLogInput,
  CandleQuery, TickQuery, OptionChainQuery, OpenContractQuery,
  DailyOHLCV, OptionIVSurface
} from './marketDataTypes';
import {
  OCI_RAW_DDL_STATEMENTS,
  OCI_RAW_TABLES,
  OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES,
  OciRawTableName
} from './ociRawSchema';

/**
 * Reusable Oracle Cloud Autonomous Database / Lakehouse client for Node.js/TypeScript.
 *
 * Uses the official `oracledb` driver in Thin mode (no Instant Client required).
 * Reads credentials from `.env` / `process.env` (`ORACLE_DB_*`).
 */

export function isOracleConfigured(): boolean {
  const user = (process.env.ORACLE_DB_USER ?? '').trim();
  const password = process.env.ORACLE_DB_PASSWORD ?? '';
  const connectString = (
    process.env.ORACLE_DB_DSN ??
    process.env.ORACLE_CONNECT_STRING ??
    ''
  ).trim();
  return Boolean(user && password && connectString);
}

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

  /** Expose the oracledb module for OUT_FORMAT_OBJECT etc. */
  get oracledb(): any {
    return this.oracledbMod;
  }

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

  // --- RAW / BRONZE LANDING TABLES (PHASE 1) ---

  async ensureRawTables(): Promise<{
    created: string[];
    alreadyExists: string[];
    errors: Array<{ object: string; error: string }>;
  }> {
    const created: string[] = [];
    const alreadyExists: string[] = [];
    const errors: Array<{ object: string; error: string }> = [];

    await this.withConnection(async conn => {
      for (const stmt of OCI_RAW_DDL_STATEMENTS) {
        try {
          await conn.execute(stmt.sql, [], { autoCommit: true });
          created.push(stmt.name);
        } catch (err: any) {
          const code = Number(err?.errorNum ?? 0);
          const msg = String(err?.message || err || '');
          // ORA-00955: name already used by an existing object; ORA-01408: such column list already indexed
          if (code === 955 || code === 1408 || /ORA-00955|ORA-01408/i.test(msg)) {
            alreadyExists.push(stmt.name);
          } else {
            errors.push({ object: stmt.name, error: msg });
          }
        }
      }
    });

    return { created, alreadyExists, errors };
  }

  async getNseEquityBhavcopyCloses(tradeDate: string, symbols: string[]): Promise<Array<{ symbol: string; close: number }>> {
    const parsedDate = new Date(`${tradeDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tradeDate) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== tradeDate) {
      throw new Error('Invalid Bhavcopy trade date.');
    }

    const normalizedSymbols = Array.from(new Set(
      symbols.map(symbol => String(symbol || '').trim().toUpperCase()).filter(Boolean)
    ));
    if (normalizedSymbols.length === 0) return [];

    const binds: Record<string, any> = { tradeDate };
    const symbolParams = normalizedSymbols.map((symbol, index) => {
      const key = `symbol${index}`;
      binds[key] = symbol;
      return `:${key}`;
    });

    return this.withConnection(async (conn, oracledb) => {
      const dateTypeResult = await conn.execute(
        `SELECT data_type FROM user_tab_columns WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY' AND column_name = 'TRADE_DATE'`,
        [],
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      const tradeDateType = String(
        dateTypeResult?.rows?.[0]?.DATA_TYPE ?? dateTypeResult?.rows?.[0]?.data_type ?? ''
      ).toUpperCase();
      const tradeDatePredicate = ['CHAR', 'VARCHAR2', 'NCHAR', 'NVARCHAR2'].includes(tradeDateType)
        ? 'SUBSTR(trade_date, 1, 10) = :tradeDate'
        : "trade_date >= TO_DATE(:tradeDate, 'YYYY-MM-DD') AND trade_date < TO_DATE(:tradeDate, 'YYYY-MM-DD') + 1";
      const result = await conn.execute(
        `SELECT UPPER(TRIM(symbol)) AS SYMBOL, MIN(close_price) AS CLOSE_PRICE
         FROM RAW_NSE_BSE_BHAVCOPY
         WHERE ${tradeDatePredicate}
           AND UPPER(TRIM(exchange_code)) = 'NSE'
           AND UPPER(TRIM(source_dataset)) = 'NSE_EQ'
           AND UPPER(TRIM(series)) = 'EQ'
           AND UPPER(TRIM(symbol)) IN (${symbolParams.join(', ')})
           AND close_price > 0
         GROUP BY UPPER(TRIM(symbol))
         HAVING COUNT(DISTINCT close_price) = 1`,
        binds,
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      return (result?.rows || []).flatMap((row: any) => {
        const symbol = String(row.SYMBOL ?? row.symbol ?? '').trim().toUpperCase();
        const close = Number(row.CLOSE_PRICE ?? row.close_price);
        return symbol && Number.isFinite(close) && close > 0 ? [{ symbol, close }] : [];
      });
    });
  }

  async getRawTableStatus(): Promise<{
    configured: boolean;
    connected: boolean;
    rawTablesReady: boolean;
    tables: Record<string, {
      exists: boolean;
      rows: number;
      availableDays: number;
      minDate: string | null;
      maxDate: string | null;
      monthlyCoverage: Array<{ month: string; availableDays: number }>;
      schemaCompatible?: boolean;
      schemaError?: string;
    }>;
    dateRange: { minDate: string | null; maxDate: string | null };
    recentRuns: any[];
    error?: string;
  }> {
    const tables: Record<string, {
      exists: boolean;
      rows: number;
      availableDays: number;
      minDate: string | null;
      maxDate: string | null;
      monthlyCoverage: Array<{ month: string; availableDays: number }>;
      schemaCompatible?: boolean;
      schemaError?: string;
    }> = {};
    const dateExpressions: Record<OciRawTableName, string> = {
      RAW_MSTOCK_CANDLES: 'trade_date',
      RAW_MSTOCK_OHLC: 'trade_date',
      RAW_MSTOCK_SCRIP_MASTER: 'snapshot_date',
      RAW_MSTOCK_QUOTES: 'SUBSTR(quote_ts_ist, 1, 10)',
      RAW_NSE_BSE_BHAVCOPY: "TO_CHAR(TRUNC(trade_date), 'YYYY-MM-DD')",
      RAW_INGESTION_RUNS: 'trade_date'
    };
    const monthExpressions: Record<OciRawTableName, string> = {
      RAW_MSTOCK_CANDLES: 'SUBSTR(trade_date, 1, 7)',
      RAW_MSTOCK_OHLC: 'SUBSTR(trade_date, 1, 7)',
      RAW_MSTOCK_SCRIP_MASTER: 'SUBSTR(snapshot_date, 1, 7)',
      RAW_MSTOCK_QUOTES: 'SUBSTR(quote_ts_ist, 1, 7)',
      RAW_NSE_BSE_BHAVCOPY: "TO_CHAR(TRUNC(trade_date, 'MM'), 'YYYY-MM')",
      RAW_INGESTION_RUNS: 'SUBSTR(trade_date, 1, 7)'
    };
    for (const tbl of OCI_RAW_TABLES) {
      tables[tbl] = { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] };
    }

    return this.withConnection(async conn => {
      const existingRes = await conn.execute(
        `SELECT table_name FROM user_tables WHERE table_name IN ('RAW_MSTOCK_CANDLES','RAW_MSTOCK_OHLC','RAW_MSTOCK_SCRIP_MASTER','RAW_MSTOCK_QUOTES','RAW_NSE_BSE_BHAVCOPY','RAW_INGESTION_RUNS')`
      );
      const existingSet = new Set<string>(
        (existingRes?.rows || []).map((r: any) => String(r.TABLE_NAME || r.table_name || '').toUpperCase())
      );
      let bhavcopyTradeDateIsText = false;
      if (existingSet.has('RAW_NSE_BSE_BHAVCOPY')) {
        const tradeDateTypeRes = await conn.execute(
          `SELECT data_type FROM user_tab_columns WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY' AND column_name = 'TRADE_DATE'`,
          [],
          { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT }
        );
        const tradeDateType = String(
          tradeDateTypeRes?.rows?.[0]?.DATA_TYPE ?? tradeDateTypeRes?.rows?.[0]?.data_type ?? ''
        ).toUpperCase();
        bhavcopyTradeDateIsText = ['CHAR', 'VARCHAR2', 'NCHAR', 'NVARCHAR2'].includes(tradeDateType);
      }

      for (const tbl of OCI_RAW_TABLES) {
        if (existingSet.has(tbl)) {
          tables[tbl].exists = true;
          const dateExpression = tbl === 'RAW_NSE_BSE_BHAVCOPY' && bhavcopyTradeDateIsText
            ? 'SUBSTR(trade_date, 1, 10)'
            : dateExpressions[tbl];
          const monthExpression = tbl === 'RAW_NSE_BSE_BHAVCOPY' && bhavcopyTradeDateIsText
            ? 'SUBSTR(trade_date, 1, 7)'
            : monthExpressions[tbl];
          const statsRes = await conn.execute(
            `SELECT ${monthExpression} AS MONTH_KEY,
                    COUNT(*) AS ROW_COUNT,
                    COUNT(DISTINCT ${dateExpression}) AS AVAILABLE_DAYS,
                    MIN(${dateExpression}) AS MIN_D,
                    MAX(${dateExpression}) AS MAX_D
             FROM ${tbl}
             GROUP BY ${monthExpression}
             ORDER BY MONTH_KEY`
          );
          const monthlyRows = statsRes?.rows || [];
          const formatDate = (value: any): string | null => {
            if (value === null || value === undefined || value === '') return null;
            return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
          };
          tables[tbl].rows = monthlyRows.reduce((total: number, row: any) =>
            total + Number(row.ROW_COUNT ?? row.row_count ?? 0), 0);
          tables[tbl].availableDays = monthlyRows.reduce((total: number, row: any) =>
            total + Number(row.AVAILABLE_DAYS ?? row.available_days ?? 0), 0);
          const dates = monthlyRows.flatMap((row: any) => [
            formatDate(row.MIN_D ?? row.min_d),
            formatDate(row.MAX_D ?? row.max_d)
          ]).filter((value: string | null): value is string => value !== null).sort();
          tables[tbl].minDate = dates[0] || null;
          tables[tbl].maxDate = dates[dates.length - 1] || null;
          tables[tbl].monthlyCoverage = monthlyRows
            .map((row: any) => ({
              month: String(row.MONTH_KEY ?? row.month_key ?? '').slice(0, 7),
              availableDays: Number(row.AVAILABLE_DAYS ?? row.available_days ?? 0)
            }))
            .filter((entry: { month: string }) => /^\d{4}-\d{2}$/.test(entry.month));
        }
      }

      if (tables.RAW_NSE_BSE_BHAVCOPY.exists) {
        const columnsRes = await conn.execute(
          `SELECT column_name, data_type, nullable FROM user_tab_columns WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY'`,
          [],
          { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT }
        );
        const actualColumns = new Map<string, { dataType: string; nullable: string }>(
          (columnsRes?.rows || []).map((row: any): [string, { dataType: string; nullable: string }] => [
            String(row.COLUMN_NAME ?? row.column_name ?? '').toUpperCase(),
            {
              dataType: String(row.DATA_TYPE ?? row.data_type ?? '').toUpperCase(),
              nullable: String(row.NULLABLE ?? row.nullable ?? '').toUpperCase()
            }
          ])
        );
        const missing = Object.keys(OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES).filter(column => !actualColumns.has(column));
        const mismatched = Object.entries(OCI_RAW_NSE_BSE_BHAVCOPY_COLUMN_TYPES)
          .filter(([column, expectedType]) => actualColumns.has(column) && actualColumns.get(column)?.dataType !== expectedType)
          .map(([column, expectedType]) => `${column} expected ${expectedType}, found ${actualColumns.get(column)?.dataType}`);
        const primaryKeyRes = await conn.execute(
          `SELECT column_name FROM user_cons_columns WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY' AND constraint_name IN (SELECT constraint_name FROM user_constraints WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY' AND constraint_type = 'P')`,
          [],
          { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT }
        );
        const primaryKeyColumns = new Set<string>(
          (primaryKeyRes?.rows || []).map((row: any) => String(row.COLUMN_NAME ?? row.column_name ?? '').toUpperCase())
        );
        const keyIsPrimary = primaryKeyColumns.size === 1 && primaryKeyColumns.has('SOURCE_RECORD_KEY');
        const keyIsRequired = actualColumns.get('SOURCE_RECORD_KEY')?.nullable === 'N';
        tables.RAW_NSE_BSE_BHAVCOPY.schemaCompatible =
          missing.length === 0 && mismatched.length === 0 && keyIsPrimary && keyIsRequired;
        if (missing.length || mismatched.length || !keyIsPrimary || !keyIsRequired) {
          tables.RAW_NSE_BSE_BHAVCOPY.schemaError = [
            missing.length ? `missing columns: ${missing.join(', ')}` : '',
            mismatched.length ? `type mismatches: ${mismatched.join('; ')}` : '',
            !keyIsPrimary || !keyIsRequired ? 'SOURCE_RECORD_KEY must be the non-null primary key' : ''
          ].filter(Boolean).join('; ');
        }
      }

      let recentRuns: any[] = [];
      if (tables.RAW_INGESTION_RUNS.exists) {
        const runsRes = await conn.execute(
          `SELECT run_id, trade_date, data_source, run_type, target_table, status, instruments_count, rows_written, started_at_utc, finished_at_utc
           FROM RAW_INGESTION_RUNS
           ORDER BY started_at_utc DESC
           FETCH FIRST 25 ROWS ONLY`
        );
        recentRuns = (runsRes?.rows || []).map((r: any) => ({
          run_id: r.RUN_ID ?? r.run_id,
          trade_date: r.TRADE_DATE ?? r.trade_date,
          data_source: r.DATA_SOURCE ?? r.data_source,
          run_type: r.RUN_TYPE ?? r.run_type,
          target_table: r.TARGET_TABLE ?? r.target_table,
          status: r.STATUS ?? r.status,
          instruments_count: Number(r.INSTRUMENTS_COUNT ?? r.instruments_count ?? 0),
          rows_written: Number(r.ROWS_WRITTEN ?? r.rows_written ?? 0),
          started_at_utc: r.STARTED_AT_UTC ?? r.started_at_utc,
          finished_at_utc: r.FINISHED_AT_UTC ?? r.finished_at_utc
        }));
      }

      const rawTablesReady = OCI_RAW_TABLES.every(tbl => tables[tbl].exists) &&
        tables.RAW_NSE_BSE_BHAVCOPY.schemaCompatible !== false;
      return {
        configured: true,
        connected: true,
        rawTablesReady,
        tables,
        dateRange: {
          minDate: tables.RAW_MSTOCK_CANDLES.minDate,
          maxDate: tables.RAW_MSTOCK_CANDLES.maxDate
        },
        recentRuns
      };
    });
  }

  async verifyRawBatch(
    tableName: string,
    batchId: string
  ): Promise<{ rows: number; schemaName: string | null }> {
    const table = String(tableName || '').toUpperCase();
    if (table !== 'RAW_MSTOCK_CANDLES' && table !== 'RAW_MSTOCK_OHLC') {
      throw new Error(`Unsupported raw persistence table: ${table || '(empty)'}`);
    }

    return this.withConnection(async conn => {
      const result = await conn.execute(
        `SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS SCHEMA_NAME, COUNT(*) AS ROW_COUNT FROM ${table} WHERE batch_id = :batchId`,
        { batchId },
        { outFormat: this.oracledbMod.OUT_FORMAT_OBJECT }
      );
      const row = result?.rows?.[0] || {};
      const rawSchemaName = row.SCHEMA_NAME ?? row.schema_name;
      return {
        rows: Number(row.ROW_COUNT ?? row.row_count ?? 0),
        schemaName: rawSchemaName ? String(rawSchemaName) : null
      };
    });
  }

  async upsertRawCandles(params: {
    exchange: string;
    token: string;
    tradingSymbol: string;
    underlyingSymbol?: string;
    timeframe: string;
    dataSource: string;
    candles: any[];
    lotSize?: number;
    batchId?: string;
  }): Promise<{ candlesWritten: number }> {
    if (!Array.isArray(params.candles) || params.candles.length === 0) {
      return { candlesWritten: 0 };
    }
    const nowUtc = new Date().toISOString();
    const exchange = String(params.exchange || 'NSE').toUpperCase().slice(0, 12);
    const token = String(params.token || '0').slice(0, 32);
    const tradingSymbol = String(params.tradingSymbol || `${token}`).toUpperCase().slice(0, 64);
    const underlyingSymbol = String(params.underlyingSymbol || tradingSymbol.replace(/-EQ$/i, '')).toUpperCase().slice(0, 32);
    const timeframe = String(params.timeframe || '1M').toUpperCase().slice(0, 16);
    const dataSource = String(params.dataSource || 'MSTOCK').slice(0, 32);
    const batchId = params.batchId ? String(params.batchId).slice(0, 64) : null;
    const lotSize = Number(params.lotSize || 1);

    const binds: any[] = [];
    for (const c of params.candles) {
      const vals = Array.isArray(c)
        ? c
        : [c?.timestamp ?? c?.time, c?.open, c?.high, c?.low, c?.close, c?.volume, c?.oi ?? c?.openInterest];
      const ts = String(vals[0] || '').trim();
      const open = Number(vals[1]);
      const high = Number(vals[2]);
      const low = Number(vals[3]);
      const close = Number(vals[4]);
      const volume = Number(vals[5] || 0);
      const openInterest = Number(vals[6] || 0);
      if (!ts || !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close) || open <= 0 || close <= 0) {
        continue;
      }
      const tradeDate = /^\d{4}-\d{2}-\d{2}/.test(ts) ? ts.slice(0, 10) : nowUtc.slice(0, 10);
      binds.push({
        exchangeCode: exchange,
        symbolToken: token,
        tradingSymbol,
        underlyingSymbol,
        timeframe,
        candleTsIst: ts.slice(0, 32),
        tradeDate,
        openPrice: open,
        highPrice: high,
        lowPrice: low,
        closePrice: close,
        volume: Number.isFinite(volume) ? volume : 0,
        openInterest: Number.isFinite(openInterest) ? openInterest : 0,
        lotSize: Number.isFinite(lotSize) && lotSize > 0 ? lotSize : 1,
        dataSource,
        batchId,
        ingestedAtUtc: nowUtc
      });
    }

    if (binds.length === 0) return { candlesWritten: 0 };

    const sql = `
      MERGE INTO RAW_MSTOCK_CANDLES tgt
      USING (
        SELECT
          :exchangeCode     AS exchange_code,
          :symbolToken      AS symbol_token,
          :timeframe        AS timeframe,
          :candleTsIst      AS candle_ts_ist
        FROM DUAL
      ) src
      ON (
        tgt.exchange_code = src.exchange_code
        AND tgt.symbol_token = src.symbol_token
        AND tgt.timeframe = src.timeframe
        AND tgt.candle_ts_ist = src.candle_ts_ist
      )
      WHEN MATCHED THEN UPDATE SET
        tgt.trading_symbol    = :tradingSymbol,
        tgt.underlying_symbol = :underlyingSymbol,
        tgt.trade_date        = :tradeDate,
        tgt.open_price        = :openPrice,
        tgt.high_price        = :highPrice,
        tgt.low_price         = :lowPrice,
        tgt.close_price       = :closePrice,
        tgt.volume            = :volume,
        tgt.open_interest     = :openInterest,
        tgt.lot_size          = :lotSize,
        tgt.data_source       = :dataSource,
        tgt.batch_id          = :batchId,
        tgt.ingested_at_utc   = :ingestedAtUtc
      WHEN NOT MATCHED THEN INSERT (
        exchange_code, symbol_token, trading_symbol, underlying_symbol, timeframe,
        candle_ts_ist, trade_date, open_price, high_price, low_price, close_price,
        volume, open_interest, lot_size, data_source, batch_id, ingested_at_utc
      ) VALUES (
        :exchangeCode, :symbolToken, :tradingSymbol, :underlyingSymbol, :timeframe,
        :candleTsIst, :tradeDate, :openPrice, :highPrice, :lowPrice, :closePrice,
        :volume, :openInterest, :lotSize, :dataSource, :batchId, :ingestedAtUtc
      )`;

    let totalWritten = 0;
    const chunkSize = 1000;
    await this.withConnection(async conn => {
      for (let i = 0; i < binds.length; i += chunkSize) {
        const chunk = binds.slice(i, i + chunkSize);
        const result = await conn.executeMany(sql, chunk, { autoCommit: true });
        totalWritten += Number(result?.rowsAffected ?? 0);
      }
    });

    return { candlesWritten: totalWritten };
  }

  async upsertRawOhlc(params: {
    exchange: string;
    token: string;
    tradingSymbol: string;
    underlyingSymbol?: string;
    dataSource: string;
    rows: any[];
    lotSize?: number;
    batchId?: string;
  }): Promise<{ rowsWritten: number }> {
    if (!Array.isArray(params.rows) || params.rows.length === 0) {
      return { rowsWritten: 0 };
    }
    const nowUtc = new Date().toISOString();
    const exchange = String(params.exchange || 'NSE').toUpperCase().slice(0, 12);
    const token = String(params.token || '0').slice(0, 32);
    const tradingSymbol = String(params.tradingSymbol || `${token}`).toUpperCase().slice(0, 64);
    const underlyingSymbol = String(params.underlyingSymbol || tradingSymbol.replace(/-EQ$/i, '')).toUpperCase().slice(0, 32);
    const dataSource = String(params.dataSource || 'MSTOCK').slice(0, 32);
    const batchId = params.batchId ? String(params.batchId).slice(0, 64) : null;
    const lotSize = Number(params.lotSize || 1);
    const binds: any[] = [];

    for (const row of params.rows) {
      const values = Array.isArray(row)
        ? row
        : [row?.timestamp ?? row?.time ?? row?.date, row?.open, row?.high, row?.low, row?.close];
      const dateValue = String(values[0] || '').trim().slice(0, 10);
      const [year, month, day] = dateValue.split('-').map(Number);
      const parsedDate = new Date(Date.UTC(year, month - 1, day));
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ||
        parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day
      ) continue;

      const open = Number(values[1]);
      const high = Number(values[2]);
      const low = Number(values[3]);
      const close = Number(values[4]);
      if (![open, high, low, close].every(value => Number.isFinite(value) && value > 0)) continue;

      binds.push({
        exchangeCode: exchange,
        symbolToken: token,
        tradingSymbol,
        underlyingSymbol,
        tradeDate: dateValue,
        openPrice: open,
        highPrice: high,
        lowPrice: low,
        closePrice: close,
        lotSize: Number.isFinite(lotSize) && lotSize > 0 ? lotSize : 1,
        dataSource,
        batchId,
        ingestedAtUtc: nowUtc
      });
    }

    if (binds.length === 0) return { rowsWritten: 0 };

    const sql = `
      MERGE INTO RAW_MSTOCK_OHLC tgt
      USING (
        SELECT :exchangeCode AS exchange_code, :symbolToken AS symbol_token, :tradeDate AS trade_date
        FROM DUAL
      ) src
      ON (
        tgt.exchange_code = src.exchange_code
        AND tgt.symbol_token = src.symbol_token
        AND tgt.trade_date = src.trade_date
      )
      WHEN MATCHED THEN UPDATE SET
        tgt.trading_symbol    = :tradingSymbol,
        tgt.underlying_symbol = :underlyingSymbol,
        tgt.open_price        = :openPrice,
        tgt.high_price        = :highPrice,
        tgt.low_price         = :lowPrice,
        tgt.close_price       = :closePrice,
        tgt.lot_size          = :lotSize,
        tgt.data_source       = :dataSource,
        tgt.batch_id          = :batchId,
        tgt.ingested_at_utc   = :ingestedAtUtc
      WHEN NOT MATCHED THEN INSERT (
        exchange_code, symbol_token, trading_symbol, underlying_symbol, trade_date,
        open_price, high_price, low_price, close_price, lot_size, data_source, batch_id, ingested_at_utc
      ) VALUES (
        :exchangeCode, :symbolToken, :tradingSymbol, :underlyingSymbol, :tradeDate,
        :openPrice, :highPrice, :lowPrice, :closePrice, :lotSize, :dataSource, :batchId, :ingestedAtUtc
      )`;

    let totalWritten = 0;
    const chunkSize = 1000;
    await this.withConnection(async conn => {
      for (let i = 0; i < binds.length; i += chunkSize) {
        const chunk = binds.slice(i, i + chunkSize);
        const result = await conn.executeMany(sql, chunk, { autoCommit: true });
        totalWritten += Number(result?.rowsAffected ?? 0);
      }
    });

    return { rowsWritten: totalWritten };
  }

  async upsertRawScripMaster(
    records: Array<{
      token: string;
      symbol: string;
      name?: string;
      expiry?: string;
      strike?: number;
      lotSize?: number;
      instrumentType?: string;
      exchange?: string;
    }>,
    snapshotDate: string,
    brokerSource = 'MSTOCK'
  ): Promise<{ recordsUpserted: number }> {
    if (!records.length) return { recordsUpserted: 0 };
    const nowUtc = new Date().toISOString();
    const cleanSource = String(brokerSource || 'MSTOCK').slice(0, 24);
    const cleanDate = String(snapshotDate).slice(0, 10);

    const binds = records
      .filter(r => r && r.token && r.symbol)
      .map(r => {
        const exch = String(r.exchange || 'NSE').toUpperCase().slice(0, 12);
        const sym = String(r.symbol).toUpperCase().slice(0, 64);
        const underlying = sym.replace(/-EQ$/i, '').replace(/\d{2}[A-Z]{3}.*$/, '').slice(0, 32) || sym.slice(0, 32);
        return {
          snapshotDate: cleanDate,
          brokerSource: cleanSource,
          exchangeCode: exch,
          symbolToken: String(r.token).slice(0, 32),
          tradingSymbol: sym,
          instrumentName: (r.name || sym).slice(0, 200),
          segmentType: exch === 'NFO' || exch === 'BFO' ? 'FO' : 'EQ',
          instrumentType: String(r.instrumentType || (exch === 'NFO' ? 'OPT' : 'EQ')).slice(0, 16),
          underlyingSymbol: underlying,
          expiryDate: r.expiry ? String(r.expiry).slice(0, 16) : null,
          strikePrice: r.strike && Number(r.strike) > 0 ? Number(r.strike) : null,
          lotSize: Number(r.lotSize || 1) > 0 ? Number(r.lotSize) : 1,
          ingestedAtUtc: nowUtc
        };
      });

    if (!binds.length) return { recordsUpserted: 0 };

    const sql = `
      MERGE INTO RAW_MSTOCK_SCRIP_MASTER tgt
      USING (
        SELECT
          :snapshotDate AS snapshot_date,
          :brokerSource AS broker_source,
          :exchangeCode AS exchange_code,
          :symbolToken  AS symbol_token
        FROM DUAL
      ) src
      ON (
        tgt.snapshot_date = src.snapshot_date
        AND tgt.broker_source = src.broker_source
        AND tgt.exchange_code = src.exchange_code
        AND tgt.symbol_token = src.symbol_token
      )
      WHEN MATCHED THEN UPDATE SET
        tgt.trading_symbol    = :tradingSymbol,
        tgt.instrument_name   = :instrumentName,
        tgt.segment_type      = :segmentType,
        tgt.instrument_type   = :instrumentType,
        tgt.underlying_symbol = :underlyingSymbol,
        tgt.expiry_date       = :expiryDate,
        tgt.strike_price      = :strikePrice,
        tgt.lot_size          = :lotSize,
        tgt.ingested_at_utc   = :ingestedAtUtc
      WHEN NOT MATCHED THEN INSERT (
        snapshot_date, broker_source, exchange_code, symbol_token, trading_symbol,
        instrument_name, segment_type, instrument_type, underlying_symbol,
        expiry_date, strike_price, lot_size, ingested_at_utc
      ) VALUES (
        :snapshotDate, :brokerSource, :exchangeCode, :symbolToken, :tradingSymbol,
        :instrumentName, :segmentType, :instrumentType, :underlyingSymbol,
        :expiryDate, :strikePrice, :lotSize, :ingestedAtUtc
      )`;

    let totalUpserted = 0;
    const chunkSize = 1000;
    await this.withConnection(async conn => {
      for (let i = 0; i < binds.length; i += chunkSize) {
        const chunk = binds.slice(i, i + chunkSize);
        await conn.executeMany(sql, chunk, { autoCommit: true });
        totalUpserted += chunk.length;
      }
    });

    return { recordsUpserted: totalUpserted };
  }

  async insertRawQuote(params: {
    exchange: string;
    token: string;
    tradingSymbol: string;
    quoteMode: string;
    ltp?: number | null;
    open?: number | null;
    high?: number | null;
    low?: number | null;
    close?: number | null;
    volume?: number | null;
    quoteTsIst?: string | null;
    rawPayload: unknown;
    dataSource: string;
  }): Promise<{ quoteId: string }> {
    const quoteId = crypto.randomUUID();
    const nowUtc = new Date().toISOString();
    const sql = `
      INSERT INTO RAW_MSTOCK_QUOTES (
        quote_id, exchange_code, symbol_token, trading_symbol, quote_mode,
        ltp, open_price, high_price, low_price, close_price, volume,
        quote_ts_ist, raw_payload_json, data_source, ingested_at_utc
      ) VALUES (
        :quoteId, :exchangeCode, :symbolToken, :tradingSymbol, :quoteMode,
        :ltp, :openPrice, :highPrice, :lowPrice, :closePrice, :volume,
        :quoteTsIst, :rawPayloadJson, :dataSource, :ingestedAtUtc
      )`;

    await this.execute(sql, {
      quoteId,
      exchangeCode: String(params.exchange || 'NSE').toUpperCase().slice(0, 12),
      symbolToken: String(params.token || '0').slice(0, 32),
      tradingSymbol: String(params.tradingSymbol || '').toUpperCase().slice(0, 64),
      quoteMode: String(params.quoteMode || 'OHLC').toUpperCase().slice(0, 16),
      ltp: params.ltp ?? null,
      openPrice: params.open ?? null,
      highPrice: params.high ?? null,
      lowPrice: params.low ?? null,
      closePrice: params.close ?? null,
      volume: params.volume ?? 0,
      quoteTsIst: params.quoteTsIst ? String(params.quoteTsIst).slice(0, 32) : nowUtc,
      rawPayloadJson: JSON.stringify(params.rawPayload ?? {}),
      dataSource: String(params.dataSource || 'MSTOCK_DOWNLOADER').slice(0, 32),
      ingestedAtUtc: nowUtc
    });

    return { quoteId };
  }

  async recordRawIngestionRun(run: {
    tradeDate: string;
    dataSource: string;
    runType: string;
    targetTable: string;
    status: string;
    instrumentsCount: number;
    rowsWritten: number;
    startedAtUtc?: string;
    details?: Record<string, unknown>;
  }): Promise<string> {
    const runId = crypto.randomUUID();
    const nowUtc = new Date().toISOString();
    const sql = `
      INSERT INTO RAW_INGESTION_RUNS (
        run_id, trade_date, data_source, run_type, target_table, status,
        instruments_count, rows_written, started_at_utc, finished_at_utc, details_json
      ) VALUES (
        :runId, :tradeDate, :dataSource, :runType, :targetTable, :status,
        :instrumentsCount, :rowsWritten, :startedAtUtc, :finishedAtUtc, :detailsJson
      )`;

    await this.execute(sql, {
      runId,
      tradeDate: String(run.tradeDate || nowUtc.slice(0, 10)).slice(0, 10),
      dataSource: String(run.dataSource || 'MSTOCK').slice(0, 32),
      runType: String(run.runType || 'INGEST').slice(0, 32),
      targetTable: String(run.targetTable || 'RAW_MSTOCK_CANDLES').slice(0, 32),
      status: String(run.status || 'SUCCESS').slice(0, 16),
      instrumentsCount: Number(run.instrumentsCount || 0),
      rowsWritten: Number(run.rowsWritten || 0),
      startedAtUtc: String(run.startedAtUtc || nowUtc).slice(0, 32),
      finishedAtUtc: nowUtc,
      detailsJson: run.details ? JSON.stringify(run.details) : null
    });

    return runId;
  }

  async queryRawCandles(filters: {
    symbol?: string;
    timeframe?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }): Promise<any[]> {
    let sql = `
      SELECT exchange_code, symbol_token, trading_symbol, underlying_symbol, timeframe,
             candle_ts_ist, trade_date, open_price, high_price, low_price, close_price,
             volume, open_interest, lot_size, data_source, batch_id, ingested_at_utc
      FROM RAW_MSTOCK_CANDLES
      WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (filters.symbol?.trim()) {
      sql += ` AND (UPPER(trading_symbol) LIKE :symPattern OR UPPER(underlying_symbol) LIKE :symPattern)`;
      binds.symPattern = `%${filters.symbol.trim().toUpperCase()}%`;
    }
    if (filters.timeframe?.trim()) {
      sql += ` AND UPPER(timeframe) = :tf`;
      binds.tf = filters.timeframe.trim().toUpperCase();
    }
    if (filters.startDate?.trim()) {
      sql += ` AND trade_date >= :startDate`;
      binds.startDate = filters.startDate.trim();
    }
    if (filters.endDate?.trim()) {
      sql += ` AND trade_date <= :endDate`;
      binds.endDate = filters.endDate.trim();
    }
    const maxRows = Math.min(Math.max(1, Number(filters.limit || 200)), 2000);
    sql += ` ORDER BY candle_ts_ist DESC FETCH FIRST ${maxRows} ROWS ONLY`;

    const rows = await this.query<Record<string, any>>(sql, binds);
    return rows.map(r => ({
      exchange_code: r.EXCHANGE_CODE ?? r.exchange_code,
      symbol_token: r.SYMBOL_TOKEN ?? r.symbol_token,
      trading_symbol: r.TRADING_SYMBOL ?? r.trading_symbol,
      underlying_symbol: r.UNDERLYING_SYMBOL ?? r.underlying_symbol,
      timeframe: r.TIMEFRAME ?? r.timeframe,
      candle_ts_ist: r.CANDLE_TS_IST ?? r.candle_ts_ist,
      trade_date: r.TRADE_DATE ?? r.trade_date,
      open_price: Number(r.OPEN_PRICE ?? r.open_price ?? 0),
      high_price: Number(r.HIGH_PRICE ?? r.high_price ?? 0),
      low_price: Number(r.LOW_PRICE ?? r.low_price ?? 0),
      close_price: Number(r.CLOSE_PRICE ?? r.close_price ?? 0),
      volume: Number(r.VOLUME ?? r.volume ?? 0),
      open_interest: Number(r.OPEN_INTEREST ?? r.open_interest ?? 0),
      lot_size: Number(r.LOT_SIZE ?? r.lot_size ?? 1),
      data_source: r.DATA_SOURCE ?? r.data_source,
      batch_id: r.BATCH_ID ?? r.batch_id,
      ingested_at_utc: r.INGESTED_AT_UTC ?? r.ingested_at_utc
    }));
  }

  async queryRawInstruments(filters: {
    search?: string;
    exchange?: string;
    limit?: number;
  }): Promise<any[]> {
    let sql = `
      SELECT snapshot_date, broker_source, exchange_code, symbol_token, trading_symbol,
             instrument_name, segment_type, instrument_type, underlying_symbol,
             expiry_date, strike_price, lot_size, ingested_at_utc
      FROM RAW_MSTOCK_SCRIP_MASTER
      WHERE 1=1`;
    const binds: Record<string, any> = {};
    if (filters.search?.trim()) {
      sql += ` AND (UPPER(trading_symbol) LIKE :q OR UPPER(underlying_symbol) LIKE :q OR symbol_token = :exactToken)`;
      binds.q = `%${filters.search.trim().toUpperCase()}%`;
      binds.exactToken = filters.search.trim();
    }
    if (filters.exchange?.trim()) {
      sql += ` AND UPPER(exchange_code) = :exch`;
      binds.exch = filters.exchange.trim().toUpperCase();
    }
    const maxRows = Math.min(Math.max(1, Number(filters.limit || 150)), 1000);
    sql += ` ORDER BY snapshot_date DESC, trading_symbol ASC FETCH FIRST ${maxRows} ROWS ONLY`;

    const rows = await this.query<Record<string, any>>(sql, binds);
    return rows.map(r => ({
      snapshot_date: r.SNAPSHOT_DATE ?? r.snapshot_date,
      broker_source: r.BROKER_SOURCE ?? r.broker_source,
      exchange_code: r.EXCHANGE_CODE ?? r.exchange_code,
      symbol_token: r.SYMBOL_TOKEN ?? r.symbol_token,
      trading_symbol: r.TRADING_SYMBOL ?? r.trading_symbol,
      instrument_name: r.INSTRUMENT_NAME ?? r.instrument_name,
      segment_type: r.SEGMENT_TYPE ?? r.segment_type,
      instrument_type: r.INSTRUMENT_TYPE ?? r.instrument_type,
      underlying_symbol: r.UNDERLYING_SYMBOL ?? r.underlying_symbol,
      expiry_date: r.EXPIRY_DATE ?? r.expiry_date,
      strike_price: r.STRIKE_PRICE ?? r.strike_price,
      lot_size: Number(r.LOT_SIZE ?? r.lot_size ?? 1),
      ingested_at_utc: r.INGESTED_AT_UTC ?? r.ingested_at_utc
    }));
  }

  async queryRawFnoScripMasterSnapshot(snapshotDate: string): Promise<any[]> {
    const rows = await this.query<Record<string, any>>(
      `SELECT snapshot_date, exchange_code, symbol_token, trading_symbol, instrument_name,
              instrument_type, expiry_date, strike_price, lot_size
       FROM RAW_MSTOCK_SCRIP_MASTER
       WHERE snapshot_date = :snapshotDate
         AND broker_source = 'MSTOCK'
         AND ((UPPER(exchange_code) = 'NSE' AND UPPER(instrument_type) = 'EQ')
           OR (UPPER(exchange_code) = 'NFO' AND UPPER(instrument_type) = 'OPTSTK'))`,
      { snapshotDate }
    );
    return rows.map(r => ({
      snapshot_date: r.SNAPSHOT_DATE ?? r.snapshot_date,
      exchange: r.EXCHANGE_CODE ?? r.exchange_code,
      token: String(r.SYMBOL_TOKEN ?? r.symbol_token ?? ''),
      symbol: r.TRADING_SYMBOL ?? r.trading_symbol,
      name: r.INSTRUMENT_NAME ?? r.instrument_name,
      instrumentType: r.INSTRUMENT_TYPE ?? r.instrument_type,
      expiry: r.EXPIRY_DATE ?? r.expiry_date ?? '',
      strike: Number(r.STRIKE_PRICE ?? r.strike_price ?? 0),
      lotSize: Number(r.LOT_SIZE ?? r.lot_size ?? 1)
    }));
  }

  async queryRawOhlcForTokens(filters: {
    exchange: 'NSE' | 'NFO';
    tokens: string[];
    startDate: string;
    endDate: string;
  }): Promise<any[]> {
    const tokens = Array.from(new Set(filters.tokens.map(token => String(token || '').trim()).filter(Boolean)));
    if (tokens.length === 0) return [];
    const binds: Record<string, any> = { exchange: filters.exchange, startDate: filters.startDate, endDate: filters.endDate };
    const tokenParams = tokens.map((token, index) => {
      const key = `token${index}`;
      binds[key] = token;
      return `:${key}`;
    });
    const rows = await this.query<Record<string, any>>(
      `SELECT exchange_code, symbol_token, trading_symbol, underlying_symbol, trade_date,
              open_price, high_price, low_price, close_price, lot_size
       FROM RAW_MSTOCK_OHLC
       WHERE UPPER(exchange_code) = :exchange
         AND symbol_token IN (${tokenParams.join(', ')})
         AND trade_date >= :startDate AND trade_date <= :endDate
       ORDER BY trade_date ASC, symbol_token ASC`,
      binds
    );
    return rows.map(r => ({
      exchange_code: r.EXCHANGE_CODE ?? r.exchange_code,
      symbol_token: String(r.SYMBOL_TOKEN ?? r.symbol_token ?? ''),
      trading_symbol: r.TRADING_SYMBOL ?? r.trading_symbol,
      underlying_symbol: r.UNDERLYING_SYMBOL ?? r.underlying_symbol,
      trade_date: String(r.TRADE_DATE ?? r.trade_date ?? '').slice(0, 10),
      open_price: Number(r.OPEN_PRICE ?? r.open_price ?? 0),
      high_price: Number(r.HIGH_PRICE ?? r.high_price ?? 0),
      low_price: Number(r.LOW_PRICE ?? r.low_price ?? 0),
      close_price: Number(r.CLOSE_PRICE ?? r.close_price ?? 0),
      lot_size: Number(r.LOT_SIZE ?? r.lot_size ?? 1)
    }));
  }

  async queryRawCandlesForTokens(filters: {
    exchange: 'NSE' | 'NFO';
    tokens: string[];
    startDate: string;
    endDate: string;
    timeframe: '1M';
    timeOfDay?: string;
  }): Promise<any[]> {
    const tokens = Array.from(new Set(filters.tokens.map(token => String(token || '').trim()).filter(Boolean)));
    if (tokens.length === 0) return [];
    const timeOfDay = filters.timeOfDay?.trim();
    if (timeOfDay && !/^\d{2}:\d{2}$/.test(timeOfDay)) throw new Error('Invalid candle time filter.');
    const binds: Record<string, any> = { exchange: filters.exchange, startDate: filters.startDate, endDate: filters.endDate };
    const tokenParams = tokens.map((token, index) => {
      const key = `token${index}`;
      binds[key] = token;
      return `:${key}`;
    });
    const timeframeClause = `UPPER(timeframe) IN ('1M', 'ONE_MINUTE', '1MINUTE')`;
    const timeClause = timeOfDay ? ` AND REGEXP_SUBSTR(candle_ts_ist, '[0-9]{2}:[0-9]{2}') = :timeOfDay` : '';
    if (timeOfDay) binds.timeOfDay = timeOfDay;
    const rows = await this.query<Record<string, any>>(
      `SELECT exchange_code, symbol_token, trading_symbol, underlying_symbol, timeframe,
              candle_ts_ist, trade_date, open_price, high_price, low_price, close_price,
              volume, open_interest, lot_size, data_source
       FROM RAW_MSTOCK_CANDLES
       WHERE UPPER(exchange_code) = :exchange
         AND symbol_token IN (${tokenParams.join(', ')})
         AND ${timeframeClause}
         AND trade_date >= :startDate AND trade_date <= :endDate${timeClause}
       ORDER BY trade_date ASC, candle_ts_ist ASC, symbol_token ASC`,
      binds
    );
    return rows.map(r => ({
      exchange_code: r.EXCHANGE_CODE ?? r.exchange_code,
      symbol_token: String(r.SYMBOL_TOKEN ?? r.symbol_token ?? ''),
      trading_symbol: r.TRADING_SYMBOL ?? r.trading_symbol,
      underlying_symbol: r.UNDERLYING_SYMBOL ?? r.underlying_symbol,
      timeframe: r.TIMEFRAME ?? r.timeframe,
      candle_ts_ist: r.CANDLE_TS_IST ?? r.candle_ts_ist,
      trade_date: String(r.TRADE_DATE ?? r.trade_date ?? '').slice(0, 10),
      open_price: Number(r.OPEN_PRICE ?? r.open_price ?? 0),
      high_price: Number(r.HIGH_PRICE ?? r.high_price ?? 0),
      low_price: Number(r.LOW_PRICE ?? r.low_price ?? 0),
      close_price: Number(r.CLOSE_PRICE ?? r.close_price ?? 0),
      volume: Number(r.VOLUME ?? r.volume ?? 0),
      open_interest: Number(r.OPEN_INTEREST ?? r.open_interest ?? 0),
      lot_size: Number(r.LOT_SIZE ?? r.lot_size ?? 1),
      data_source: r.DATA_SOURCE ?? r.data_source
    }));
  }

  async exportRawTable(
    table: OciRawTableName,
    format: 'sql' | 'csv',
    limit = 5000
  ): Promise<{ filename: string; contentType: string; content: string }> {
    const safeLimit = Math.min(Math.max(1, Number(limit || 5000)), 50000);
    const rows = await this.query<Record<string, any>>(
      `SELECT * FROM ${table} FETCH FIRST ${safeLimit} ROWS ONLY`
    );

    if (format === 'csv') {
      const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
      const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
      const lines = headers.length
        ? [headers.join(','), ...rows.map(r => headers.map(h => escapeCsv(r[h])).join(','))]
        : ['-- No rows in table'];
      return {
        filename: `${table.toLowerCase()}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: lines.join('\n')
      };
    }

    const sqlEscape = (val: unknown) => {
      if (val === null || val === undefined) return 'NULL';
      if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
      return `'${String(val).replace(/'/g, "''")}'`;
    };
    const inserts = rows.map(r => {
      const cols = Object.keys(r);
      const vals = cols.map(c => sqlEscape(r[c]));
      return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${vals.join(', ')});`;
    });
    return {
      filename: `${table.toLowerCase()}.sql`,
      contentType: 'application/sql; charset=utf-8',
      content: `-- Exported ${rows.length} row(s) from OCI ${table}\n` + inserts.join('\n') + '\n'
    };
  }

  // --- SCHEMA INITIALIZATION ---
  async initializeMarketDataSchema(): Promise<void> {
    await this.ensureRawTables();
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
