import {
  LARGEST_LAST_CHANGED_AT_IN_A_BOOK_FILE,
  LAST_CHANGED_AT_QUERY,
  parseLastChangedAt,
} from "./change-stamp.js";
import { SCHEMA_VERSION } from "./schema.js";

export type BookFileProblem =
  | "too_large"
  | "not_sqlite"
  | "not_openkk"
  | "newer_schema"
  | "invalid_content";

export class BookFileFormatError extends Error {
  readonly problem: BookFileProblem;

  constructor(problem: BookFileProblem, message: string) {
    super(message);
    this.name = "BookFileFormatError";
    this.problem = problem;
  }
}

const SQLITE_HEADER = "SQLite format 3\u0000";
const SCHEMA_VERSION_QUERY =
  "SELECT value FROM openkk_meta WHERE key='schema_version'";
export const META_TABLE_QUERY =
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name='openkk_meta'";
const ANY_TABLE_QUERY = "SELECT 1 FROM sqlite_master WHERE type='table'";
const TRIGGER_OR_VIEW_QUERY =
  "SELECT 1 FROM sqlite_master WHERE type IN ('trigger', 'view') LIMIT 1";
export const DISTRUST_SCHEMA_PRAGMA = "PRAGMA trusted_schema = OFF";
export const SECURE_DELETE_PRAGMA = "PRAGMA secure_delete = ON";

export function assertSqliteHeader(bytes: Uint8Array): void {
  const header = new TextDecoder("latin1").decode(
    bytes.subarray(0, SQLITE_HEADER.length),
  );
  if (header !== SQLITE_HEADER) {
    throw new BookFileFormatError(
      "not_sqlite",
      "document is not a SQLite database",
    );
  }
}

const STORED_SCHEMA_VERSION_PATTERN = /^(0|[1-9]\d*)$/;

export function assertOpenkkBook(database: {
  selectValue(sql: string): unknown;
}): void {
  if (database.selectValue(TRIGGER_OR_VIEW_QUERY) != null) {
    throw new BookFileFormatError(
      "invalid_content",
      "the book file holds a trigger or a view, which openkk never makes",
    );
  }
  if (database.selectValue(META_TABLE_QUERY) == null) {
    if (database.selectValue(ANY_TABLE_QUERY) == null) return;
    throw new BookFileFormatError(
      "not_openkk",
      "SQLite database has no openkk_meta table",
    );
  }
  const storedVersion = database.selectValue(SCHEMA_VERSION_QUERY);
  if (storedVersion == null) return;
  if (!STORED_SCHEMA_VERSION_PATTERN.test(String(storedVersion))) {
    throw new BookFileFormatError(
      "invalid_content",
      `stored schema_version is not a version number: ${JSON.stringify(String(storedVersion))}`,
    );
  }
  const version = Number(storedVersion);
  if (!Number.isSafeInteger(version)) {
    throw new BookFileFormatError(
      "invalid_content",
      `stored schema_version is outside the safe integer range: ${String(storedVersion)}`,
    );
  }
  if (version > SCHEMA_VERSION) {
    throw new BookFileFormatError(
      "newer_schema",
      `document schema ${version} is newer than ${SCHEMA_VERSION}`,
    );
  }
  const storedStamp = database.selectValue(LAST_CHANGED_AT_QUERY);
  if (storedStamp == null) return;
  const stamp = parseLastChangedAt(storedStamp);
  if (stamp == null || stamp > LARGEST_LAST_CHANGED_AT_IN_A_BOOK_FILE) {
    throw new BookFileFormatError(
      "invalid_content",
      `book change stamp cannot be used: ${JSON.stringify(String(storedStamp))}`,
    );
  }
}
