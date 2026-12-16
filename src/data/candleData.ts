export interface TickData {
  time: string; // e.g. "09:16:12"
  minute: string; // e.g. "09:16"
  spot_ltp: number;
  spot_bid: number;
  spot_ask: number;
  put_ltp: number;
  put_bid: number;
  put_ask: number;
  spread: number;
  volume: number;
  aggressor: 'BUY' | 'SELL';
}

export interface Candle {
  time: string; // "09:15:00", "09:16:00", etc.
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  put_open: number;
  put_high: number;
  put_low: number;
  put_close: number;
  ticks: TickData[];
}

export interface TimingStrategy {
  id: '15m' | '30m' | '45m';
  name: string;
  exitTime: string;
  durationMinutes: number;
  tagline: string;
  description: string;
  pros: string[];
  cons: string[];
}

export const TIMING_STRATEGIES: TimingStrategy[] = [
  {
    id: '15m',
    name: '15-Min Quick Scalp',
    exitTime: '09:30:00',
    durationMinutes: 14,
    tagline: 'Standard Fast Exit (Anti-Theta)',
    description: 'Squares off at 09:30 AM sharp to eliminate post-opening time decay and avoid intraday volatility whipsaws.',
    pros: ['Completely shields position from intraday theta decay', 'Locks quick profits on rapid opening momentum dips', 'Highest trade turnaround and capital recycling'],
    cons: ['Exits before secondary breakdown waves develop', 'May miss multi-legged morning trend continuations']
  },
  {
    id: '30m',
    name: '30-Min Trend Extension',
    exitTime: '09:45:00',
    durationMinutes: 29,
    tagline: 'Momentum Continuation (+30 Min Extension)',
    description: 'Extends holding window till 09:45 AM to capture secondary breakdown waves when morning low is breached.',
    pros: ['Captures the largest daily Put option price expansions', 'Exploits institutional sell flows following morning retests', 'Highest average gross P&L on strong trending breakdown days'],
    cons: ['Exposes option to 15 extra minutes of theta decay if stock chops', 'Requires strict stop-loss if opening low is not broken']
  },
  {
    id: '45m',
    name: '45-Min Full Session',
    exitTime: '10:00:00',
    durationMinutes: 44,
    tagline: 'Complete Opening Session (10:00 AM Close)',
    description: 'Maintains position through the entire opening hour up to 10:00 AM IST before midday liquidity drought sets in.',
    pros: ['Captures full morning trend cycles and large intraday extensions', 'Allows volatile stocks ample room to complete mean-reversion waves', 'Full-session clarity on pre-noon order flow'],
    cons: ['Noticeable options premium erosion from time decay and IV contraction', 'Reversal risk if institutions initiate morning short-covering rallies']
  }
];

// Helper to generate realistic ticks for a given 1-minute candle
function generateTicksForCandle(
  minuteStr: string,
  spotO: number,
  spotH: number,
  spotL: number,
  spotC: number,
  putO: number,
  putH: number,
  putL: number,
  putC: number
): TickData[] {
  const seconds = ['08', '19', '31', '44', '57'];
  const ticks: TickData[] = [];

  const spotPoints = [
    spotO,
    spotO + (spotH - spotO) * 0.7,
    spotL + (spotH - spotL) * 0.3,
    spotL,
    spotC
  ];

  const putPoints = [
    putO,
    putO + (putH - putO) * 0.3,
    putH,
    putL + (putH - putL) * 0.4,
    putC
  ];

  for (let i = 0; i < 5; i++) {
    const sPrice = Math.round(spotPoints[i] * 100) / 100;
    const pPrice = Math.round(putPoints[i] * 100) / 100;
    const spread = 0.25;
    const aggressor: 'BUY' | 'SELL' = i % 2 === 0 ? 'BUY' : 'SELL';

    ticks.push({
      time: `${minuteStr}:${seconds[i]}`,
      minute: minuteStr,
      spot_ltp: sPrice,
      spot_bid: Math.round((sPrice - 0.15) * 100) / 100,
      spot_ask: Math.round((sPrice + 0.15) * 100) / 100,
      put_ltp: pPrice,
      put_bid: Math.round((pPrice - spread / 2) * 100) / 100,
      put_ask: Math.round((pPrice + spread / 2) * 100) / 100,
      spread: spread,
      volume: 850 + (i * 240) + ((sPrice * 10) % 500),
      aggressor
    });
  }

  return ticks;
}

