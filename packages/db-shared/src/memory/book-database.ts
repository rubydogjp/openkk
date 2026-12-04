import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { AppError } from "@rubydogjp/openkk-engine";

import {
  assertSqliteHeader,
  BookFileFormatError,
  DISTRUST_SCHEMA_PRAGMA,
} from "../sql/book-file-checks.js";

export class BookEnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookEnvironmentError";
  }
}

export const FISCAL_PERIOD_IDS_QUERY =
  "SELECT id FROM fiscal_periods ORDER BY created_at ASC, id ASC";
const SQLITE_RESULT_CODE_MASK = 0xff;
const SQLITE_ERROR = 1;
const SQLITE_CORRUPT = 11;
const SQLITE_SCHEMA = 17;
const SQLITE_CONSTRAINT = 19;
const SQLITE_MISMATCH = 20;
const SQLITE_FORMAT = 24;
const SQLITE_NOTADB = 26;
const SQLITE_RESULT_CODES_OF_UNREADABLE_CONTENT: ReadonlySet<number> = new Set([
  SQLITE_ERROR,
  SQLITE_CORRUPT,
  SQLITE_SCHEMA,
  SQLITE_CONSTRAINT,
  SQLITE_MISMATCH,
  SQLITE_FORMAT,
  SQLITE_NOTADB,
]);

export function isBookContentError(error: unknown): boolean {
  if (error instanceof BookFileFormatError) return true;
  if (error instanceof AppError) return true;
  if (!(error instanceof Error)) return false;
  const resultCode: unknown = "resultCode" in error ? error.resultCode : null;
  if (
    typeof resultCode === "number" &&
    SQLITE_RESULT_CODES_OF_UNREADABLE_CONTENT.has(
      resultCode & SQLITE_RESULT_CODE_MASK,
    )
  ) {
    return true;
  }
  if (error instanceof AggregateError) {
    return error.errors.length > 0 && error.errors.every(isBookContentError);
  }
  return error.cause != null && isBookContentError(error.cause);
}

let sqliteModulePromise: ReturnType<typeof sqlite3InitModule> | null = null;

export function initializeSqliteWasm() {
  if (sqliteModulePromise != null) return sqliteModulePromise;
  const initialization = sqlite3InitModule();
  sqliteModulePromise = initialization;
  void initialization.catch(() => {
    if (sqliteModulePromise === initialization) sqliteModulePromise = null;
  });
  return initialization;
}

type SqliteModule = Awaited<ReturnType<typeof sqlite3InitModule>>;
type MemoryDatabase = InstanceType<SqliteModule["oo1"]["DB"]>;

export function serializedBytes(
  sqlite3: SqliteModule,
  database: MemoryDatabase,
): Uint8Array {
  try {
    return sqlite3.capi.sqlite3_js_db_export(database.pointer!);
  } catch (error) {
    throw new BookEnvironmentError(
      `the book in memory could not be written out: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

const FILE_FORMAT_WRITE_VERSION_OFFSET = 18;
const FILE_FORMAT_READ_VERSION_OFFSET = 19;
const WAL_FILE_FORMAT = 2;
const ROLLBACK_JOURNAL_FILE_FORMAT = 1;

function withRollbackJournalFileFormat(bytes: Uint8Array): Uint8Array {
  if (
    bytes[FILE_FORMAT_WRITE_VERSION_OFFSET] !== WAL_FILE_FORMAT &&
    bytes[FILE_FORMAT_READ_VERSION_OFFSET] !== WAL_FILE_FORMAT
  ) {
    return bytes;
  }
  const copy = bytes.slice();
  copy[FILE_FORMAT_WRITE_VERSION_OFFSET] = ROLLBACK_JOURNAL_FILE_FORMAT;
  copy[FILE_FORMAT_READ_VERSION_OFFSET] = ROLLBACK_JOURNAL_FILE_FORMAT;
  return copy;
}

export function loadBytesInto(
  sqlite3: SqliteModule,
  database: MemoryDatabase,
  bytes: Uint8Array,
): void {
  const { capi, wasm } = sqlite3;
  const pointer = wasm.allocFromTypedArray(
    withRollbackJournalFileFormat(bytes),
  );
  const resultCode = capi.sqlite3_deserialize(
    database.pointer!,
    "main",
    pointer,
    bytes.byteLength,
    bytes.byteLength,
    capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  if (resultCode === capi.SQLITE_NOMEM) {
    throw new BookEnvironmentError("sqlite3_deserialize ran out of memory");
  }
  if (resultCode !== capi.SQLITE_OK) {
    throw new BookFileFormatError(
      "not_sqlite",
      `sqlite3_deserialize failed: ${resultCode}`,
    );
  }
  database.exec(DISTRUST_SCHEMA_PRAGMA);
}

const EVERY_INTEGRITY_FINDING = 1_000_000;
const INTEGRITY_CHECK_QUERY = `PRAGMA integrity_check(${EVERY_INTEGRITY_FINDING})`;
const INTEGRITY_CHECK_PASSED = "ok";
const REBUILD_INDEXES_SQL = "REINDEX";

const FINDING_ABOUT_AN_INDEX = /\bindex\b/i;

function integrityFindings(database: MemoryDatabase): string[] {
  const findings = database.selectValues(INTEGRITY_CHECK_QUERY).map(String);
  return findings.length === 1 && findings[0] === INTEGRITY_CHECK_PASSED
    ? []
    : findings;
}

function hasIndexFinding(findings: readonly string[]): boolean {
  return findings.some((finding) => FINDING_ABOUT_AN_INDEX.test(finding));
}

export async function bookFileWithSoundIndexes(
  bytes: Uint8Array,
): Promise<Uint8Array> {
  assertSqliteHeader(bytes);
  const sqlite3 = await initializeSqliteWasm();
  const database = new sqlite3.oo1.DB(":memory:");
  try {
    try {
      loadBytesInto(sqlite3, database, bytes);
      if (!hasIndexFinding(integrityFindings(database))) return bytes;
    } catch (error) {
      if (!isBookContentError(error)) throw error;
      return bytes;
    }
    try {
      database.exec(REBUILD_INDEXES_SQL);
    } catch (error) {
      if (!isBookContentError(error)) throw error;
      throw new BookFileFormatError(
        "invalid_content",
        `the indexes of the book file do not match its tables and cannot be rebuilt: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    if (hasIndexFinding(integrityFindings(database))) {
      throw new BookFileFormatError(
        "invalid_content",
        "the indexes of the book file still do not match its tables after they were rebuilt",
      );
    }
    console.error(
      "[openkk] the indexes of the book file did not match its tables, so they were rebuilt before the file is read",
    );
    return serializedBytes(sqlite3, database);
  } finally {
    database.close();
  }
}
