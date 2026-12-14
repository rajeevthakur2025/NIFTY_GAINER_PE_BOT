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
  walletDir?: string;
  walletPassword?: string;
  poolMin?: number;
  poolMax?: number;
  poolIncrement?: number;
  thickMode?: boolean;
}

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

  if (!user || !password || !connectString) {
    throw new Error(
      'Missing Oracle DB credentials. Set ORACLE_DB_USER, ORACLE_DB_PASSWORD, and ORACLE_DB_DSN in .env'
    );
  }

  return {
    user,
    password,
    connectString,
    walletDir: (overrides.walletDir ?? process.env.ORACLE_WALLET_DIR ?? '').trim() || undefined,
    walletPassword: overrides.walletPassword ?? (process.env.ORACLE_WALLET_PASSWORD || undefined),
    poolMin: overrides.poolMin ?? Number(process.env.ORACLE_POOL_MIN || 1),
    poolMax: overrides.poolMax ?? Number(process.env.ORACLE_POOL_MAX || 5),
    poolIncrement: overrides.poolIncrement ?? 1,
    thickMode: overrides.thickMode ?? process.env.ORACLE_THICK_MODE === 'true'
  };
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
      const poolOpts: Record<string, any> = {
        user: this.config.user,
        password: this.config.password,
        connectString: this.config.connectString,
        poolMin: this.config.poolMin ?? 1,
        poolMax: this.config.poolMax ?? 5,
        poolIncrement: this.config.poolIncrement ?? 1
      };

      if (this.config.walletDir) {
        poolOpts.configDir = this.config.walletDir;
        poolOpts.walletLocation = this.config.walletDir;
      }
      if (this.config.walletPassword) {
        poolOpts.walletPassword = this.config.walletPassword;
      }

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
