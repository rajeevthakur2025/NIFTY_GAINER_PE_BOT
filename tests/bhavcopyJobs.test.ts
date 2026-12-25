import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyBhavcopyProgressEvent,
  BhavcopyApplyLock,
  BhavcopyJobRegistry,
  finishBhavcopyJob,
  getBhavcopyMemberProgressLabel
} from '../src/utils/bhavcopyJobs.ts';

const member = {
  archive: '202601.zip',
  member: '20260102_NSE.csv',
  tradeDate: '2026-01-02',
  dataset: 'NSE' as const
};

describe('Bhavcopy background job registry', () => {
  it('creates jobs, tracks member progress, and returns a snapshot', () => {
    const jobs = new BhavcopyJobRegistry();
    const created = jobs.create('job-1', [member], true, 1_000);
    assert.equal(created.state, 'queued');
    assert.equal(created.totalCount, 1);
    assert.equal(jobs.get('unknown', 1_000), null);

    jobs.update('job-1', job => applyBhavcopyProgressEvent(job, {
      type: 'bhavcopy_progress', event: 'phase', phase: 'preflight'
    }, 2_000), 2_000);
    jobs.update('job-1', job => applyBhavcopyProgressEvent(job, {
      type: 'bhavcopy_progress', event: 'member', ...member,
      stage: 'validated', rowsParsed: 12, skippedRows: 1
    }, 3_000), 3_000);

    const snapshot = jobs.get('job-1', 3_000);
    assert.equal(snapshot?.phase, 'preflight');
    assert.equal(snapshot?.members[0].stage, 'validated');
    assert.equal(snapshot?.members[0].rowsParsed, 12);
    assert.equal(snapshot?.completedCount, 0);
  });

  it('marks verified completion and partial preflight failures without implying OCI writes', () => {
    const jobs = new BhavcopyJobRegistry();
    jobs.create('job-2', [member], true, 1_000);
    jobs.update('job-2', job => {
      applyBhavcopyProgressEvent(job, {
        type: 'bhavcopy_progress', event: 'member', ...member,
        stage: 'validated', rowsParsed: 12
      }, 2_000);
      finishBhavcopyJob(job, false, 'Another member failed validation.', 3_000);
    }, 3_000);
    const failed = jobs.get('job-2', 3_000);
    assert.equal(failed?.state, 'failed');
    assert.equal(failed?.members[0].status, 'blocked');
    assert.equal(failed?.members[0].rowsWritten, undefined);

    jobs.create('job-3', [member], false, 4_000);
    jobs.update('job-3', job => {
      applyBhavcopyProgressEvent(job, {
        type: 'bhavcopy_progress', event: 'member', ...member,
        stage: 'completed', rowsParsed: 12
      }, 5_000);
      finishBhavcopyJob(job, true, undefined, 6_000);
    }, 6_000);
    assert.equal(jobs.get('job-3', 6_000)?.members[0].status, 'completed');
  });

  it('expires completed records and rejects creation when all bounded slots are active', () => {
    const jobs = new BhavcopyJobRegistry(100, 1);
    jobs.create('job-4', [member], false, 1_000);
    assert.throws(() => jobs.create('job-5', [member], false, 1_050), /registry is full/);
    jobs.update('job-4', job => finishBhavcopyJob(job, true, undefined, 1_100), 1_100);
    assert.equal(jobs.get('job-4', 1_201), null);
    assert.equal(jobs.create('job-5', [member], false, 1_201).jobId, 'job-5');
  });

  it('serializes apply jobs and releases only the owning job lock', () => {
    const lock = new BhavcopyApplyLock();
    assert.equal(lock.isLocked(), false);
    assert.equal(lock.acquire('job-6'), true);
    assert.equal(lock.acquire('job-7'), false);
    lock.release('job-7');
    assert.equal(lock.isLocked(), true);
    lock.release('job-6');
    assert.equal(lock.isLocked(), false);
  });

  it('retains a Python launch failure as a pollable failed job', () => {
    const jobs = new BhavcopyJobRegistry();
    jobs.create('job-8', [member], true, 1_000);
    jobs.update('job-8', job => finishBhavcopyJob(job, false, 'Python was not found.', 2_000), 2_000);
    const failed = jobs.get('job-8', 2_000);
    assert.equal(failed?.state, 'failed');
    assert.equal(failed?.error, 'Python was not found.');
    assert.equal(failed?.members[0].status, 'blocked');
  });

  it('keeps validation-only progress distinct from OCI loading', () => {
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'extracting', status: 'running' }, false, 'extracting'), 'Extracting CSV from ZIP');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'extracted', status: 'running' }, false, 'extracting'), 'Extracted · ready to validate');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'validating', status: 'running' }, false, 'validation'), 'Validating extracted CSV');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'completed', status: 'completed' }, false, 'completed'), 'Validation complete · no OCI writes');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'loading', status: 'running' }, true, 'loading'), 'Loading to OCI');
  });

  it('covers progress counters, ignored events, and unreported member completion', () => {
    const jobs = new BhavcopyJobRegistry();
    const job = jobs.create('job-9', [member, {
      ...member,
      member: '20260103_NSE.csv',
      tradeDate: '2026-01-03'
    }], true, 1_000);
    applyBhavcopyProgressEvent(job, { type: 'bhavcopy_progress', event: 'phase', phase: 'completed' }, 2_000);
    applyBhavcopyProgressEvent(job, { type: 'bhavcopy_progress', event: 'member', stage: 'failed' }, 3_000);
    applyBhavcopyProgressEvent(job, {
      type: 'bhavcopy_progress', event: 'member', ...member, stage: 'loading',
      rowsParsed: -1, rowsWritten: 3.8, skippedRows: Number.NaN, failedRows: 2,
      error: 'x'.repeat(2_001)
    }, 4_000);
    assert.equal(job.members[0].status, 'running');
    assert.equal(job.members[0].rowsParsed, undefined);
    assert.equal(job.members[0].rowsWritten, 3);
    assert.equal(job.members[0].skippedRows, undefined);
    assert.equal(job.members[0].failedRows, 2);
    assert.equal(job.members[0].error?.length, 2_000);
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'validated', status: 'blocked' }, true, 'loading'), 'Preflight passed · OCI loading did not start');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'queued', status: 'blocked' }, true, 'failed'), 'Not processed');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'validated', status: 'running' }, true, 'loading'), 'Validated · waiting for OCI load');
    assert.equal(getBhavcopyMemberProgressLabel({ stage: 'failed', status: 'running' }, true, 'failed'), 'Failed');

    finishBhavcopyJob(job, true, undefined, 5_000);
    assert.equal(job.members[0].status, 'failed');
    assert.equal(job.members[0].error?.length, 2_000);
    assert.match(job.members[1].error || '', /without a completion result/);
  });
});