import type { EntryRecord } from "./entry-record.js";

type Named = { id: string };

export type UnknownCategoryValues = {
  tax: string[];
  business: string[];
};

function unknownValues(
  incoming: ReadonlyArray<EntryRecord>,
  current: ReadonlyArray<EntryRecord>,
  known: ReadonlyArray<Named>,
  valueOf: (line: EntryRecord["lines"][number]) => string | null,
): string[] {
  const knownIds = new Set(known.map((category) => category.id));
  const usedAlready = new Set(
    current.flatMap((entry) => entry.lines.map(valueOf)),
  );
  const found = new Set<string>();
  for (const entry of incoming) {
    for (const line of entry.lines) {
      const value = valueOf(line);
      if (value == null || value === "") continue;
      if (knownIds.has(value) || usedAlready.has(value)) continue;
      found.add(value);
    }
  }
  return [...found];
}

export function unknownCategoryValues(
  incoming: ReadonlyArray<EntryRecord>,
  current: ReadonlyArray<EntryRecord>,
  master: {
    taxCategories: ReadonlyArray<Named>;
    businessCategories: ReadonlyArray<Named>;
  },
): UnknownCategoryValues {
  return {
    tax: unknownValues(
      incoming,
      current,
      master.taxCategories,
      (line) => line.taxCategoryId,
    ),
    business: unknownValues(
      incoming,
      current,
      master.businessCategories,
      (line) => line.businessCategoryId,
    ),
  };
}
