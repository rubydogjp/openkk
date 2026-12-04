import { describe, expect, it, vi } from "vitest";

import type * as SqliteWasmModule from "@sqlite.org/sqlite-wasm";

const serialization = vi.hoisted(() => ({ fails: false }));

vi.mock("@sqlite.org/sqlite-wasm", async (importOriginal) => {
  const original = await importOriginal<typeof SqliteWasmModule>();
  return {
    ...original,
    default: async (...args: Parameters<typeof original.default>) => {
      const sqlite3 = await original.default(...args);
      const writeOut = sqlite3.capi.sqlite3_js_db_export;
      sqlite3.capi.sqlite3_js_db_export = (...exportArgs) => {
        if (serialization.fails) {
          throw Object.assign(
            new Error("Database serialization failed with code SQLITE_NOMEM"),
            { name: "SQLite3Error", resultCode: 1 },
          );
        }
        return writeOut(...exportArgs);
      };
      return sqlite3;
    },
  };
});

const { openMemoryBook, createBookFileBytes } = await import("./index.js");
const { BookEnvironmentError, isBookContentError } =
  await import("./book-database.js");

describe("writing a book out of memory", () => {
  it("tells a failure to write the book out as a failure of the environment, not of the book", async () => {
    const book = await openMemoryBook(null);
    serialization.fails = true;
    try {
      let thrown: unknown = null;
      try {
        book.exportBytes();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(BookEnvironmentError);
      expect(isBookContentError(thrown)).toBe(false);
      await expect(
        createBookFileBytes(
          { fiscalPeriods: [], entries: [], fixedAssets: [] },
          null,
        ),
      ).rejects.toBeInstanceOf(BookEnvironmentError);
    } finally {
      serialization.fails = false;
      book.close();
    }
  });
});
