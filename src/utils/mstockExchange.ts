const MSTOCK_TYPE_B_EXCHANGE_CODES = {
  NSE: '1',
  NFO: '2',
  CDS: '3',
  BSE: '4',
  BFO: '5'
} as const;

export function getMStockTypeBExchangeCode(exchange: string): string {
  const normalizedExchange = exchange.trim().toUpperCase();
  if (!Object.hasOwn(MSTOCK_TYPE_B_EXCHANGE_CODES, normalizedExchange)) {
    throw new Error(`Unsupported MStock Type B exchange: ${exchange}`);
  }
  return MSTOCK_TYPE_B_EXCHANGE_CODES[normalizedExchange as keyof typeof MSTOCK_TYPE_B_EXCHANGE_CODES];
}

export function getMStockTypeBHistoricalExchangeName(exchange: string): string {
  const normalizedExchange = exchange.trim().toUpperCase();
  if (!Object.hasOwn(MSTOCK_TYPE_B_EXCHANGE_CODES, normalizedExchange)) {
    throw new Error(`Unsupported MStock Type B exchange: ${exchange}`);
  }
  return normalizedExchange;
}