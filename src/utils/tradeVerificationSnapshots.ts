import { readJsonApiResponse } from './apiResponse';

export const MAX_TRADE_VERIFICATION_SNAPSHOTS = 20;

export interface TradeVerificationSnapshotSummary {
  id: string;
  marketDate: string;
  requestedAt: string;
  savedAt: string;
  dataSource: string;
  totalSymbols: number;
  signalCount: number;
  selectedRanks: number[];
  openingDropThresholdPct: number;
}

export interface TradeVerificationSnapshot<T = unknown> extends TradeVerificationSnapshotSummary {
  result: T;
}

export function sortTradeVerificationSnapshots<T extends { savedAt: string }>(snapshots: T[], limit = MAX_TRADE_VERIFICATION_SNAPSHOTS): T[] {
  return [...snapshots]
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    .slice(0, limit);
}

async function readSnapshotJson<T>(url: string, action: string): Promise<T> {
  const response = await fetch(url);
  const data = await readJsonApiResponse<{ ok: boolean; error?: string } & T>(response, action);
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `${action} failed (HTTP ${response.status}).`);
  }
  return data;
}

export async function listTradeVerificationSnapshots(): Promise<TradeVerificationSnapshotSummary[]> {
  const data = await readSnapshotJson<{ snapshots: TradeVerificationSnapshotSummary[] }>(
    '/api/trade-verification/snapshots',
    'Saved audit list'
  );
  return sortTradeVerificationSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
}

export async function loadTradeVerificationSnapshot<T>(id: string): Promise<TradeVerificationSnapshot<T>> {
  const data = await readSnapshotJson<{ snapshot: TradeVerificationSnapshot<T> }>(
    `/api/trade-verification/snapshots/${encodeURIComponent(id)}`,
    'Saved audit snapshot'
  );
  return data.snapshot;
}