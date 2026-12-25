import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBhavcopyImporterArgs,
  getWeekendBhavcopyDates,
  validateBhavcopyArchiveSelection,
  validateBhavcopyMemberSelection
} from '../src/utils/bhavcopyImport.ts';

describe('bhavcopy archive selection', () => {
  it('accepts distinct ZIP basenames and creates explicit importer arguments', () => {
    const archives = ['202601.zip', '202602.zip'];
    assert.deepEqual(validateBhavcopyArchiveSelection(archives), archives);
    const members = [{ archive: '202601.zip', member: '20260102_NSE.csv' }];
    assert.deepEqual(buildBhavcopyImporterArgs(members, true), ['--members-stdin', '--apply']);
    assert.deepEqual(buildBhavcopyImporterArgs(members, false), ['--members-stdin', '--dry-run']);
    assert.deepEqual(buildBhavcopyImporterArgs(members, true, true), ['--members-stdin', '--apply', '--reuse-extracted']);
    assert.deepEqual(buildBhavcopyImporterArgs(members, true, false, true), ['--members-stdin', '--apply', '--confirm-weekend-members']);
  });

  it('identifies unique Saturday and Sunday trade dates without flagging weekdays', () => {
    const members = [
      { archive: '202604.zip', member: '20260424_NSE.csv' },
      { archive: '202604.zip', member: '20260425_BSE.csv' },
      { archive: '202604.zip', member: '20260425_NSEFO.csv' },
      { archive: '202604.zip', member: '20260426_BSE.csv' },
      { archive: '202604.zip', member: '20260431_NSE.csv' }
    ];
    assert.deepEqual(getWeekendBhavcopyDates(members), ['2026-04-25', '2026-04-26']);
  });

  it('rejects empty selections, paths, non-ZIP names, duplicates, and excessive selections', () => {
    assert.throws(() => validateBhavcopyArchiveSelection([]), /Select at least one/);
    assert.throws(() => validateBhavcopyArchiveSelection(['..\\secret.zip']), /not a path/);
    assert.throws(() => validateBhavcopyArchiveSelection(['202601.csv']), /not a path/);
    assert.throws(() => validateBhavcopyArchiveSelection(['202601.zip', '202601.zip']), /duplicate/);
    assert.throws(() => validateBhavcopyArchiveSelection(Array.from({ length: 51 }, (_, index) => `${index}.zip`)), /no more than 50/);
  });

  it('accepts available exact archive/member pairs and rejects unsafe or unknown members', () => {
    const available = [
      { archive: '202601.zip', member: '20260102_NSE.csv' },
      { archive: '202601.zip', member: '20260102_NSEFO.csv' }
    ];
    const selection = [{ archive: '202601.zip', member: '20260102_NSE.csv' }];
    assert.deepEqual(validateBhavcopyMemberSelection(selection, available), selection);
    assert.throws(() => validateBhavcopyMemberSelection([], available), /Select at least one/);
    assert.throws(() => validateBhavcopyMemberSelection([{ archive: '..\\outside.zip', member: '20260102_NSE.csv' }], available), /not a path/);
    assert.throws(() => validateBhavcopyMemberSelection([{ archive: '202601.zip', member: '..\\20260102_NSE.csv' }], available), /not a path/);
    assert.throws(() => validateBhavcopyMemberSelection([{ archive: '202601.zip', member: '20260103_NSE.csv' }], available), /not available/);
    assert.throws(() => validateBhavcopyMemberSelection([selection[0], selection[0]], available), /duplicate/);
  });

  it('limits exact member selections to a bounded import size', () => {
    const available = Array.from({ length: 1_001 }, (_, index) => ({
      archive: '202601.zip',
      member: `${String(20260101 + index).padStart(8, '0')}_NSE.csv`
    }));
    assert.throws(() => validateBhavcopyMemberSelection(available, available), /no more than 1000/);
  });
});