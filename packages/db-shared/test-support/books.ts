import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { DbSnapshot } from "@rubydogjp/openkk-engine";

import { openBookFile } from "../../file-adapter/src/index.js";
import {
  initializeSqliteWasm,
  serializedBytes,
} from "../src/memory/book-database.js";
import { LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES } from "../src/memory/legacy/legacy-period-rows.js";
import { runMigrationsUpTo } from "../src/sql/migrate.js";
import { createSqlDbPort } from "../src/sql/sql-db-port.js";
import {
  createBookFileBytes,
  openPeriodBooks,
  type PeriodBooks,
  type BookStore,
} from "../src/memory/index.js";

export type TestBooks = {
  adapter: PeriodBooks;
  store: BookStore;
  removedFiscalPeriodIds: string[];
  saveErrors: unknown[];
};

const tempDirs: string[] = [];
const openAdapters: PeriodBooks[] = [];
let nextBookNumber = 1;

export function closeTestBooks(): void {
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function tempBookPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-books-"));
  tempDirs.push(dir);
  return path.join(dir, "book.openkk");
}

export async function seededBookBytes(seed: DbSnapshot): Promise<Uint8Array> {
  const filePath = tempBookPath();
  (await openBookFile(filePath, seed)).close();
  return new Uint8Array(fs.readFileSync(filePath));
}

export function changedBookBytes(
  bytes: Uint8Array,
  statements: readonly string[],
): Uint8Array {
  const filePath = tempBookPath();
  fs.writeFileSync(filePath, bytes);
  const database = new DatabaseSync(filePath, {
    enableForeignKeyConstraints: false,
  });
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    for (const statement of statements) database.exec(statement);
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

export async function openTestBooks(store: BookStore): Promise<TestBooks> {
  const removedFiscalPeriodIds: string[] = [];
  const saveErrors: unknown[] = [];
  const adapter = await openPeriodBooks({
    store,
    newBookName: () => `book-${nextBookNumber++}.openkk`,
    onFiscalPeriodRemoved: (id) => removedFiscalPeriodIds.push(id),
    onSaveError: (error) => saveErrors.push(error),
  });
  openAdapters.push(adapter);
  return { adapter, store, removedFiscalPeriodIds, saveErrors };
}

export async function seededStore(seed: DbSnapshot): Promise<BookStore> {
  const books = new Map<string, Uint8Array>();
  for (const fiscalPeriod of seed.fiscalPeriods) {
    books.set(
      `seed-${books.size + 1}.openkk`,
      await createBookFileBytes(
        {
          fiscalPeriods: [fiscalPeriod],
          entries: seed.entries.filter(
            (entry) => entry.fiscalPeriodId === fiscalPeriod.id,
          ),
          fixedAssets: seed.fixedAssets.filter(
            (asset) => asset.fiscalPeriodId === fiscalPeriod.id,
          ),
        },
        null,
      ),
    );
  }
  return createMemoryBookStore(books);
}

export function emptyStore(): BookStore {
  return createMemoryBookStore(new Map());
}

export function createMemoryBookStore(
  initialBooks: ReadonlyMap<string, Uint8Array>,
): BookStore {
  const books = new Map(
    [...initialBooks].map(([name, bytes]) => [name, bytes.slice()]),
  );
  return {
    async list() {
      return [...books.keys()];
    },
    async read(name) {
      return books.get(name)?.slice() ?? null;
    },
    async write(name, bytes) {
      books.set(name, bytes.slice());
    },
    async remove(name) {
      books.delete(name);
    },
  };
}

export async function bookBytesAsTheLastReleaseWroteThem(
  seed: DbSnapshot,
  statements: readonly string[],
): Promise<Uint8Array> {
  const sqlite3 = await initializeSqliteWasm();
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    runMigrationsUpTo(database, LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES);
    const sync = database as unknown as { exec(arg: unknown): unknown };
    await createSqlDbPort({ exec: async (arg) => sync.exec(arg) }, seed);
    database.exec("DELETE FROM openkk_meta WHERE key = 'last_changed_at'");
    for (const statement of statements) database.exec(statement);
    return serializedBytes(sqlite3, database);
  } finally {
    database.close();
  }
}
