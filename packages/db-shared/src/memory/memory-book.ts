import type {
  DbSnapshot,
  EntryDbRecord,
  FiscalPeriodDbRecord,
  FixedAssetDbRecord,
  OpenkkDbPort,
} from "@rubydogjp/openkk-engine";
import { createSqlDbPort } from "../sql/sql-db-port.js";
import {
  LAST_CHANGED_AT_QUERY,
  parseLastChangedAt,
  RESTORE_LAST_CHANGED_AT_SQL,
} from "../sql/change-stamp.js";
import { runMigrations } from "../sql/migrate.js";
import { type SqlDb } from "../sql/sql-db.js";

import {
  FISCAL_PERIOD_IDS_QUERY,
  initializeSqliteWasm,
  loadBytesInto,
  serializedBytes,
} from "./book-database.js";
import {
  assertOpenkkBook,
  assertSqliteHeader,
  BookFileFormatError,
  META_TABLE_QUERY,
  SECURE_DELETE_PRAGMA,
} from "../sql/book-file-checks.js";
import { holdsLegacyFixedAssetsWithoutTerms } from "./legacy/legacy-fixed-asset-terms.js";
import {
  readLegacyPeriodSettingAside,
  type LegacyPeriodRecordsSettingAside,
} from "./legacy/legacy-set-aside.js";

export const MAX_BOOK_FILE_BYTES = 64 * 1024 * 1024;

export type StoredFiscalPeriodLabel = {
  name: string | null;
  startDate: string | null;
  endDate: string | null;
};

export type StoredFiscalPeriod = {
  id: string | null;
  label: StoredFiscalPeriodLabel;
};

export type StoredBookSummary = {
  fiscalPeriods: StoredFiscalPeriod[];
  lastChangedAt: number | null;
};

export type BookPeriodRecords = {
  fiscalPeriod: FiscalPeriodDbRecord;
  entries: EntryDbRecord[];
  fixedAssets: FixedAssetDbRecord[];
};

export type MemoryBook = {
  db: OpenkkDbPort;
  changedOnOpen: boolean;
  lastChangedAtOnOpen: number | null;
  lastChangedAt(): number;
  restoreLastChangedAt(stamp: number): void;
  listFiscalPeriodIds(): string[];
  holdsLegacyFixedAssetsWithoutTerms(fiscalPeriodId: string): boolean;
  readLegacyPeriodSettingAside(
    fiscalPeriodId: string,
  ): Promise<LegacyPeriodRecordsSettingAside | null>;
  readStoredFiscalPeriodLabel(fiscalPeriodId: string): StoredFiscalPeriodLabel;
  compact(): void;
  exportBytes(): Uint8Array;
  onChange(listener: () => void): () => void;
  close(): void;
};

const FISCAL_PERIOD_DATA_QUERY = "SELECT data FROM fiscal_periods WHERE id = ?";
const ALL_FISCAL_PERIODS_QUERY =
  "SELECT id, data FROM fiscal_periods ORDER BY created_at ASC, id ASC";
const UNKNOWN_FISCAL_PERIOD_LABEL: StoredFiscalPeriodLabel = {
  name: null,
  startDate: null,
  endDate: null,
};

function parseStoredFiscalPeriodLabel(data: unknown): StoredFiscalPeriodLabel {
  if (typeof data !== "string") return UNKNOWN_FISCAL_PERIOD_LABEL;
  let stored: unknown;
  try {
    stored = JSON.parse(data);
  } catch {
    return UNKNOWN_FISCAL_PERIOD_LABEL;
  }
  if (typeof stored !== "object" || stored === null) {
    return UNKNOWN_FISCAL_PERIOD_LABEL;
  }
  const text = (key: string) => {
    const value = (stored as Record<string, unknown>)[key];
    return typeof value === "string" && value !== "" ? value : null;
  };
  return {
    name: text("name"),
    startDate: text("startDate"),
    endDate: text("endDate"),
  };
}

export function assertBookFileSize(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_BOOK_FILE_BYTES) {
    throw new BookFileFormatError(
      "too_large",
      `book file is larger than ${MAX_BOOK_FILE_BYTES} bytes`,
    );
  }
}