// 46 granular 1-minute candles from 09:15:00 to 10:00:00 IST
const legacyIllustrativeCandles: Candle[] = [
  // 09:15 - 09:30: The Initial 15-Minute Window
  {
    time: "09:15:00",
    open: 1280.0,
    high: 1295.0,
    low: 1278.0,
    close: 1290.0,
    volume: 145000,
    put_open: 155.0,
    put_high: 158.0,
    put_low: 152.0,
    put_close: 154.5,
    ticks: generateTicksForCandle("09:15", 1280.0, 1295.0, 1278.0, 1290.0, 155.0, 158.0, 152.0, 154.5)
  },
  {
    time: "09:16:00",
    open: 1290.0,
    high: 1292.0,
    low: 1272.5,
    close: 1275.0,
    volume: 220000,
    put_open: 154.5,
    put_high: 165.0,
    put_low: 154.0,
    put_close: 162.97,
    ticks: generateTicksForCandle("09:16", 1290.0, 1292.0, 1272.5, 1275.0, 154.5, 165.0, 154.0, 162.97)
  },
  {
    time: "09:17:00",
    open: 1275.0,
    high: 1278.0,
    low: 1268.0,
    close: 1270.5,
    volume: 190000,
    put_open: 162.97,
    put_high: 170.0,
    put_low: 160.0,
    put_close: 167.5,
    ticks: generateTicksForCandle("09:17", 1275.0, 1278.0, 1268.0, 1270.5, 162.97, 170.0, 160.0, 167.5)
  },
  {
    time: "09:18:00",
    open: 1270.5,
    high: 1274.0,
    low: 1265.0,
    close: 1268.0,
    volume: 155000,
    put_open: 167.5,
    put_high: 172.0,
    put_low: 164.0,
    put_close: 169.0,
    ticks: generateTicksForCandle("09:18", 1270.5, 1274.0, 1265.0, 1268.0, 167.5, 172.0, 164.0, 169.0)
  },
  {
    time: "09:19:00",
    open: 1268.0,
    high: 1272.0,
    low: 1264.0,
    close: 1270.0,
    volume: 135000,
    put_open: 169.0,
    put_high: 170.0,
    put_low: 162.0,
    put_close: 164.0,
    ticks: generateTicksForCandle("09:19", 1268.0, 1272.0, 1264.0, 1270.0, 169.0, 170.0, 162.0, 164.0)
  },
  {
    time: "09:20:00",
    open: 1270.0,
    high: 1275.0,
    low: 1268.0,
    close: 1273.0,
    volume: 120000,
    put_open: 164.0,
    put_high: 166.0,
    put_low: 159.0,
    put_close: 161.0,
    ticks: generateTicksForCandle("09:20", 1270.0, 1275.0, 1268.0, 1273.0, 164.0, 166.0, 159.0, 161.0)
  },
  {
    time: "09:21:00",
    open: 1273.0,
    high: 1277.0,
    low: 1271.0,
    close: 1275.5,
    volume: 125000,
    put_open: 161.0,
    put_high: 163.0,
    put_low: 156.0,
    put_close: 158.0,
    ticks: generateTicksForCandle("09:21", 1273.0, 1277.0, 1271.0, 1275.5, 161.0, 163.0, 156.0, 158.0)
  },
  {
    time: "09:22:00",
    open: 1275.5,
    high: 1279.0,
    low: 1273.0,
    close: 1278.0,
    volume: 145000,
    put_open: 158.0,
    put_high: 160.0,
    put_low: 154.0,
    put_close: 155.0,
    ticks: generateTicksForCandle("09:22", 1275.5, 1279.0, 1273.0, 1278.0, 158.0, 160.0, 154.0, 155.0)
  },
  {
    time: "09:23:00",
    open: 1278.0,
    high: 1280.0,
    low: 1275.0,
    close: 1276.5,
    volume: 105000,
    put_open: 155.0,
    put_high: 159.0,
    put_low: 153.0,
    put_close: 157.0,
    ticks: generateTicksForCandle("09:23", 1278.0, 1280.0, 1275.0, 1276.5, 155.0, 159.0, 153.0, 157.0)
  },
  {
    time: "09:24:00",
    open: 1276.5,
    high: 1278.0,
    low: 1272.0,
    close: 1274.0,
    volume: 110000,
    put_open: 157.0,
    put_high: 162.0,
    put_low: 156.0,
    put_close: 160.0,
    ticks: generateTicksForCandle("09:24", 1276.5, 1278.0, 1272.0, 1274.0, 157.0, 162.0, 156.0, 160.0)
  },
  {
    time: "09:25:00",
    open: 1274.0,
    high: 1276.0,
    low: 1270.0,
    close: 1272.0,
    volume: 140000,
    put_open: 160.0,
    put_high: 165.0,
    put_low: 158.0,
    put_close: 163.0,
    ticks: generateTicksForCandle("09:25", 1274.0, 1276.0, 1270.0, 1272.0, 160.0, 165.0, 158.0, 163.0)
  },
  {
    time: "09:26:00",
    open: 1272.0,
    high: 1274.0,
    low: 1269.0,
    close: 1273.5,
    volume: 115000,
    put_open: 163.0,
    put_high: 164.0,
    put_low: 159.0,
    put_close: 161.0,
    ticks: generateTicksForCandle("09:26", 1272.0, 1274.0, 1269.0, 1273.5, 163.0, 164.0, 159.0, 161.0)
  },
  {
    time: "09:27:00",
    open: 1273.5,
    high: 1276.0,
    low: 1271.5,
    close: 1275.0,
    volume: 130000,
    put_open: 161.0,
    put_high: 163.0,
    put_low: 157.0,
    put_close: 159.0,
    ticks: generateTicksForCandle("09:27", 1273.5, 1276.0, 1271.5, 1275.0, 161.0, 163.0, 157.0, 159.0)
  },
  {
    time: "09:28:00",
    open: 1275.0,
    high: 1278.0,
    low: 1273.0,
    close: 1277.0,
    volume: 155000,
    put_open: 159.0,
    put_high: 161.0,
    put_low: 155.0,
    put_close: 157.0,
    ticks: generateTicksForCandle("09:28", 1275.0, 1278.0, 1273.0, 1277.0, 159.0, 161.0, 155.0, 157.0)
  },
  {
    time: "09:29:00",
    open: 1277.0,
    high: 1280.0,
    low: 1275.0,
    close: 1279.5,
    volume: 195000,
    put_open: 157.0,
    put_high: 160.0,
    put_low: 154.0,
    put_close: 156.0,
    ticks: generateTicksForCandle("09:29", 1277.0, 1280.0, 1275.0, 1279.5, 157.0, 160.0, 154.0, 156.0)
  },
  {
    time: "09:30:00", // Milestone: 15-Minute Exit Target
    open: 1279.5,
    high: 1282.0,
    low: 1277.0,
    close: 1280.0,
    volume: 245000,
    put_open: 156.0,
    put_high: 162.0,
    put_low: 158.0,
    put_close: 160.45,
    ticks: generateTicksForCandle("09:30", 1279.5, 1282.0, 1277.0, 1280.0, 156.0, 162.0, 158.0, 160.45)
  },

  // 09:31 - 09:45: The Extended 30-Minute Extension (Secondary Breakdown Wave)
  {
    time: "09:31:00",
    open: 1280.0,
    high: 1281.5,
    low: 1276.5,
    close: 1278.0,
    volume: 210000,
    put_open: 160.45,
    put_high: 164.0,
    put_low: 159.5,
    put_close: 162.8,
    ticks: generateTicksForCandle("09:31", 1280.0, 1281.5, 1276.5, 1278.0, 160.45, 164.0, 159.5, 162.8)
  },
  {
    time: "09:32:00",
    open: 1278.0,
    high: 1278.5,
    low: 1273.0,
    close: 1274.0,
    volume: 235000,
    put_open: 162.8,
    put_high: 167.5,
    put_low: 162.0,
    put_close: 166.5,
    ticks: generateTicksForCandle("09:32", 1278.0, 1278.5, 1273.0, 1274.0, 162.8, 167.5, 162.0, 166.5)
  },
  {
    time: "09:33:00",
    open: 1274.0,
    high: 1274.5,
    low: 1269.0,
    close: 1270.0,
    volume: 275000,
    put_open: 166.5,
    put_high: 171.0,
    put_low: 165.5,
    put_close: 169.8,
    ticks: generateTicksForCandle("09:33", 1274.0, 1274.5, 1269.0, 1270.0, 166.5, 171.0, 165.5, 169.8)
  },
  {
    time: "09:34:00",
    open: 1270.0,
    high: 1271.0,
    low: 1266.0,
    close: 1267.5,
    volume: 290000,
    put_open: 169.8,
    put_high: 173.5,
    put_low: 168.0,
    put_close: 172.4,
    ticks: generateTicksForCandle("09:34", 1270.0, 1271.0, 1266.0, 1267.5, 169.8, 173.5, 168.0, 172.4)
  },
  {
    time: "09:35:00",
    open: 1267.5,
    high: 1268.0,
    low: 1262.5,
    close: 1263.8,
    volume: 320000,
    put_open: 172.4,
    put_high: 177.5,
    put_low: 171.5,
    put_close: 176.2,
    ticks: generateTicksForCandle("09:35", 1267.5, 1268.0, 1262.5, 1263.8, 172.4, 177.5, 171.5, 176.2)
  },
  {
    time: "09:36:00", // Intraday Spot Low & Option Peak
    open: 1263.8,
    high: 1264.5,
    low: 1260.0,
    close: 1261.2,
    volume: 360000,
    put_open: 176.2,
    put_high: 180.2,
    put_low: 175.0,
    put_close: 179.5,
    ticks: generateTicksForCandle("09:36", 1263.8, 1264.5, 1260.0, 1261.2, 176.2, 180.2, 175.0, 179.5)
  },
  {
    time: "09:37:00",
    open: 1261.2,
    high: 1265.0,
    low: 1261.0,
    close: 1264.0,
    volume: 240000,
    put_open: 179.5,
    put_high: 180.0,
    put_low: 175.5,
    put_close: 176.8,
    ticks: generateTicksForCandle("09:37", 1261.2, 1265.0, 1261.0, 1264.0, 179.5, 180.0, 175.5, 176.8)
  },
  {
    time: "09:38:00",
    open: 1264.0,
    high: 1266.0,
    low: 1263.0,
    close: 1265.0,
    volume: 205000,
    put_open: 176.8,
    put_high: 177.5,
    put_low: 174.0,
    put_close: 175.2,
    ticks: generateTicksForCandle("09:38", 1264.0, 1266.0, 1263.0, 1265.0, 176.8, 177.5, 174.0, 175.2)
  },
  {
    time: "09:39:00",
    open: 1265.0,
    high: 1267.5,
    low: 1264.5,
    close: 1266.2,
    volume: 185000,
    put_open: 175.2,
    put_high: 176.0,
    put_low: 173.0,
    put_close: 174.0,
    ticks: generateTicksForCandle("09:39", 1265.0, 1267.5, 1264.5, 1266.2, 175.2, 176.0, 173.0, 174.0)
  },
  {
    time: "09:40:00",
    open: 1266.2,
    high: 1268.5,
    low: 1265.5,
    close: 1267.5,
    volume: 165000,
    put_open: 174.0,
    put_high: 174.5,
    put_low: 171.5,
    put_close: 172.9,
    ticks: generateTicksForCandle("09:40", 1266.2, 1268.5, 1265.5, 1267.5, 174.0, 174.5, 171.5, 172.9)
  },
  {
    time: "09:41:00",
    open: 1267.5,
    high: 1270.0,
    low: 1266.0,
    close: 1269.0,
    volume: 180000,
    put_open: 172.9,
    put_high: 173.5,
    put_low: 170.0,
    put_close: 171.1,
    ticks: generateTicksForCandle("09:41", 1267.5, 1270.0, 1266.0, 1269.0, 172.9, 173.5, 170.0, 171.1)
  },
  {
    time: "09:42:00",
    open: 1269.0,
    high: 1270.5,
    low: 1267.0,
    close: 1268.0,
    volume: 150000,
    put_open: 171.1,
    put_high: 173.5,
    put_low: 170.5,
    put_close: 172.5,
    ticks: generateTicksForCandle("09:42", 1269.0, 1270.5, 1267.0, 1268.0, 171.1, 173.5, 170.5, 172.5)
  },
  {
    time: "09:43:00",
    open: 1268.0,
    high: 1268.5,
    low: 1265.5,
    close: 1267.0,
    volume: 140000,
    put_open: 172.5,
    put_high: 174.5,
    put_low: 171.8,
    put_close: 173.2,
    ticks: generateTicksForCandle("09:43", 1268.0, 1268.5, 1265.5, 1267.0, 172.5, 174.5, 171.8, 173.2)
  },
  {
    time: "09:44:00",
    open: 1267.0,
    high: 1267.5,
    low: 1265.0,
    close: 1266.5,
    volume: 160000,
    put_open: 173.2,
    put_high: 175.0,
    put_low: 172.5,
    put_close: 173.8,
    ticks: generateTicksForCandle("09:44", 1267.0, 1267.5, 1265.0, 1266.5, 173.2, 175.0, 172.5, 173.8)
  },
  {
    time: "09:45:00", // Milestone: 30-Minute Exit Target
    open: 1266.5,
    high: 1267.5,
    low: 1264.5,
    close: 1266.0,
    volume: 195000,
    put_open: 173.8,
    put_high: 176.0,
    put_low: 173.0,
    put_close: 174.2,
    ticks: generateTicksForCandle("09:45", 1266.5, 1267.5, 1264.5, 1266.0, 173.8, 176.0, 173.0, 174.2)
  },

  // 09:46 - 10:00: The Final 15-Minute Window (Consolidation & Theta Decay Phase)
  {
    time: "09:46:00",
    open: 1266.0,
    high: 1268.0,
    low: 1265.5,
    close: 1267.0,
    volume: 130000,
    put_open: 174.2,
    put_high: 174.5,
    put_low: 171.5,
    put_close: 172.8,
    ticks: generateTicksForCandle("09:46", 1266.0, 1268.0, 1265.5, 1267.0, 174.2, 174.5, 171.5, 172.8)
  },
  {
    time: "09:47:00",
    open: 1267.0,
    high: 1269.5,
    low: 1266.5,
    close: 1268.5,
    volume: 125000,
    put_open: 172.8,
    put_high: 173.0,
    put_low: 169.5,
    put_close: 170.5,
    ticks: generateTicksForCandle("09:47", 1267.0, 1269.5, 1266.5, 1268.5, 172.8, 173.0, 169.5, 170.5)
  },
  {
    time: "09:48:00",
    open: 1268.5,
    high: 1270.0,
    low: 1267.5,
    close: 1269.0,
    volume: 110000,
    put_open: 170.5,
    put_high: 171.0,
    put_low: 168.5,
    put_close: 169.8,
    ticks: generateTicksForCandle("09:48", 1268.5, 1270.0, 1267.5, 1269.0, 170.5, 171.0, 168.5, 169.8)
  },
  {
    time: "09:49:00",
    open: 1269.0,
    high: 1271.0,
    low: 1268.0,
    close: 1270.2,
    volume: 115000,
    put_open: 169.8,
    put_high: 170.2,
    put_low: 167.5,
    put_close: 168.4,
    ticks: generateTicksForCandle("09:49", 1269.0, 1271.0, 1268.0, 1270.2, 169.8, 170.2, 167.5, 168.4)
  },
  {
    time: "09:50:00",
    open: 1270.2,
    high: 1272.5,
    low: 1269.5,
    close: 1271.5,
    volume: 140000,
    put_open: 168.4,
    put_high: 169.0,
    put_low: 166.0,
    put_close: 167.1,
    ticks: generateTicksForCandle("09:50", 1270.2, 1272.5, 1269.5, 1271.5, 168.4, 169.0, 166.0, 167.1)
  },
  {
    time: "09:51:00",
    open: 1271.5,
    high: 1272.0,
    low: 1269.5,
    close: 1271.0,
    volume: 105000,
    put_open: 167.1,
    put_high: 168.5,
    put_low: 166.5,
    put_close: 167.3,
    ticks: generateTicksForCandle("09:51", 1271.5, 1272.0, 1269.5, 1271.0, 167.1, 168.5, 166.5, 167.3)
  },
  {
    time: "09:52:00",
    open: 1271.0,
    high: 1273.0,
    low: 1270.0,
    close: 1272.0,
    volume: 115000,
    put_open: 167.3,
    put_high: 168.0,
    put_low: 165.5,
    put_close: 166.5,
    ticks: generateTicksForCandle("09:52", 1271.0, 1273.0, 1270.0, 1272.0, 167.3, 168.0, 165.5, 166.5)
  },
  {
    time: "09:53:00",
    open: 1272.0,
    high: 1274.5,
    low: 1271.0,
    close: 1273.5,
    volume: 120000,
    put_open: 166.5,
    put_high: 167.0,
    put_low: 164.5,
    put_close: 165.2,
    ticks: generateTicksForCandle("09:53", 1272.0, 1274.5, 1271.0, 1273.5, 166.5, 167.0, 164.5, 165.2)
  },
  {
    time: "09:54:00",
    open: 1273.5,
    high: 1274.0,
    low: 1271.5,
    close: 1273.0,
    volume: 98000,
    put_open: 165.2,
    put_high: 166.5,
    put_low: 164.0,
    put_close: 165.5,
    ticks: generateTicksForCandle("09:54", 1273.5, 1274.0, 1271.5, 1273.0, 165.2, 166.5, 164.0, 165.5)
  },
  {
    time: "09:55:00",
    open: 1273.0,
    high: 1275.0,
    low: 1272.0,
    close: 1274.0,
    volume: 110000,
    put_open: 165.5,
    put_high: 166.0,
    put_low: 163.5,
    put_close: 164.8,
    ticks: generateTicksForCandle("09:55", 1273.0, 1275.0, 1272.0, 1274.0, 165.5, 166.0, 163.5, 164.8)
  },
  {
    time: "09:56:00",
    open: 1274.0,
    high: 1276.0,
    low: 1273.0,
    close: 1275.2,
    volume: 135000,
    put_open: 164.8,
    put_high: 165.5,
    put_low: 162.5,
    put_close: 163.6,
    ticks: generateTicksForCandle("09:56", 1274.0, 1276.0, 1273.0, 1275.2, 164.8, 165.5, 162.5, 163.6)
  },
  {
    time: "09:57:00",
    open: 1275.2,
    high: 1276.0,
    low: 1273.5,
    close: 1274.8,
    volume: 105000,
    put_open: 163.6,
    put_high: 165.0,
    put_low: 162.8,
    put_close: 164.0,
    ticks: generateTicksForCandle("09:57", 1275.2, 1276.0, 1273.5, 1274.8, 163.6, 165.0, 162.8, 164.0)
  },
  {
    time: "09:58:00",
    open: 1274.8,
    high: 1276.8,
    low: 1274.0,
    close: 1275.5,
    volume: 115000,
    put_open: 164.0,
    put_high: 164.5,
    put_low: 162.0,
    put_close: 163.2,
    ticks: generateTicksForCandle("09:58", 1274.8, 1276.8, 1274.0, 1275.5, 164.0, 164.5, 162.0, 163.2)
  },
  {
    time: "09:59:00",
    open: 1275.5,
    high: 1277.5,
    low: 1274.5,
    close: 1276.0,
    volume: 125000,
    put_open: 163.2,
    put_high: 163.8,
    put_low: 161.5,
    put_close: 162.8,
    ticks: generateTicksForCandle("09:59", 1275.5, 1277.5, 1274.5, 1276.0, 163.2, 163.8, 161.5, 162.8)
  },
  {
    time: "10:00:00", // Milestone: 45-Minute Exit Target
    open: 1276.0,
    high: 1278.0,
    low: 1275.0,
    close: 1276.5,
    volume: 165000,
    put_open: 162.8,
    put_high: 163.5,
    put_low: 161.0,
    put_close: 162.2,
    ticks: generateTicksForCandle("10:00", 1276.0, 1278.0, 1275.0, 1276.5, 162.8, 163.5, 161.0, 162.2)
  }
];

