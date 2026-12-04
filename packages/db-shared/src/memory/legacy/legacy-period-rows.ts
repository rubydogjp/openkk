import { runMigrationsUpTo } from "../../sql/migrate.js";

import {
  bookFileWithSoundIndexes,
  FISCAL_PERIOD_IDS_QUERY,
  initializeSqliteWasm,
  isBookContentError,
  loadBytesInto,
} from "../book-database.js";
import {
  assertOpenkkBook,
  assertSqliteHeader,
} from "../../sql/book-file-checks.js";

export const LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES = 5;
const LEGACY_PERIOD_ROW_QUERIES: readonly string[] = [
  "SELECT * FROM fiscal_periods WHERE id = ?",
  "SELECT * FROM opening_balance_lines WHERE fiscal_period_id = ? ORDER BY id",
  "SELECT * FROM opening_journals WHERE fiscal_period_id = ? ORDER BY id",
  "SELECT * FROM opening_journal_lines WHERE fiscal_period_id = ? ORDER BY opening_journal_id, id",
  "SELECT * FROM entries WHERE fiscal_period_id = ? ORDER BY id",
  "SELECT entry_lines.* FROM entries CROSS JOIN entry_lines ON entry_lines.entry_id = entries.id WHERE entries.fiscal_period_id = ? ORDER BY entry_lines.entry_id, entry_lines.position",
  "SELECT * FROM fixed_assets WHERE fiscal_period_id = ? ORDER BY id",
];

const FIRST_SCHEMA_VERSION = 1;
const SCHEMA_VERSION_IN_THE_TABLE_QUERY =
  "SELECT value FROM openkk_meta NOT INDEXED WHERE key = 'schema_version'";
const FISCAL_PERIOD_COUNT_IN_THE_TABLE_QUERY =
  "SELECT count(*) FROM fiscal_periods NOT INDEXED";

export type LegacyDatabaseFileInspection = {
  fiscalPeriodCount: number | null;
};

function isSchemaVersionOfALegacyRelease(stored: unknown): boolean {
  const schemaVersion = Number(stored);
  return (
    Number.isInteger(schemaVersion) &&
    schemaVersion >= FIRST_SCHEMA_VERSION &&
    schemaVersion <= LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES
  );
}

function fiscalPeriodCountIfReadable(database: {
  selectValue(sql: string): unknown;
}): number | null {
  try {
    return Number(database.selectValue(FISCAL_PERIOD_COUNT_IN_THE_TABLE_QUERY));
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    return null;
  }
}

export async function inspectLegacyDatabaseFile(
  bytes: Uint8Array,
): Promise<LegacyDatabaseFileInspection | null> {
  try {
    assertSqliteHeader(bytes);
    const sqlite3 = await initializeSqliteWasm();
    const database = new sqlite3.oo1.DB(":memory:");
    try {
      loadBytesInto(sqlite3, database, bytes);
      return isSchemaVersionOfALegacyRelease(
        database.selectValue(SCHEMA_VERSION_IN_THE_TABLE_QUERY),
      )
        ? { fiscalPeriodCount: fiscalPeriodCountIfReadable(database) }
        : null;
    } finally {
      database.close();
    }
  } catch (error) {
    if (!isBookContentError(error)) throw error;
    return null;
  }
}

export async function readLegacyPeriodRows(
  bytes: Uint8Array,
): Promise<ReadonlyMap<string, string>> {
  assertSqliteHeader(bytes);
  const sound = await bookFileWithSoundIndexes(bytes);
  const sqlite3 = await initializeSqliteWasm();
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    loadBytesInto(sqlite3, database, sound);
    assertOpenkkBook(database);
    runMigrationsUpTo(database, LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES);
    const rows = new Map<string, string>();
    for (const id of database.selectValues(FISCAL_PERIOD_IDS_QUERY)) {
      const fiscalPeriodId = String(id);
      try {
        rows.set(
          fiscalPeriodId,
          JSON.stringify(
            LEGACY_PERIOD_ROW_QUERIES.map((sql) =>
              database.selectArrays(sql, [fiscalPeriodId]),
            ),
          ),
        );
      } catch (error) {
        if (!isBookContentError(error)) throw error;
      }
    }
    return rows;
  } finally {
    database.close();
  }
}
