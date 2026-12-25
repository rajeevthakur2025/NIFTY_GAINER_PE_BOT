import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getIstDateString } from '../src/breakout/liveQuote';
import FnoScannerTab from '../src/components/FnoScannerTab';
import type { FnoOpeningBreakMonitorState } from '../src/hooks/useFnoOpeningBreakMonitor';

const monitor = {
  scan: null,
  scanLoading: false,
  scanProgress: null,
  scanError: null,
  backtestEndDate: '2026-12-21',
  setBacktestEndDate: () => undefined,
  backtestStartDate: '2026-12-01',
  setBacktestStartDate: () => undefined,
  backtestLoading: false,
  backtestError: null,
  backtestResult: null,
  monitoring: false,
  setMonitoring: () => undefined,
  autoPaperTrade: true,
  setAutoPaperTrade: () => undefined,
  autoLiveTrade: false,
  setAutoLiveTrade: () => undefined,
  scanStartTime: '09:15',
  scanEndTime: '09:30',
  liveEntryEndTime: '09:30',
  windowMode: 'PRESET_15',
  stopLossPct: 20,
  pendingEntry: null,
  updateScanStartTime: () => undefined,
  updateScanEndTime: () => undefined,
  updateStopLossPct: () => undefined,
  selectWindowMode: () => undefined,
  paperTrades: [],
  liveTrades: [],
  currentSpot: null,
  openingPrice: null,
  breakConfirmed: false,
  peContract: null,
  pePrice: null,
  candlesLoading: false,
  updatedAt: null,
  feedError: null,
  now: Date.now(),
  topLoser: null,
  isLiveEnabled: false,
  unresolvedPaper: false,
  unresolvedLive: false,
  scanMatchesWindow: false,
  loadRanking: async () => undefined,
  handleStart: async () => undefined,
  confirmPaperEntry: () => undefined,
  confirmLiveEntry: async () => undefined,
  runHistoricalBacktest: async () => undefined,
  downloadBacktestCsv: () => undefined,
  closePaperTrade: () => undefined,
  clearPaperTrades: () => undefined
} as unknown as FnoOpeningBreakMonitorState;

test('F&O Scanner renders its guided workflow, disconnected state, and secondary review areas', () => {
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: null,
    hasUnresolvedPositions: false,
    monitor
  }));

  assert.match(markup, /F&amp;O Scanner/);
  assert.match(markup, /aria-label="Scanner status"/);
  assert.match(markup, /MStock disconnected/);
  assert.match(markup, /Window 09:15–09:30 IST/);
  assert.match(markup, /Data not checked/);
  assert.match(markup, /Paper only/);
  assert.doesNotMatch(markup, /Fixed ranking · entry cutoff · hard exit|Today’s candles only · max age 120 seconds|Real orders remain separately armed/);
  assert.match(markup, /MStock session required/);
  assert.match(markup, /Strategy progress/);
  assert.match(markup, /Paper entries/);
  assert.match(markup, /Live orders/);
  assert.match(markup, /PE stop-loss/);
  assert.match(markup, /paper 09:30 · live 09:30 IST/);
  assert.match(markup, /Scan start · IST/);
  assert.match(markup, /Paper end \/ scan cutoff/);
  assert.match(markup, /Provider loser snapshot/);
  assert.match(markup, /Historical stock-direction test/);
  assert.match(markup, /does not simulate PE premiums or P&amp;L/);
  assert.match(markup, /returned list may omit eligible F&amp;O stocks/);
  assert.match(markup, /120 seconds old/);
});

test('F&O Scanner labels after-close paper timing separately from the fixed live cutoff', () => {
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: {
      ...monitor,
      scanStartTime: '14:45',
      scanEndTime: '16:00',
      liveEntryEndTime: '15:30',
      windowMode: 'CUSTOM'
    } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /Paper positions may end at 16:00 IST and use the last valid PE candle from the regular session/);
  assert.match(markup, /live cutoff 15:30/);
  assert.match(markup, /max="23:59"/);
  assert.match(markup, /max="15:29"/);
});

test('F&O Scanner reports the regular-session candle used for an after-close paper exit', () => {
  const lastCandleTimestamp = Date.parse('2026-12-22T09:59:00.000Z');
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: null,
    hasUnresolvedPositions: false,
    monitor: {
      ...monitor,
      paperTrades: [{
        id: 'paper-1', date: '2026-12-22', symbol: 'AAA', peSymbol: 'AAA-PE', lotSize: 1,
        entryAtMs: lastCandleTimestamp - 60_000, entryPrice: 10, currentPrice: 11,
        priceAsOfMs: lastCandleTimestamp, lastMarketPrice: 11, lastMarketPriceAsOfMs: lastCandleTimestamp,
        exitAtMs: lastCandleTimestamp + 30 * 60_000, exitPrice: 11, exitAt: '16:00',
        exitPriceAsOfMs: lastCandleTimestamp, exitReason: 'TIME_LIMIT_LAST_MARKET_CANDLE',
        waitMinutes: 30, pnl: 1, status: 'CLOSED_PAPER'
      }],
      now: lastCandleTimestamp + 30 * 60_000
    } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /last regular-session candle 15:29 IST/);
  assert.match(markup, /PE candle 15:29 IST/);
});

test('F&O Scanner status strip summarizes connected data and the live opt-in gate', () => {
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: { ...monitor, updatedAt: '14:37', isLiveEnabled: true } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /MStock connected/);
  assert.match(markup, /Data checked 14:37 IST/);
  assert.match(markup, /Live gate available · opt-in needed/);
});

