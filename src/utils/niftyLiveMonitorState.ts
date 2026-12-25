export type NiftyScanProgressStatus = 'DISCONNECTED' | 'LOADING' | 'COMPLETE' | 'INCOMPLETE' | 'MONITORING' | 'IDLE';

export interface NiftyScanProgressInput {
  connected: boolean;
  loading: boolean;
  polling: boolean;
  hasResults: boolean;
  comparedCount: number;
  expectedCount: number;
  unavailableCount: number;
}

export function getNiftyScanProgressStatus(input: NiftyScanProgressInput): NiftyScanProgressStatus {
  if (!input.connected) return 'DISCONNECTED';
  if (input.loading) return 'LOADING';
  if (input.hasResults) {
    return input.comparedCount === input.expectedCount && input.unavailableCount === 0
      ? 'COMPLETE'
      : 'INCOMPLETE';
  }
  return input.polling ? 'MONITORING' : 'IDLE';
}