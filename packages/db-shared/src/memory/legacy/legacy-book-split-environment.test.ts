import { afterEach, describe, expect, it, vi } from "vitest";

import type * as MemoryBookModule from "../memory-book.js";

import {
  closeTestBooks,
  seededBookBytes,
} from "../../../test-support/books.js";

const failure = vi.hoisted(() => ({
  onOpen: 0,
  opened: 0,
  error: null as unknown,
  tamperOnOpen: 0,
  tamper: null as ((book: MemoryBookModule.MemoryBook) => void) | null,
}));

vi.mock("../memory-book.js", async (importOriginal) => {
  const original = await importOriginal<typeof MemoryBookModule>();
  return {
    ...original,
    openMemoryBook: async (bytes: Uint8Array | null) => {
      failure.opened += 1;
      if (failure.opened === failure.onOpen) {
        if (failure.error != null) throw failure.error;
        const error = new Error("Allocation failed");
        error.name = "WasmAllocError";
        throw error;
      }
      const book = await original.openMemoryBook(bytes);
      if (failure.opened === failure.tamperOnOpen) failure.tamper?.(book);
      return book;
    },
  };
});

const { splitLegacyBookFilePeriods } = await import("./legacy-book-split.js");

afterEach(() => {
  closeTestBooks();
  failure.onOpen = 0;
  failure.opened = 0;
  failure.error = null;
  failure.tamperOnOpen = 0;
  failure.tamper = null;
  vi.restoreAllMocks();
});

const USER = "user-1";

function seedPeriod(id: string, year: number) {
  return {
    id,
    userId: USER,
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    phase: "journalizing" as const,
    archiveStatus: "active" as const,
    archivedAt: null,
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    opening: { balanceLines: [], journals: [] },
    createdAt: `${year}-01-01T00:00:00.000Z`,
    updatedAt: `${year}-01-01T00:00:00.000Z`,
  };
}

describe("splitLegacyBookFilePeriods when a split-out book does not match its source", () => {
  async function oneYearBook() {
    return seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2025", 2025)],
      entries: [],
      fixedAssets: [],
    });
  }

  it("rebuilds the period from its records when the copy cut out of the book reads differently", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const bytes = await oneYearBook();
    failure.tamperOnOpen = 2;
    failure.tamper = (book) => {
      const getById = book.db.fiscalPeriods.getById.bind(book.db.fiscalPeriods);
      book.db.fiscalPeriods.getById = async (id) => {
        const stored = await getById(id);
        return stored == null
          ? null
          : { ...stored, name: `${stored.name}の写し` };
      };
    };

    const split = await splitLegacyBookFilePeriods(bytes, USER);

    expect(split.unreadable).toEqual([]);
    expect(split.periods.map((period) => period.fiscalPeriod.name)).toEqual([
      "2025年分",
    ]);
    expect(logged.join("\n")).toMatch(
      /fp-2025 could not be cut out of the book, so it is rebuilt from its records/,
    );
  });

  it("names the period unreadable, and moves on, when the book lists a period it cannot read back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bytes = await oneYearBook();
    failure.tamperOnOpen = 1;
    failure.tamper = (book) => {
      book.db.fiscalPeriods.getById = async () => null;
    };

    const split = await splitLegacyBookFilePeriods(bytes, USER);

    expect(split.periods).toEqual([]);
    expect(split.unreadable.map((period) => period.fiscalPeriodId)).toEqual([
      "fp-2025",
    ]);
  });
});

describe("splitLegacyBookFilePeriods when the environment fails", () => {
  it("stops instead of naming the period unreadable when memory runs out", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const bytes = await seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2025", 2025), seedPeriod("fp-2026", 2026)],
      entries: [],
      fixedAssets: [],
    });
    failure.onOpen = 2;

    await expect(splitLegacyBookFilePeriods(bytes, USER)).rejects.toThrow(
      "Allocation failed",
    );
    expect(logged.join("\n")).toMatch(/fp-2025 could not be split out/);
  });

  function sqliteError(resultCode: number, message: string): Error {
    return Object.assign(new Error(message), { resultCode });
  }

  async function splitWhenTheFirstOpenFailsWith(error: unknown) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bytes = await seededBookBytes({
      fiscalPeriods: [seedPeriod("fp-2025", 2025)],
      entries: [],
      fixedAssets: [],
    });
    failure.opened = 0;
    failure.onOpen = 1;
    failure.error = error;
    return splitLegacyBookFilePeriods(bytes, USER);
  }

  it("stops, so that the next start tries again, when the book cannot be opened for a reason that is not its content", async () => {
    const outOfMemory = sqliteError(7, "out of memory");
    const allocation = new RangeError("Array buffer allocation failed");
    for (const error of [
      new TypeError("Failed to fetch"),
      outOfMemory,
      sqliteError(10, "disk I/O error"),
      sqliteError(13, "database or disk is full"),
      allocation,
      new Error("migration to version 4 failed", { cause: outOfMemory }),
      new Error("sqlite3 could not be loaded"),
    ]) {
      await expect(splitWhenTheFirstOpenFailsWith(error)).rejects.toBe(error);
    }
  });

  it("names the whole book unreadable when its content is what cannot be opened", async () => {
    for (const error of [
      sqliteError(11, "database disk image is malformed"),
      sqliteError(26, "file is not a database"),
      new Error("migration to version 3 failed", {
        cause: sqliteError(1, "no such column: phase"),
      }),
    ]) {
      const split = await splitWhenTheFirstOpenFailsWith(error);
      expect(split.periods).toEqual([]);
      expect(split.unreadable).toEqual([
        {
          fiscalPeriodId: null,
          name: null,
          startDate: null,
          endDate: null,
          error,
        },
      ]);
    }
  });
});
