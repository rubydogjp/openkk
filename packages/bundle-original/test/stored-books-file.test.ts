import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createBookFileBytes,
  type BookStore,
} from "@rubydogjp/openkk-db-shared/memory";
import { readStoredZip } from "@rubydogjp/openkk-driver";

import {
  closeTestBooks,
  seededBookBytes,
  createMemoryBookStore,
} from "../../db-shared/test-support/books.js";
import {
  saveStoredBooksFile,
  STORED_BOOKS_FILE_NAME,
  ZIP_MIME_TYPE,
} from "../app/stored-books-file";

afterEach(() => {
  closeTestBooks();
  vi.restoreAllMocks();
});

const OLDER_CHANGE = Date.UTC(2026, 5, 1);
const NEWER_CHANGE = Date.UTC(2026, 6, 1);

function snapshotOf(
  id: string,
  name: string,
  year: number,
): Parameters<typeof seededBookBytes>[0] {
  return {
    fiscalPeriods: [
      {
        id,
        userId: "user-1",
        name,
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
        phase: "journalizing",
        archiveStatus: "active",
        archivedAt: null,
        openingBalancesCompleted: true,
        documentsReceivedCompleted: false,
        masterSetId: "jp-2026",
        opening: { balanceLines: [], journals: [] },
        createdAt: `${year}-01-01T00:00:00.000Z`,
        updatedAt: `${year}-01-01T00:00:00.000Z`,
      },
    ],
    entries: [],
    fixedAssets: [],
  };
}

async function bookOf(id: string, name: string, year: number) {
  return seededBookBytes(snapshotOf(id, name, year));
}

async function savedWith(store: BookStore) {
  const saved: Array<{ bytes: Uint8Array; name: string; type: string }> = [];
  const result = await saveStoredBooksFile(store, (bytes, name, type) =>
    saved.push({ bytes, name, type }),
  );
  return { result, saved };
}

describe("saving the stored books when the app cannot start", () => {
  it("puts every stored book, as it is, into one zip named after its period", async () => {
    const book2025 = await bookOf("fp-2025", "2025年分", 2025);
    const book2026 = await bookOf("fp-2026", "2026年分", 2026);
    const store = createMemoryBookStore(
      new Map([
        ["0b8e.openkk", book2025],
        ["9f2c.openkk", book2026],
      ]),
    );

    const { result, saved } = await savedWith(store);

    expect(result).toEqual({ saved: true, unreadableCount: 0 });
    expect(saved.map(({ name, type }) => [name, type])).toEqual([
      [STORED_BOOKS_FILE_NAME, ZIP_MIME_TYPE],
    ]);
    const inside = readStoredZip(saved[0]!.bytes, null);
    expect([...inside.keys()].sort()).toEqual([
      "2025年分.openkk",
      "2026年分.openkk",
    ]);
    expect(inside.get("2025年分.openkk")).toEqual(book2025);
    expect(inside.get("2026年分.openkk")).toEqual(book2026);
  });

  it("keeps the stored name of a book whose period cannot be read, and numbers two books of the same name", async () => {
    const first = await bookOf("fp-a", "2026年分", 2026);
    const second = await bookOf("fp-b", "2026年分", 2027);
    const garbage = new TextEncoder().encode("not a book");
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", first],
        ["b.openkk", second],
        ["c.openkk", garbage],
      ]),
    );

    const { saved } = await savedWith(store);

    expect([...readStoredZip(saved[0]!.bytes, null).keys()].sort()).toEqual([
      "2026年分 (2).openkk",
      "2026年分.openkk",
      "c.openkk",
    ]);
  });

  it("names the book of a period that another stored book holds with newer changes as its older copy, as the app does", async () => {
    const older = await createBookFileBytes(
      snapshotOf("fp-2026", "2026年分", 2026),
      OLDER_CHANGE,
    );
    const newer = await createBookFileBytes(
      snapshotOf("fp-2026", "2026年分", 2026),
      NEWER_CHANGE,
    );
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", older],
        ["b.openkk", newer],
      ]),
    );

    const { saved } = await savedWith(store);

    const inside = readStoredZip(saved[0]!.bytes, null);
    expect([...inside.keys()].sort()).toEqual([
      "2026年分-古いコピー.openkk",
      "2026年分.openkk",
    ]);
    expect(inside.get("2026年分.openkk")).toEqual(newer);
    expect(inside.get("2026年分-古いコピー.openkk")).toEqual(older);
  });

  it("saves the books it can read and counts the ones it cannot", async () => {
    const readable = await bookOf("fp-2026", "2026年分", 2026);
    const store = createMemoryBookStore(
      new Map([
        ["a.openkk", readable],
        ["b.openkk", readable],
      ]),
    );
    const read = store.read.bind(store);
    store.read = async (name) => {
      if (name === "b.openkk") throw new Error("NotReadableError");
      return read(name);
    };
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { result, saved } = await savedWith(store);

    expect(result).toEqual({ saved: true, unreadableCount: 1 });
    expect([...readStoredZip(saved[0]!.bytes, null).keys()]).toEqual([
      "2026年分.openkk",
    ]);
  });

  it("says there was nothing to save when no book is stored, and fails when none can be read", async () => {
    expect((await savedWith(createMemoryBookStore(new Map()))).result).toEqual({
      saved: false,
      unreadableCount: 0,
    });

    const store = createMemoryBookStore(
      new Map([["a.openkk", new Uint8Array([1])]]),
    );
    store.read = async () => {
      throw new Error("NotReadableError");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(savedWith(store)).rejects.toThrow("no stored book");
  });
});
