export interface MockApiFixture {
  status: number;
  body: unknown;
}

export const MOCK_MSTOCK_DAILY_HISTORY_RESPONSE = {
  status: true,
  data: {
    candles: [
      ['2026-12-15 00:00:00', 110, 112, 109, 111, 7000],
      ['2026-12-16 00:00:00', 120, 122, 119, 121, 8000]
    ]
  }
};

export const MOCK_MSTOCK_INTRADAY_RESPONSE = {
  status: true,
  data: {
    candles: [
      ['2026-12-16 09:15:00', 120, 121, 119, 120.5, 1000]
    ]
  }
};

export const MOCK_API_ENDPOINT_FIXTURES: Readonly<Record<string, MockApiFixture>> = {
  'GET /api/mstock/status': {
    status: 200,
    body: {
      ok: true,
      readOnlyMode: true,
      liveTradingEnabled: false,
      liveTradingBlocked: true,
      liveOrderSupported: false,
      envConfigured: false,
      hasEnvTotp: false,
      envClientCodeMasked: '',
      envApiType: 'typeb',
      sessionAuthenticated: false,
      sessionClientCodeMasked: '',
      sessionApiType: 'typeb'
    }
  },
  'GET /api/breakout/data-status': {
    status: 200,
    body: {
      ok: true,
      universeTotal: 500,
      mappedCount: 498,
      unmappedCount: 2,
      unmappedSample: ['MOCKA', 'MOCKB'],
      sessionAuthenticated: false,
      scripMasterDate: '2026-12-16',
      scripMasterIsToday: true,
      scripMasterFetchedAt: '2026-12-16T10:00:00.000Z',
      scripMasterSource: 'DISK_CACHE',
      scripMasterRecordCount: 2,
      cacheDir: 'cache/candles'
    }
  },
  'GET /api/breakout/paper-trades': {
    status: 200,
    body: {
      ok: true,
      count: 1,
      trades: [{
        id: 'mock-paper-trade-1',
        symbol: 'MOCKCO',
        status: 'OPEN',
        entryPrice: 100,
        quantity: 1,
        currentPrice: 102,
        pnl: 2
      }]
    }
  },
  'GET /api/mstock/lot-sizes': {
    status: 200,
    body: {
      ok: true,
      available: true,
      source: 'DISK_CACHE',
      dateStr: '2026-12-16',
      isToday: true,
      fetchedAt: '2026-12-16T10:00:00.000Z',
      count: 2,
      lotSizes: { MOCKCO: 250, MOCKBANK: 500 }
    }
  },
  'GET /api/db/stats': {
    status: 200,
    body: {
      ok: true,
      configured: false,
      connected: false,
      rawTablesReady: false,
      tables: {
        RAW_MSTOCK_CANDLES: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] },
        RAW_MSTOCK_OHLC: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] },
        RAW_MSTOCK_SCRIP_MASTER: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] },
        RAW_MSTOCK_QUOTES: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] },
        RAW_NSE_BSE_BHAVCOPY: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] },
        RAW_INGESTION_RUNS: { exists: false, rows: 0, availableDays: 0, minDate: null, maxDate: null, monthlyCoverage: [] }
      },
      dateRange: { minDate: null, maxDate: null },
      recentRuns: [],
      error: 'Mock OCI credentials are not configured.'
    }
  },
  'GET /api/db/instruments': {
    status: 200,
    body: {
      ok: true,
      instruments: [{
        exchange_code: 'NSE',
        symbol_token: '999001',
        trading_symbol: 'MOCKCO-EQ',
        underlying_symbol: 'MOCKCO',
        instrument_type: 'EQ',
        lot_size: 1
      }]
    }
  },
  'GET /api/db/candles': {
    status: 200,
    body: {
      ok: true,
      candles: [{
        exchange_code: 'NSE',
        symbol_token: '999001',
        trading_symbol: 'MOCKCO-EQ',
        timeframe: '1D',
        candle_ts_ist: '2026-12-16 09:15:00',
        trade_date: '2026-12-16',
        open_price: 120,
        high_price: 122,
        low_price: 119,
        close_price: 121,
        volume: 8000
      }]
    }
  },
  'GET /api/mstock/data-downloader/instruments': {
    status: 200,
    body: {
      ok: true,
      source: 'MSTOCK_TYPEB_SCRIPMASTER',
      instrumentMasterDate: '2026-12-16',
      instrumentMasterFetchedAt: '2026-12-16T10:00:00.000Z',
      resultsCount: 1,
      instruments: [{
        token: '999001',
        symbol: 'MOCKCO-EQ',
        name: 'MOCKCO',
        expiry: null,
        strike: null,
        lotSize: 1,
        instrumentType: 'EQ',
        exchange: 'NSE'
      }]
    }
  },
  'GET /api/mstock/market-movers': {
    status: 200,
    body: {
      ok: true,
      exchange: 'NSE',
      securityIdCode: 8,
      direction: 'G',
      receivedAt: '2026-12-16T10:00:00.000Z',
      results: [{
        symbol: 'MOCKCO',
        companyName: 'Mock Company',
        exchange: 'NSE',
        securityId: '999001',
        ltp: 121,
        change: 1,
        changePct: 0.83,
        volume: 8000,
        series: 'EQ',
        isin: 'MOCK00000001'
      }]
    }
  },
  'GET /api/mstock/option-chain/expiries': {
    status: 200,
    body: {
      ok: true,
      source: 'MSTOCK_TYPEB_OPTION_CHAIN_MASTER',
      requestedAt: '2026-12-16T10:00:00.000Z',
      underlying: { token: '999001', symbol: 'MOCKCO-EQ', name: 'MOCKCO', exchange: 'NSE' },
      expiries: [{ epoch: 1797465600, date: '2026-12-17' }]
    }
  },
  'POST /api/mstock/option-chain': {
    status: 200,
    body: {
      ok: true,
      source: 'MSTOCK_TYPEB_OPTION_CHAIN',
      underlying: { token: '999001', symbol: 'MOCKCO-EQ', name: 'MOCKCO', exchange: 'NSE' },
      expiry: { epoch: 1797465600, date: '2026-12-17' },
      spotPrice: 121,
      strikeWindow: 1,
      providerHttpStatus: 200,
      quoteHttpStatus: 200,
      quoteError: null,
      rows: [{ strike: 120, call: null, put: null }]
    }
  },
  'GET /api/mstock/live-candles': {
    status: 200,
    body: {
      ok: true,
      readOnlyMode: true,
      symbol: 'MOCKCO',
      marketDate: '2026-12-16',
      dataReceivedAt: '2026-12-16T10:00:00.000Z',
      spotToken: '999001',
      spotCandles: [['2026-12-16 09:15:00', 120, 121, 119, 120.5, 1000]],
      openingCandle: null,
      openingCandleSource: null,
      hasOpeningCandle: false,
      peContract: null,
      peCandles: []
    }
  },
  'POST /api/mstock/data-downloader/request': {
    status: 200,
    body: {
      ok: true,
      operation: 'quote',
      source: 'MSTOCK_TYPEB_REST',
      requestedAt: '2026-12-16T10:00:00.000Z',
      instrument: {
        token: '999001',
        symbol: 'MOCKCO-EQ',
        name: 'MOCKCO',
        exchange: 'NSE',
        expiry: null,
        strike: null,
        instrumentType: 'EQ'
      },
      request: {
        method: 'POST',
        path: '/openapi/typeb/instruments/quote',
        parameters: { mode: 'LTP', exchangeTokens: { NSE: ['999001'] } }
      },
      providerHttpStatus: 200,
      response: {
        status: true,
        data: [{ symboltoken: '999001', ltp: 121, close: 120, high: 122, low: 119 }]
      }
    }
  },
  'POST /api/mstock/data-downloader/bulk-index': {
    status: 200,
    body: {
      ok: true,
      indexKey: 'NIFTY50',
      indexLabel: 'NIFTY 50',
      operation: 'historical',
      interval: 'ONE_DAY',
      fromDate: '2026-12-15',
      toDate: '2026-12-16',
      source: 'MSTOCK_TYPEB_HISTORICAL_ONE_DAY',
      requestedAt: '2026-12-16T10:00:00.000Z',
      instrumentMasterDate: '2026-12-16',
      symbolsRequested: 1,
      symbolsSucceeded: 1,
      symbolsFailed: 0,
      totalCandles: 1,
      stocks: [{
        symbol: 'MOCKCO',
        scripSymbol: 'MOCKCO-EQ',
        name: 'MOCKCO',
        token: '999001',
        exchange: 'NSE',
        status: 'ok',
        error: null,
        candleCount: 1,
        firstTimestamp: '2026-12-16',
        lastTimestamp: '2026-12-16',
        candles: [['2026-12-16', 120, 122, 119, 121]]
      }]
    }
  },
  'GET /api/mstock/fno-poc/mstock-provided': {
    status: 200,
    body: {
      ok: true,
      mode: 'MStock Provided',
      marketDate: '2026-12-16',
      receivedAt: '2026-12-16T10:00:00.000Z',
      eligibleFnoCount: 2,
      universe: ['MOCKCO', 'MOCKBANK'],
      gainers: {
        direction: 'G',
        providerResultCount: 10,
        matchedFnoCount: 1,
        invalidEligibleSymbols: [],
        ranked: [{ rank: 1, symbol: 'MOCKCO', companyName: 'Mock Company', instrumentToken: '999001', securityId: '999001', ltp: 121, changePct: 3.3 }]
      },
      losers: { direction: 'L', providerResultCount: 8, matchedFnoCount: 1, invalidEligibleSymbols: [], ranked: [] },
      dataNotice: 'Provider-ranked results are filtered to active F&O instruments; the response may omit eligible stocks.'
    }
  },
  'GET /api/mstock/fno-poc/db-ltp': {
    status: 200,
    body: {
      ok: true,
      mode: 'DB OHLC + MStock LTP',
      marketDate: '2026-12-16',
      previousCloseDate: '2026-12-15',
      receivedAt: '2026-12-16T10:00:00.000Z',
      eligibleFnoCount: 3,
      availableCount: 2,
      missingCloseCount: 1,
      missingQuoteCount: 0,
      universe: ['MOCKCO', 'MOCKBANK', 'MOCKMISSING'],
      gainers: {
        direction: 'G',
        ranked: [{ rank: 1, symbol: 'MOCKCO', instrumentToken: '999001', previousCloseDate: '2026-12-15', previousClose: 120, ltp: 123, change: 3, changePct: 2.5 }]
      },
      losers: {
        direction: 'L',
        ranked: [{ rank: 1, symbol: 'MOCKBANK', instrumentToken: '999002', previousCloseDate: '2026-12-15', previousClose: 200, ltp: 190, change: -10, changePct: -5 }]
      },
      unavailable: [{ symbol: 'MOCKMISSING', reason: 'Exact NSE_EQ/EQ Bhavcopy close for 2026-12-15 is unavailable; no older close was used.' }],
      dataNotice: 'Local percentage change uses exact previous-session Bhavcopy closes and current MStock LTPs; missing inputs are excluded.'
    }
  }
};