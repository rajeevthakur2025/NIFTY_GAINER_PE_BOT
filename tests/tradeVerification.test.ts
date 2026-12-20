import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTradeVerificationRows,
  getMissingPreviousCloseDate,
  type TradeVerificationSymbolInput
} from '../src/utils/tradeVerification.ts';
import { MAX_TRADE_VERIFICATION_SNAPSHOTS, sortTradeVerificationSnapshots } from '../src/utils/tradeVerificationSnapshots.ts';

const marketDate = '2026-12-18';

function makeSymbol(
  symbol: string,
  sessionOpen: number,
  openingLow: number | null,
  options: { token?: string | null; openingCandle?: boolean } = {}
): TradeVerificationSymbolInput {
  const openingCandle = options.openingCandle !== false && openingLow !== null
    ? [{ time: `${marketDate} 09:15:00`, open: sessionOpen, high: sessionOpen + 0.5, low: openingLow, close: sessionOpen, volume: 100 }]
    : [];
  return {
    symbol,
    instrumentToken: options.token === undefined ? '12345' : options.token,
    dailyCandles: [
      { date: '2026-12-17', open: 100, high: 105, low: 99, close: 100 },
      { date: marketDate, open: sessionOpen, high: sessionOpen + 2, low: sessionOpen - 2, close: sessionOpen + 1 }
    ],
    candles: [...openingCandle, {
      time: `${marketDate} 09:16:00`, open: sessionOpen, high: sessionOpen + 1, low: sessionOpen - 1,
      close: sessionOpen + 0.5, volume: 200
    }]
  };
}