// Legacy example candles are intentionally not exposed as market data.
void legacyIllustrativeCandles;
export const targeted45MinCandles: Candle[] = [];
export const allSessionTicks: TickData[] = [];

// Format waitMinutes (from 09:15 AM) into HH:MM:00 IST string
export function formatExitTimeFromWaitMinutes(waitMinutes: number): string {
  const clamped = Math.max(1, Math.min(45, Math.round(waitMinutes)));
  const totalMinutes = 9 * 60 + 15 + clamped;
  const hrs = Math.floor(totalMinutes / 60).toString().padStart(2, '0');
  const mins = (totalMinutes % 60).toString().padStart(2, '0');
  return `${hrs}:${mins}:00`;
}

// Helper to format tick data for CSV export (covers both Underlying Stock and Traded PE)
export function generateTicksCsv(
  underlyingSymbol = "TECHM",
  peContract = "TECHM24JAN3150PE",
  spotScale = 1,
  putScale = 1
): string {
  const headers = [
    "Timestamp",
    "Minute_Candle",
    "Underlying_Stock",
    "Spot_LTP",
    "Spot_Bid",
    "Spot_Ask",
    "Traded_PE_Contract",
    "PE_LTP",
    "PE_Bid",
    "PE_Ask",
    "PE_Bid_Ask_Spread",
    "Tick_Volume",
    "Aggressor_Side"
  ].join(",");

  const rows = allSessionTicks.map(t =>
    [
      t.time,
      t.minute,
      underlyingSymbol,
      (t.spot_ltp * spotScale).toFixed(2),
      (t.spot_bid * spotScale).toFixed(2),
      (t.spot_ask * spotScale).toFixed(2),
      peContract,
      (t.put_ltp * putScale).toFixed(2),
      (t.put_bid * putScale).toFixed(2),
      (t.put_ask * putScale).toFixed(2),
      t.spread.toFixed(2),
      t.volume,
      t.aggressor
    ].join(",")
  );

  return headers + "\n" + rows.join("\n");
}

