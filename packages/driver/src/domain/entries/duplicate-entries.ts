import type { EntryRecord } from "./entry-record.js";
import { isMaterializedVirtualEntry } from "./virtual-entries.js";

const NOT_A_DIGIT = /\D/g;

function contentKey(entry: EntryRecord): string {
  return JSON.stringify([
    entry.date,
    entry.description.trim(),
    entry.lines
      .map((line) => [
        line.side,
        line.accountName.trim(),
        line.amount.replace(NOT_A_DIGIT, ""),
      ])
      .sort(),
  ]);
}

export function isTakenInByItsNumber(
  entry: EntryRecord,
  storedNumbers: ReadonlySet<string>,
): boolean {
  return entry.localId != null && storedNumbers.has(entry.localId);
}

export function storedEntryNumbers(
  current: ReadonlyArray<EntryRecord>,
): Set<string> {
  return new Set(current.map((entry) => entry.localId ?? entry.id));
}

export function entriesToTakeIn(
  incoming: ReadonlyArray<EntryRecord>,
  current: ReadonlyArray<EntryRecord>,
): EntryRecord[] {
  const storedNumbers = storedEntryNumbers(current);
  return incoming.filter(
    (entry) =>
      !isMaterializedVirtualEntry(entry) &&
      !isTakenInByItsNumber(entry, storedNumbers),
  );
}

export function countEntriesLikeStoredOnes(
  incoming: ReadonlyArray<EntryRecord>,
  current: ReadonlyArray<EntryRecord>,
): number {
  const unmatched = new Map<string, number>();
  for (const entry of current) {
    if (isMaterializedVirtualEntry(entry)) continue;
    const key = contentKey(entry);
    unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
  }
  let count = 0;
  for (const entry of entriesToTakeIn(incoming, current)) {
    const key = contentKey(entry);
    const left = unmatched.get(key) ?? 0;
    if (left === 0) continue;
    unmatched.set(key, left - 1);
    count += 1;
  }
  return count;
}
