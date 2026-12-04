import type { PlatformKeyValueStorage } from "../../../ports/index.js";

type LegacyBookMovedRecords = {
  read(fiscalPeriodId: string): number | null;
  write(fiscalPeriodId: string, movedAt: number): void;
  forget(fiscalPeriodId: string): void;
};

const MOVED_AT_KEY_PREFIX = "openkk.book-moved-at:";

export function createLegacyBookMovedRecords(
  storage: PlatformKeyValueStorage,
): LegacyBookMovedRecords {
  const keyOf = (fiscalPeriodId: string) =>
    `${MOVED_AT_KEY_PREFIX}${fiscalPeriodId}`;
  return {
    read(fiscalPeriodId) {
      const movedAt = Number(storage.getItem(keyOf(fiscalPeriodId)) ?? "");
      return Number.isSafeInteger(movedAt) && movedAt > 0 ? movedAt : null;
    },
    write(fiscalPeriodId, movedAt) {
      storage.setItem(keyOf(fiscalPeriodId), String(movedAt));
    },
    forget(fiscalPeriodId) {
      storage.removeItem(keyOf(fiscalPeriodId));
    },
  };
}

export function recordWhenLegacyPeriodsWereMoved(input: {
  movedRecords: LegacyBookMovedRecords;
  fiscalPeriodIds: readonly string[];
  lastChangedAt(fiscalPeriodId: string): number | null;
  hasSaveRecord(fiscalPeriodId: string): boolean;
  now: number;
}): void {
  for (const fiscalPeriodId of input.fiscalPeriodIds) {
    if (
      input.lastChangedAt(fiscalPeriodId) == null ||
      input.hasSaveRecord(fiscalPeriodId) ||
      input.movedRecords.read(fiscalPeriodId) != null
    ) {
      continue;
    }
    input.movedRecords.write(fiscalPeriodId, input.now);
  }
}
