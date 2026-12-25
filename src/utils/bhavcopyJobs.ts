import type { BhavcopyAvailableMember } from './bhavcopyImport';

export type BhavcopyJobState = 'queued' | 'running' | 'completed' | 'failed';
export type BhavcopyJobPhase = 'queued' | 'extracting' | 'preflight' | 'validation' | 'loading' | 'completed' | 'failed';
export type BhavcopyMemberStage = 'queued' | 'extracting' | 'extracted' | 'validating' | 'validated' | 'loading' | 'completed' | 'failed';
export type BhavcopyMemberStatus = 'queued' | 'running' | 'completed' | 'failed' | 'blocked';

export interface BhavcopyJobMember extends BhavcopyAvailableMember {
  stage: BhavcopyMemberStage;
  status: BhavcopyMemberStatus;
  rowsParsed?: number;
  rowsWritten?: number;
  skippedRows?: number;
  failedRows?: number;
  stagedFile?: string;
  error?: string;
}

export interface BhavcopyJob {
  jobId: string;
  state: BhavcopyJobState;
  phase: BhavcopyJobPhase;
  apply: boolean;
  targetTable: 'RAW_NSE_BSE_BHAVCOPY';
  totalCount: number;
  completedCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  members: BhavcopyJobMember[];
  output?: string;
  error?: string;
}

export interface BhavcopyProgressEvent {
  type: 'bhavcopy_progress';
  event: 'phase' | 'member';
  phase?: string;
  archive?: string;
  member?: string;
  stage?: string;
  rowsParsed?: number;
  rowsWritten?: number;
  skippedRows?: number;
  failedRows?: number;
  stagedFile?: string;
  error?: string;
}

export function getBhavcopyMemberProgressLabel(
  member: Pick<BhavcopyJobMember, 'stage' | 'status'>,
  apply: boolean,
  phase: BhavcopyJobPhase
): string {
  if (member.status === 'blocked') {
    return member.stage === 'validated' ? 'Preflight passed · OCI loading did not start' : 'Not processed';
  }
  if (member.status === 'failed' || member.stage === 'failed') return 'Failed';
  if (member.stage === 'queued') return 'Queued';
  if (member.stage === 'extracting') return 'Extracting CSV from ZIP';
  if (member.stage === 'extracted') return 'Extracted · ready to validate';
  if (member.stage === 'validating') return 'Validating extracted CSV';
  if (member.stage === 'validated') return apply && phase === 'loading' ? 'Validated · waiting for OCI load' : 'Preflight passed';
  if (member.stage === 'loading') return 'Loading to OCI';
  return apply ? 'Completed' : 'Validation complete · no OCI writes';
}

function cloneJob(job: BhavcopyJob): BhavcopyJob {
  return { ...job, members: job.members.map(member => ({ ...member })) };
}

function refreshCounts(job: BhavcopyJob): void {
  job.totalCount = job.members.length;
  job.completedCount = job.members.filter(member => ['completed', 'failed', 'blocked'].includes(member.status)).length;
  job.failedCount = job.members.filter(member => member.status === 'failed').length;
}

function readCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

export function applyBhavcopyProgressEvent(job: BhavcopyJob, event: BhavcopyProgressEvent, now = Date.now()): void {
  if (event.event === 'phase') {
    if (['extracting', 'preflight', 'validation', 'loading'].includes(event.phase || '')) {
      job.phase = event.phase as BhavcopyJobPhase;
      job.state = 'running';
      job.startedAt ||= new Date(now).toISOString();
    }
  } else if (event.event === 'member' && typeof event.archive === 'string' && typeof event.member === 'string') {
    const target = job.members.find(item => item.archive === event.archive && item.member === event.member);
    if (target) {
      const stage = event.stage;
      if (stage === 'extracting' || stage === 'extracted' || stage === 'validating' || stage === 'loading') {
        target.stage = stage;
        target.status = 'running';
      } else if (stage === 'validated') {
        target.stage = stage;
        target.status = 'running';
      } else if (stage === 'completed') {
        target.stage = stage;
        target.status = 'completed';
      } else if (stage === 'failed') {
        target.stage = stage;
        target.status = 'failed';
      }
      target.rowsParsed = readCount(event.rowsParsed) ?? target.rowsParsed;
      target.rowsWritten = readCount(event.rowsWritten) ?? target.rowsWritten;
      target.skippedRows = readCount(event.skippedRows) ?? target.skippedRows;
      target.failedRows = readCount(event.failedRows) ?? target.failedRows;
      if (typeof event.error === 'string') target.error = event.error.slice(0, 2_000);
      if (typeof event.stagedFile === 'string') target.stagedFile = event.stagedFile.slice(0, 2_000);
      job.state = 'running';
      job.startedAt ||= new Date(now).toISOString();
    }
  }
  job.updatedAt = new Date(now).toISOString();
  refreshCounts(job);
}