test('F&O Scanner identifies the provider-based ranking and its incomplete-coverage caveat', () => {
  const now = Date.now();
  const rankedStock = {
    rank: 1,
    symbol: 'AAA',
    instrumentToken: '100',
    marketDate: getIstDateString(now),
    open: null,
    scanPrice: 99,
    changePct: -1
  };
  const scan = {
    ok: true,
    marketDate: getIstDateString(now),
    scanStartTime: '09:15',
    scanEndTime: '09:30',
    windowMode: 'PRESET_15',
    scanCapturedAt: new Date(now).toISOString(),
    dataReceivedAt: new Date(now).toISOString(),
    universeTotal: 100,
    rankingSource: 'MSTOCK_NSE_ALL_LOSERS',
    rankingReady: true,
    providerResultCount: 20,
    matchedFnoCount: 4,
    omittedCount: 0,
    omitted: [],
    ranked: [rankedStock],
    compared: [{ symbol: 'AAA', open: null, scanPrice: 99, changePct: -1, loserRank: 1 }],
    dataNotice: 'The provider may omit eligible F&O stocks.'
  };
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: { ...monitor, scan, topLoser: rankedStock, now } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /MStock NSE All-stocks losers/);
  assert.match(markup, /provider may omit eligible F&amp;O stocks/);
  assert.match(markup, /20 provider results · 4 matched active F&amp;O instruments/);
  assert.match(markup, /Provider change/);
});

test('F&O Scanner requires an explicit paper/live confirmation for a custom-window entry', () => {
  const now = Date.now();
  const marketDate = getIstDateString(now);
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: {
      ...monitor,
      scan: {
        marketDate, scanStartTime: '10:00', scanEndTime: '10:30', windowMode: 'CUSTOM',
        scanCapturedAt: new Date(now).toISOString(), dataReceivedAt: new Date(now).toISOString(),
        rankingSource: 'MSTOCK_NSE_ALL_LOSERS', rankingReady: true, providerResultCount: 10, matchedFnoCount: 1,
        ranked: [{ symbol: 'AAA', rank: 1, instrumentToken: '100', marketDate, open: null, scanPrice: 99, changePct: -1 }], universeTotal: 1,
        omitted: [], omittedCount: 0, dataNotice: ''
      },
      monitoring: true,
      windowMode: 'CUSTOM',
      scanStartTime: '10:00',
      scanEndTime: '23:59',
      autoLiveTrade: true,
      isLiveEnabled: true,
      pendingEntry: {
        id: `${marketDate}:AAA`, marketDate, symbol: 'AAA', peSymbol: 'AAA-PE', peToken: '123',
        lotSize: 1, entryPrice: 100, priceAsOfMs: now, paperConfirmed: false, liveConfirmed: false
      },
      now
    } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /Confirmation required · AAA ATM PE/);
  assert.match(markup, /Confirm paper entry/);
  assert.match(markup, /Confirm real order/);
  assert.match(markup, /will not create a paper trade or send a broker order until you confirm it/);
});

test('F&O Scanner presents stock follow-through results without option P&L claims', () => {
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: {
      ...monitor,
      backtestResult: {
        ok: true,
        startDate: '2026-12-01',
        endDate: '2026-12-18',
        settings: { scanStartTime: '09:15', scanEndTime: '09:30' },
        summary: {
          sessionsRequested: 1,
          testedSessions: 1,
          untestableSessions: 0,
          signals: 1,
          followedThrough: 1,
          didNotFollowThrough: 0,
          followThroughRatePct: 100
        },
        results: [{
          date: '2026-12-18',
          symbol: 'AAA',
          rank: 1,
          scanPrice: 98.5,
          changePct: -1.5,
          previousClose: 100,
          previousCloseDate: '2026-12-17',
          openingPrice: 98.5,
          signalTime: '09:16',
          signalClose: 97.9,
          outcomeTime: '09:31',
          outcomeClose: 96.8,
          followThroughPct: -1.12
        }],
        days: [{ date: '2026-12-18', status: 'FOLLOW_THROUGH', reason: 'Stock closed lower 15 minutes after signal.' }],
        dataNotice: 'Stock candles only; no PE P&L simulated.'
      }
    } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /Downside follow-through/);
  assert.match(markup, /AAA/);
  assert.match(markup, /09:31/);
  assert.match(markup, /-1\.12%/);
  assert.doesNotMatch(markup, /Gross one-lot P&amp;L|Avg\. PE return|10% PE premium target/);
});

test('F&O Scanner shows its provider losers request phase and elapsed time', () => {
  const now = Date.now();
  const markup = renderToStaticMarkup(createElement(FnoScannerTab, {
    sessionToken: 'session-token',
    hasUnresolvedPositions: false,
    monitor: {
      ...monitor,
      scanLoading: true,
      scanProgress: {
        phase: 'FETCHING_MARKET_MOVERS',
        completed: 0,
        total: 1,
        currentSymbols: [],
        startedAt: now - 9_000,
        updatedAt: now
      },
      now
    } as FnoOpeningBreakMonitorState
  }));

  assert.match(markup, /Loading NSE all-stocks losers/);
  assert.match(markup, /Requesting MStock’s returned loser list, then matching it to active NSE F&amp;O contracts/);
  assert.match(markup, /9s elapsed/);
  assert.match(markup, /aria-valuetext="Loading NSE all-stocks losers"/);
});