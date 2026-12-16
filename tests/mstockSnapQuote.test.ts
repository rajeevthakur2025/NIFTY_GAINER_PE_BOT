import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isFreshMStockSnapQuote,
  LIVE_PE_SNAP_QUOTE_MAX_AGE_MS,
  parseMStockSnapQuoteFrame
} from '../src/utils/mstockSnapQuote.ts';

const PACKET_SIZE = 379;
const FRAME_HEADER_SIZE = 4;

function makeSnapQuoteFrame(options: {
  token?: string;
  timestamp?: number;
  timestampUnit?: 'seconds' | 'milliseconds';
  mode?: number;
  exchangeType?: number;
  bestBid?: number;
  bestAsk?: number;
  bidQuantity?: number;
  askQuantity?: number;
} = {}): Uint8Array {
  const bytes = new Uint8Array(FRAME_HEADER_SIZE + PACKET_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, true);
  view.setUint16(2, PACKET_SIZE, true);

  const packet = FRAME_HEADER_SIZE;
  view.setUint8(packet, options.mode ?? 3);
  view.setUint8(packet + 1, options.exchangeType ?? 2);
  const token = new TextEncoder().encode(options.token ?? '12345');
  bytes.set(token.subarray(0, 25), packet + 2);

  view.setBigInt64(packet + 27, 1n, true);
  const timestamp = options.timestamp ?? Date.parse('2026-12-15T08:30:00.000Z');
  const rawTimestamp = options.timestampUnit === 'seconds'
    ? Math.floor(timestamp / 1000)
    : timestamp;
  view.setBigInt64(packet + 35, BigInt(rawTimestamp), true);

  view.setBigInt64(packet + 149, BigInt(options.bidQuantity ?? 100), true);
  view.setBigInt64(packet + 157, BigInt(Math.round((options.bestBid ?? 199.5) * 100)), true);
  view.setBigInt64(packet + 249, BigInt(options.askQuantity ?? 120), true);
  view.setBigInt64(packet + 257, BigInt(Math.round((options.bestAsk ?? 200.5) * 100)), true);
  return bytes;
}

describe('MStock Type B Snap Quote parsing', () => {
  it('decodes the NFO token, exchange timestamp, and best bid/ask depth', () => {
    const snapshot = parseMStockSnapQuoteFrame(makeSnapQuoteFrame(), '12345');

    assert.deepEqual(snapshot, {
      token: '12345',
      exchangeType: 2,
      sequenceNumber: 1,
      exchangeTimestamp: Date.parse('2026-12-15T08:30:00.000Z'),
      bestBid: 199.5,
      bestAsk: 200.5,
      bidQuantity: 100,
      askQuantity: 120
    });
  });

  it('accepts a timestamp exactly at the freshness limit and rejects an older one', () => {
    const snapshot = parseMStockSnapQuoteFrame(makeSnapQuoteFrame(), '12345');
    assert.ok(snapshot);
    assert.equal(LIVE_PE_SNAP_QUOTE_MAX_AGE_MS, 5_000);
    assert.equal(isFreshMStockSnapQuote(snapshot, snapshot.exchangeTimestamp + 5_000), true);
    assert.equal(isFreshMStockSnapQuote(snapshot, snapshot.exchangeTimestamp + 5_001), false);
  });

  it('normalizes Unix-second exchange timestamps', () => {
    const timestamp = Date.parse('2026-12-15T08:30:00.000Z');
    const snapshot = parseMStockSnapQuoteFrame(
      makeSnapQuoteFrame({ timestamp, timestampUnit: 'seconds' }),
      '12345'
    );

    assert.equal(snapshot?.exchangeTimestamp, timestamp);
  });

  it('rejects future-dated and wrong-IST-date snapshots', () => {
    const snapshot = parseMStockSnapQuoteFrame(makeSnapQuoteFrame(), '12345');
    assert.ok(snapshot);
    assert.equal(isFreshMStockSnapQuote(snapshot, snapshot.exchangeTimestamp - 1), false);
    assert.equal(isFreshMStockSnapQuote(snapshot, Date.parse('2026-12-16T08:30:00.000Z')), false);
  });

  it('rejects a packet for another option token, mode, or exchange', () => {
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame(), '54321'), null);
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame({ mode: 2 }), '12345'), null);
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame({ exchangeType: 1 }), '12345'), null);
  });

  it('fails closed on malformed frames and invalid two-sided depth', () => {
    const truncated = makeSnapQuoteFrame().subarray(0, 120);
    assert.equal(parseMStockSnapQuoteFrame(truncated, '12345'), null);

    const invalidHeader = makeSnapQuoteFrame();
    new DataView(invalidHeader.buffer).setUint16(2, 378, true);
    assert.equal(parseMStockSnapQuoteFrame(invalidHeader, '12345'), null);
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame({ bidQuantity: 0 }), '12345'), null);
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame({ askQuantity: 0 }), '12345'), null);
    assert.equal(parseMStockSnapQuoteFrame(makeSnapQuoteFrame({ bestAsk: 199 }), '12345'), null);
  });
});