export function finishBhavcopyJob(job: BhavcopyJob, succeeded: boolean, error?: string, now = Date.now()): void {
  job.state = succeeded ? 'completed' : 'failed';
  job.phase = succeeded ? 'completed' : 'failed';
  job.finishedAt = new Date(now).toISOString();
  job.updatedAt = job.finishedAt;
  if (error) job.error = error.slice(0, 4_000);
  for (const member of job.members) {
    if (member.status === 'completed' || member.status === 'failed' || member.status === 'blocked') continue;
    if (!succeeded && job.apply && member.stage === 'validated') {
      member.status = 'blocked';
      member.error ||= 'OCI loading did not start because the selected import did not pass preflight or setup.';
      continue;
    }
    if (!succeeded && job.apply && member.stage === 'queued') {
      member.status = 'blocked';
      member.error ||= 'This member was not reached before the OCI import stopped.';
      continue;
    }
    if (succeeded) {
      member.stage = 'failed';
      member.status = 'failed';
      member.error ||= 'Importer exited without a completion result for this member.';
    } else {
      member.stage = 'failed';
      member.status = 'failed';
      member.error ||= job.error || 'Importer stopped before this member completed.';
    }
  }
  refreshCounts(job);
}

export class BhavcopyJobRegistry {
  private readonly jobs = new Map<string, { job: BhavcopyJob; expiresAt?: number }>();

  constructor(
    private readonly retentionMs = 60 * 60 * 1_000,
    private readonly maxJobs = 100
  ) {}

  create(jobId: string, members: readonly BhavcopyAvailableMember[], apply: boolean, now = Date.now()): BhavcopyJob {
    this.prune(now);
    if (this.jobs.has(jobId)) throw new Error('Bhavcopy job ID already exists.');
    if (this.jobs.size >= this.maxJobs) {
      const oldestCompleted = [...this.jobs.entries()]
        .filter(([, value]) => value.expiresAt !== undefined)
        .sort((left, right) => (left[1].expiresAt || 0) - (right[1].expiresAt || 0))[0];
      if (oldestCompleted) this.jobs.delete(oldestCompleted[0]);
      else throw new Error('Bhavcopy job registry is full; wait for an active import to finish.');
    }
    const timestamp = new Date(now).toISOString();
    const job: BhavcopyJob = {
      jobId,
      state: 'queued',
      phase: 'queued',
      apply,
      targetTable: 'RAW_NSE_BSE_BHAVCOPY',
      totalCount: members.length,
      completedCount: 0,
      failedCount: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      members: members.map(member => ({ ...member, stage: 'queued' as const, status: 'queued' as const }))
    };
    this.jobs.set(jobId, { job });
    return cloneJob(job);
  }

  get(jobId: string, now = Date.now()): BhavcopyJob | null {
    this.prune(now);
    const entry = this.jobs.get(jobId);
    return entry ? cloneJob(entry.job) : null;
  }

  update(jobId: string, update: (job: BhavcopyJob) => void, now = Date.now()): BhavcopyJob | null {
    this.prune(now);
    const entry = this.jobs.get(jobId);
    if (!entry) return null;
    update(entry.job);
    if (entry.job.state === 'completed' || entry.job.state === 'failed') {
      entry.expiresAt = now + this.retentionMs;
    }
    return cloneJob(entry.job);
  }

  private prune(now: number): void {
    for (const [jobId, entry] of this.jobs) {
      if (entry.expiresAt !== undefined && entry.expiresAt <= now) this.jobs.delete(jobId);
    }
  }
}

export class BhavcopyApplyLock {
  private activeJobId: string | null = null;

  isLocked(): boolean {
    return this.activeJobId !== null;
  }

  acquire(jobId: string): boolean {
    if (this.activeJobId !== null) return false;
    this.activeJobId = jobId;
    return true;
  }

  release(jobId: string): void {
    if (this.activeJobId === jobId) this.activeJobId = null;
  }
}