describe('trade verification signal audit', () => {
  it('identifies a missing prior weekday close for an exact-date retry', () => {
    const dailyCandles = [
      { date: '2026-12-16', open: 100, high: 105, low: 99, close: 100 },
      { date: marketDate, open: 110, high: 115, low: 109, close: 111 }
    ];

    assert.equal(getMissingPreviousCloseDate(marketDate, dailyCandles), '2026-12-17');
    const fridayCandle = [
      { date: '2026-12-18', open: 100, high: 105, low: 99, close: 100 }
    ];
    assert.equal(getMissingPreviousCloseDate('2026-12-21', fridayCandle), null);
    assert.equal(getMissingPreviousCloseDate('2026-12-21', []), '2026-12-18');
    assert.equal(getMissingPreviousCloseDate('not-a-date', []), null);
    assert.equal(getMissingPreviousCloseDate(marketDate, [
      { date: '2026-12-17', open: 100, high: 99, low: 98, close: 100 }
    ]), '2026-12-17');
  });

  it('does not verify a trade with a stale close when the prior session close is missing', () => {
    const stock = makeSymbol('AAA', 110, 109.5);
    stock.dailyCandles = [
      { date: '2026-12-16', open: 100, high: 105, low: 99, close: 100 },
      { date: marketDate, open: 110, high: 115, low: 109, close: 111 }
    ];

    const [row] = buildTradeVerificationRows(marketDate, [stock], [1], 0.2);

    assert.equal(row.previousCloseDate, null);
    assert.equal(row.previousClose, null);
    assert.equal(row.openingGapPct, null);
    assert.equal(row.rank, null);
    assert.equal(row.signalEligible, false);
    assert.match(row.rejectionReason, /2026-12-17/);
    assert.match(row.rejectionReason, /cannot be verified/i);
    assert.match(row.rejectionReason, /download|import|refresh/i);
  });

  it('ranks the opening gaps and explains rank and opening-drop rejections', () => {
    const rows = buildTradeVerificationRows(marketDate, [
      makeSymbol('AAA', 110, 109.5),
      makeSymbol('BBB', 108, 107.95),
      makeSymbol('CCC', 107, 106.4)
    ], [1, 2], 0.2);

    assert.deepEqual(rows.map(row => [row.symbol, row.rank, row.signalEligible]), [
      ['AAA', 1, true],
      ['BBB', 2, false],
      ['CCC', 3, false]
    ]);
    assert.match(rows[1].rejectionReason, /opening-candle drop 0.0463% is below the 0.2000% threshold/);
    assert.match(rows[2].rejectionReason, /Rank #3 is not selected/);
    assert.equal(rows[0].previousCloseDate, '2026-12-17');
    assert.equal(rows[0].previousClose, 100);
    assert.equal(rows[0].openingGapPct, 10);
    assert.equal(rows[0].openingDropPct, (110 - 109.5) / 110 * 100);
    assert.equal(rows[0].candleCount, 2);
  });

  it('compares the exact drop value to the threshold instead of rounded display precision', () => {
    const rows = buildTradeVerificationRows(marketDate, [
      makeSymbol('AAA', 100, 99.8004)
    ], [1], 0.2);

    assert.ok(Math.abs(rows[0].openingDropPct! - 0.1996) < 1e-10);
    assert.equal(rows[0].signalEligible, false);
    assert.match(rows[0].rejectionReason, /0.1996% is below the 0.2000% threshold/);
  });

  it('reports selected rank with missing 09:15 bars as unverified, not triggered', () => {
    const rows = buildTradeVerificationRows(marketDate, [
      makeSymbol('AAA', 110, null, { openingCandle: false }),
      makeSymbol('BBB', 108, 107.9)
    ], [1], 0.2);

    assert.equal(rows[0].rank, 1);
    assert.equal(rows[0].signalEligible, false);
    assert.match(rows[0].rejectionReason, /09:15 one-minute candle is missing/);
    assert.equal(rows[0].openingDropPct, null);
  });

  it('uses the same-day OHLC quote open as a rank fallback without claiming the drop trigger passed', () => {
    const stock = makeSymbol('AAA', 110, null, { openingCandle: false });
    stock.openingPriceFallback = 115;

    const [row] = buildTradeVerificationRows(marketDate, [stock], [1], 0.2);

    assert.equal(row.openingPrice, 115);
    assert.equal(row.openingPriceSource, 'MStock OHLC quote fallback');
    assert.equal(row.openingGapPct, 15);
    assert.equal(row.signalEligible, false);
    assert.match(row.rejectionReason, /09:15 one-minute candle is missing/);
  });

  it('does not allow a daily open to occupy a live rank when the one-minute series is empty', () => {
    const missingBars = makeSymbol('AAA', 110, 109.5);
    missingBars.candles = [];
    const rows = buildTradeVerificationRows(marketDate, [
      missingBars,
      makeSymbol('BBB', 108, 107.5)
    ], [1], 0.2);

    assert.equal(rows[0].rank, null);
    assert.match(rows[0].rejectionReason, /No verified one-minute candles/);
    assert.equal(rows[1].rank, 1);
  });

  it('blocks rows without a verified NSE token and does not rank rows without a prior close', () => {
    const missingToken = makeSymbol('AAA', 110, 109.5, { token: null });
    const missingPriorClose = makeSymbol('BBB', 108, 107.5);
    missingPriorClose.dailyCandles = missingPriorClose.dailyCandles.filter(candle => candle.date === marketDate);

    const rows = buildTradeVerificationRows(marketDate, [missingToken, missingPriorClose], [1], 0.2);

    assert.match(rows.find(row => row.symbol === 'AAA')!.rejectionReason, /instrument token is unavailable/);
    const noRank = rows.find(row => row.symbol === 'BBB')!;
    assert.equal(noRank.rank, null);
    assert.match(noRank.rejectionReason, /Previous-session close/);
  });
});

describe('trade verification saved snapshots', () => {
  it('orders snapshots newest first without mutating the stored list and caps retention', () => {
    const snapshots = Array.from({ length: MAX_TRADE_VERIFICATION_SNAPSHOTS + 3 }, (_, index) => ({
      id: String(index),
      savedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString()
    }));

    const retained = sortTradeVerificationSnapshots(snapshots);

    assert.equal(retained.length, MAX_TRADE_VERIFICATION_SNAPSHOTS);
    assert.equal(retained[0].id, String(MAX_TRADE_VERIFICATION_SNAPSHOTS + 2));
    assert.equal(retained.at(-1)?.id, '3');
    assert.equal(snapshots[0].id, '0');
  });

});