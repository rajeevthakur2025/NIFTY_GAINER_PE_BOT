import { getIstDateString } from '../breakout/liveQuote.ts';

export const LIVE_PE_SNAP_QUOTE_MAX_AGE_MS = 5_000;

const SNAP_QUOTE_MODE = 3;
const NFO_EXCHANGE_TYPE = 2;
const SNAP_QUOTE_PACKET_SIZE = 379;
const FRAME_HEADER_SIZE = 4;
const MAX_PACKETS_PER_FRAME = 64;
const SNAP_QUOTE_FIELDS = {
  mode: 0,
  exchangeType: 1,
  token: 2,
  sequenceNumber: 27,
  exchangeTimestamp: 35,
  bestBidQuantity: 149,
  bestBidPrice: 157,
  bestAskQuantity: 249,
  bestAskPrice: 257
} as const;

export interface MStockSnapQuote {
  token: string;
  exchangeType: 2;
  sequenceNumber: number;
  exchangeTimestamp: number;
  bestBid: number;
  bestAsk: number;
  bidQuantity: number;
  askQuantity: number;
}

function toUint8Array(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function normalizeExchangeTimestamp(rawTimestamp: bigint): number | null {
  if (rawTimestamp >= 1_000_000_000_000n && rawTimestamp < 100_000_000_000_000n) {
    return Number(rawTimestamp);
  }
  if (rawTimestamp >= 1_000_000_000n && rawTimestamp < 100_000_000_000n) {
    return Number(rawTimestamp * 1_000n);
  }
  return null;
}

function readPrice(view: DataView, offset: number): number {
  return Number(view.getBigInt64(offset, true)) / 100;
}

function readQuantity(view: DataView, offset: number): number {
  return Number(view.getBigInt64(offset, true));
}

function readToken(bytes: Uint8Array, offset: number): string {
  let token = '';
  for (let index = offset; index < offset + 25; index += 1) {
    const byte = bytes[index];
    if (byte === 0) break;
    if (byte < 0x30 || byte > 0x39) return '';
    token += String.fromCharCode(byte);
  }
  return token;
}

export function parseMStockSnapQuoteFrame(
  data: ArrayBuffer | ArrayBufferView,
  expectedToken: string
): MStockSnapQuote | null {
  if (!expectedToken || !data) return null;

  const bytes = toUint8Array(data);
  if (bytes.byteLength < FRAME_HEADER_SIZE) return null;

  const frameView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packetCount = frameView.getUint16(0, true);
  const packetSize = frameView.getUint16(2, true);
  if (
    packetCount < 1 ||
    packetCount > MAX_PACKETS_PER_FRAME ||
    packetSize !== SNAP_QUOTE_PACKET_SIZE ||
    bytes.byteLength !== FRAME_HEADER_SIZE + packetCount * packetSize
  ) {
    return null;
  }

  for (let packetIndex = 0; packetIndex < packetCount; packetIndex += 1) {
    const packetOffset = FRAME_HEADER_SIZE + packetIndex * packetSize;
    const mode = frameView.getUint8(packetOffset + SNAP_QUOTE_FIELDS.mode);
    const exchangeType = frameView.getUint8(packetOffset + SNAP_QUOTE_FIELDS.exchangeType);
    const token = readToken(bytes, packetOffset + SNAP_QUOTE_FIELDS.token);
    if (mode !== SNAP_QUOTE_MODE || exchangeType !== NFO_EXCHANGE_TYPE || token !== expectedToken) continue;

    const sequenceNumber = Number(frameView.getBigInt64(packetOffset + SNAP_QUOTE_FIELDS.sequenceNumber, true));
    const exchangeTimestamp = normalizeExchangeTimestamp(frameView.getBigInt64(packetOffset + SNAP_QUOTE_FIELDS.exchangeTimestamp, true));
    const bidQuantity = readQuantity(frameView, packetOffset + SNAP_QUOTE_FIELDS.bestBidQuantity);
    const bestBid = readPrice(frameView, packetOffset + SNAP_QUOTE_FIELDS.bestBidPrice);
    const askQuantity = readQuantity(frameView, packetOffset + SNAP_QUOTE_FIELDS.bestAskQuantity);
    const bestAsk = readPrice(frameView, packetOffset + SNAP_QUOTE_FIELDS.bestAskPrice);

    if (
      !Number.isSafeInteger(sequenceNumber) ||
      sequenceNumber < 0 ||
      !exchangeTimestamp ||
      !Number.isSafeInteger(bidQuantity) ||
      !Number.isSafeInteger(askQuantity) ||
      bidQuantity <= 0 ||
      askQuantity <= 0 ||
      !Number.isFinite(bestBid) ||
      !Number.isFinite(bestAsk) ||
      bestBid <= 0 ||
      bestAsk <= bestBid
    ) {
      return null;
    }

    return {
      token,
      exchangeType: NFO_EXCHANGE_TYPE,
      sequenceNumber,
      exchangeTimestamp,
      bestBid,
      bestAsk,
      bidQuantity,
      askQuantity
    };
  }

  return null;
}

export function isFreshMStockSnapQuote(
  quote: MStockSnapQuote | null,
  now = Date.now(),
  maxAgeMs = LIVE_PE_SNAP_QUOTE_MAX_AGE_MS
): boolean {
  if (!quote || !Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) return false;
  const ageMs = now - quote.exchangeTimestamp;
  return Boolean(
    quote.exchangeTimestamp > 0 &&
    ageMs >= 0 &&
    ageMs <= maxAgeMs &&
    getIstDateString(quote.exchangeTimestamp) === getIstDateString(now)
  );
}