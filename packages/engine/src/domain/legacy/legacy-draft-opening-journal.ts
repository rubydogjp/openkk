export function withoutLegacyDraftOpeningJournals<Journal>(
  journals: ReadonlyArray<Journal>,
): Journal[] {
  return journals.filter((journal) => !isLegacyDraftOpeningJournal(journal));
}

export function openingWithoutLegacyDraftJournals(value: unknown): unknown {
  if (value == null || typeof value !== "object") return value;
  const opening = value as Record<string, unknown>;
  if (!Array.isArray(opening.journals)) return value;
  return {
    ...opening,
    journals: withoutLegacyDraftOpeningJournals(opening.journals),
  };
}

function isLegacyDraftOpeningJournal(journal: unknown): boolean {
  if (journal == null || typeof journal !== "object") return false;
  const lines = (journal as Record<string, unknown>).lines;
  return (
    Array.isArray(lines) &&
    lines.every(
      (line) =>
        line != null &&
        typeof line === "object" &&
        (line as Record<string, unknown>).amount === 0,
    )
  );
}