export async function readBookRecords(
  book: Pick<MemoryBook, "db" | "listFiscalPeriodIds">,
): Promise<BookPeriodRecords[]> {
  const periods: BookPeriodRecords[] = [];
  for (const fiscalPeriodId of book.listFiscalPeriodIds()) {
    const fiscalPeriod = await book.db.fiscalPeriods.getById(fiscalPeriodId);
    if (fiscalPeriod == null || fiscalPeriod.id !== fiscalPeriodId) {
      throw new BookFileFormatError(
        "invalid_content",
        `fiscal period row ${fiscalPeriodId} holds another period's data`,
      );
    }
    periods.push({
      fiscalPeriod,
      entries: await book.db.entries.getAll(fiscalPeriodId),
      fixedAssets: await book.db.fixedAssets.getAll(fiscalPeriodId),
    });
  }
  return periods;
}

export async function openMemoryBook(
  bytes: Uint8Array | null,
): Promise<MemoryBook> {
  if (bytes != null) assertSqliteHeader(bytes);
  const sqlite3 = await initializeSqliteWasm();
  const { capi } = sqlite3;
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    if (bytes != null) {
      loadBytesInto(sqlite3, database, bytes);
      assertOpenkkBook(database);
    }
    database.exec(SECURE_DELETE_PRAGMA);
    const changesBefore = capi.sqlite3_total_changes(database.pointer!);
    const lastChangedAtOnOpen =
      bytes != null && database.selectValue(META_TABLE_QUERY) != null
        ? readStoredLastChangedAt(database)
        : null;
    runMigrations(database);
    const changedOnOpen =
      bytes == null ||
      capi.sqlite3_total_changes(database.pointer!) !== changesBefore;

    const sync = database as unknown as { exec(arg: unknown): unknown };
    const sqlDb: SqlDb = { exec: async (arg) => sync.exec(arg) };
    const listeners = new Set<() => void>();
    const port = await createSqlDbPort(sqlDb, null);
    const lastSeenChanges = createChangeCounter(() =>
      database.selectValue(LAST_CHANGED_AT_QUERY),
    );
    const db = notifyAfterChanges(port, lastSeenChanges, () => {
      for (const listener of listeners) listener();
    });
    return {
      db,
      changedOnOpen,
      lastChangedAtOnOpen,
      lastChangedAt() {
        const stamp = parseLastChangedAt(
          database.selectValue(LAST_CHANGED_AT_QUERY),
        );
        if (stamp == null) {
          throw new BookFileFormatError(
            "invalid_content",
            "the book has no change stamp",
          );
        }
        return stamp;
      },
      restoreLastChangedAt(stamp) {
        database.exec({
          sql: RESTORE_LAST_CHANGED_AT_SQL,
          bind: [String(stamp)],
        });
        lastSeenChanges.reset();
      },
      listFiscalPeriodIds: () =>
        database.selectValues(FISCAL_PERIOD_IDS_QUERY).map(String),
      holdsLegacyFixedAssetsWithoutTerms: (fiscalPeriodId) =>
        holdsLegacyFixedAssetsWithoutTerms(database, fiscalPeriodId),
      readLegacyPeriodSettingAside: (fiscalPeriodId) =>
        readLegacyPeriodSettingAside(sqlDb, fiscalPeriodId),
      readStoredFiscalPeriodLabel: (fiscalPeriodId) =>
        parseStoredFiscalPeriodLabel(
          database.selectValue(FISCAL_PERIOD_DATA_QUERY, [fiscalPeriodId]),
        ),
      compact() {
        database.exec("VACUUM");
        lastSeenChanges.reset();
      },
      exportBytes: () => serializedBytes(sqlite3, database),
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close: () => database.close(),
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

export async function readStoredBookSummary(
  bytes: Uint8Array,
): Promise<StoredBookSummary> {
  try {
    assertSqliteHeader(bytes);
    const sqlite3 = await initializeSqliteWasm();
    const database = new sqlite3.oo1.DB(":memory:");
    try {
      loadBytesInto(sqlite3, database, bytes);
      const fiscalPeriods = (
        database.exec({
          sql: ALL_FISCAL_PERIODS_QUERY,
          returnValue: "resultRows",
          rowMode: "array",
        }) as unknown[][]
      ).map(([id, data]) => ({
        id: typeof id === "string" && id !== "" ? id : null,
        label: parseStoredFiscalPeriodLabel(data),
      }));
      return {
        fiscalPeriods,
        lastChangedAt: storedLastChangedAtOrNull(database),
      };
    } finally {
      database.close();
    }
  } catch {
    return { fiscalPeriods: [], lastChangedAt: null };
  }
}

function storedLastChangedAtOrNull(database: {
  selectValue(sql: string): unknown;
}): number | null {
  try {
    return readStoredLastChangedAt(database);
  } catch {
    return null;
  }
}

export async function readStoredFiscalPeriods(
  bytes: Uint8Array,
): Promise<StoredFiscalPeriod[]> {
  return (await readStoredBookSummary(bytes)).fiscalPeriods;
}

export async function createBookFileBytes(
  snapshot: DbSnapshot,
  lastChangedAt: number | null,
): Promise<Uint8Array> {
  const sqlite3 = await initializeSqliteWasm();
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    runMigrations(database);
    const sync = database as unknown as { exec(arg: unknown): unknown };
    await createSqlDbPort({ exec: async (arg) => sync.exec(arg) }, snapshot);
    if (lastChangedAt != null) {
      database.exec({
        sql: RESTORE_LAST_CHANGED_AT_SQL,
        bind: [String(lastChangedAt)],
      });
    }
    return serializedBytes(sqlite3, database);
  } finally {
    database.close();
  }
}

export async function rebuildBookFileBytes(
  records: BookPeriodRecords,
  lastChangedAt: number | null,
): Promise<Uint8Array> {
  const bytes = await createBookFileBytes(
    {
      fiscalPeriods: [records.fiscalPeriod],
      entries: records.entries,
      fixedAssets: records.fixedAssets,
    },
    lastChangedAt,
  );
  const rebuilt = await openMemoryBook(bytes);
  try {
    const sameStamp =
      lastChangedAt == null || rebuilt.lastChangedAt() === lastChangedAt;
    const sameRecords =
      JSON.stringify(await readBookRecords(rebuilt)) ===
      JSON.stringify([records]);
    if (rebuilt.changedOnOpen || !sameStamp || !sameRecords) {
      throw new BookFileFormatError(
        "invalid_content",
        `the rebuilt book does not match its source: ${records.fiscalPeriod.id}`,
      );
    }
    return bytes;
  } finally {
    rebuilt.close();
  }
}

function readStoredLastChangedAt(database: {
  selectValue(sql: string): unknown;
}): number | null {
  return parseLastChangedAt(database.selectValue(LAST_CHANGED_AT_QUERY));
}

type ChangeCounter = {
  hasNewChanges(): boolean;
  reset(): void;
};

function createChangeCounter(changeStamp: () => unknown): ChangeCounter {
  let lastSeen = changeStamp();
  return {
    hasNewChanges() {
      const current = changeStamp();
      if (current === lastSeen) return false;
      lastSeen = current;
      return true;
    },
    reset() {
      lastSeen = changeStamp();
    },
  };
}

function notifyAfterChanges(
  port: OpenkkDbPort,
  changes: ChangeCounter,
  notify: () => void,
): OpenkkDbPort {
  const settle = () => {
    if (changes.hasNewChanges()) notify();
  };
  const wrapNamespace = <T extends object>(namespace: T): T =>
    Object.fromEntries(
      Object.entries(namespace).map(([name, member]) => [
        name,
        typeof member === "function"
          ? async (...args: unknown[]) => {
              try {
                return await (
                  member as (...callArgs: unknown[]) => Promise<unknown>
                ).apply(namespace, args);
              } finally {
                settle();
              }
            }
          : member,
      ]),
    ) as T;
  return {
    fiscalPeriods: wrapNamespace(port.fiscalPeriods),
    entries: wrapNamespace(port.entries),
    fixedAssets: wrapNamespace(port.fixedAssets),
    preClosings: wrapNamespace(port.preClosings),
    closings: wrapNamespace(port.closings),
  };
}
