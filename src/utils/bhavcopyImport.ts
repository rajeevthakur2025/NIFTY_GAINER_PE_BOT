export const MAX_BHAVCOPY_ARCHIVES_PER_IMPORT = 50;
export const MAX_BHAVCOPY_MEMBERS_PER_IMPORT = 1_000;

export interface BhavcopyMemberSelection {
  archive: string;
  member: string;
}

export interface BhavcopyAvailableMember extends BhavcopyMemberSelection {
  tradeDate: string;
  dataset: 'NSE' | 'NSEFO' | 'BSE';
}

export function getWeekendBhavcopyDates(members: readonly BhavcopyMemberSelection[]): string[] {
  const dates = new Set<string>();
  for (const { member } of members) {
    const match = /^(\d{4})(\d{2})(\d{2})_(?:NSEFO|NSE|BSE)\.csv$/i.exec(member);
    if (!match) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsedDate = new Date(Date.UTC(year, month - 1, day));
    if (parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day) continue;
    if (parsedDate.getUTCDay() === 0 || parsedDate.getUTCDay() === 6) {
      dates.add(`${match[1]}-${match[2]}-${match[3]}`);
    }
  }
  return [...dates].sort();
}

export function isValidBhavcopyArchiveName(value: unknown): value is string {
  return typeof value === 'string'
    && value === value.trim()
    && /^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/i.test(value)
    && !value.includes('..');
}

export function validateBhavcopyArchiveSelection(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Select at least one bhavcopy ZIP archive.');
  }
  if (value.length > MAX_BHAVCOPY_ARCHIVES_PER_IMPORT) {
    throw new Error(`Select no more than ${MAX_BHAVCOPY_ARCHIVES_PER_IMPORT} archives per import.`);
  }

  const archives = value.map((item, index) => {
    if (!isValidBhavcopyArchiveName(item)) {
      throw new Error(`Archive selection ${index + 1} must be a ZIP filename, not a path.`);
    }
    return item;
  });

  if (new Set(archives).size !== archives.length) {
    throw new Error('The archive selection contains duplicate filenames.');
  }

  return archives;
}

export function validateBhavcopyMemberSelection(
  value: unknown,
  availableMembers: readonly BhavcopyMemberSelection[]
): BhavcopyMemberSelection[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Select at least one dated bhavcopy CSV member.');
  }
  if (value.length > MAX_BHAVCOPY_MEMBERS_PER_IMPORT) {
    throw new Error(`Select no more than ${MAX_BHAVCOPY_MEMBERS_PER_IMPORT} CSV members per import.`);
  }

  const selections = value.map((item, index): BhavcopyMemberSelection => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`CSV member selection ${index + 1} must include an archive and member filename.`);
    }
    const selection = item as Record<string, unknown>;
    const { archive, member } = selection;
    if (!isValidBhavcopyArchiveName(archive)) {
      throw new Error(`CSV member selection ${index + 1} must use a ZIP basename, not a path.`);
    }
    if (typeof member !== 'string' || member !== member.trim() || !/^\d{8}_(NSEFO|NSE|BSE)\.csv$/i.test(member)) {
      throw new Error(`CSV member selection ${index + 1} must use a dated CSV basename, not a path.`);
    }
    return { archive, member };
  });

  const keys = selections.map(item => `${item.archive}\0${item.member}`);
  if (new Set(keys).size !== keys.length) {
    throw new Error('The CSV member selection contains duplicate archive/member pairs.');
  }
  const available = new Set(availableMembers.map(item => `${item.archive}\0${item.member}`));
  const unknown = selections.find(item => !available.has(`${item.archive}\0${item.member}`));
  if (unknown) {
    throw new Error(`CSV member ${unknown.member} is not available in archive ${unknown.archive}.`);
  }
  return selections;
}

export function buildBhavcopyImporterArgs(
  members: BhavcopyMemberSelection[],
  apply: boolean,
  reuseExtracted = false,
  confirmWeekendMembers = false
): string[] {
  validateBhavcopyMemberSelection(members, members);
  return [
    '--members-stdin',
    apply ? '--apply' : '--dry-run',
    ...(reuseExtracted ? ['--reuse-extracted'] : []),
    ...(apply && confirmWeekendMembers ? ['--confirm-weekend-members'] : [])
  ];
}