// Helper to format 1-minute candle OHLCV CSV for both Underlying Stock and Traded PE
export function generateCandlesCsv(
  underlyingSymbol = "TECHM",
  peContract = "TECHM24JAN3150PE",
  spotScale = 1,
  putScale = 1,
  maxMinutes = 45
): string {
  const headers = [
    "Candle_Time_IST",
    "Minutes_From_Open",
    "Underlying_Stock",
    "Stock_Open",
    "Stock_High",
    "Stock_Low",
    "Stock_Close",
    "Stock_Volume",
    "Traded_PE_Contract",
    "PE_Open",
    "PE_High",
    "PE_Low",
    "PE_Close"
  ].join(",");

  const sliceCount = Math.max(2, Math.min(targeted45MinCandles.length, maxMinutes + 1));
  const rows = targeted45MinCandles.slice(0, sliceCount).map((c, idx) =>
    [
      c.time,
      idx,
      underlyingSymbol,
      (c.open * spotScale).toFixed(2),
      (c.high * spotScale).toFixed(2),
      (c.low * spotScale).toFixed(2),
      (c.close * spotScale).toFixed(2),
      c.volume,
      peContract,
      (c.put_open * putScale).toFixed(2),
      (c.put_high * putScale).toFixed(2),
      (c.put_low * putScale).toFixed(2),
      (c.put_close * putScale).toFixed(2)
    ].join(",")
  );

  return headers + "\n" + rows.join("\n");
}

