import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  AppError,
  engineConflictError,
  engineNotFoundError,
  engineValidationError,
  type DbSnapshot,
  type OpenkkDbPort,
} from "@rubydogjp/openkk-engine";
import {
  assertOpenkkBook,
  BookFileFormatError,
  createSqlDbPort,
  DISTRUST_SCHEMA_PRAGMA,
  holdsAnOpenkkBook,
  LAST_CHANGED_AT_QUERY,
  needsMigration,
  RESTORE_LAST_CHANGED_AT_SQL,
  runMigrations,
  SCHEMA_VERSION,
  SECURE_DELETE_PRAGMA,
  type SqlDb,
} from "@rubydogjp/openkk-db-shared";

export type BookFile = {
  db: OpenkkDbPort;
  copyFiscalPeriodInto(
    fiscalPeriodId: string,
    targetPath: string,
  ): Promise<void>;
  readAtOneMoment<Result>(read: () => Promise<Result>): Promise<Result>;
  close(): void;
};

async function readingAtOneMoment<Result>(
  database: DatabaseSync,
  read: () => Promise<Result>,
): Promise<Result> {
  database.exec("BEGIN");
  try {
    return await read();
  } finally {
    if (database.isTransaction) database.exec("COMMIT");
  }
}

const MIGRATED_COPY_FOLDER_PREFIX = "openkk-read-";
const MIGRATED_COPY_NAME = "book.openkk";
const SQLITE_JOURNAL_SUFFIX = "-journal";

const BUSY_TIMEOUT_MS = 3000;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_READONLY = 8;
const SQLITE_READONLY_ROLLBACK = 776;
const SQLITE_READONLY_DIRECTORY = 1544;
const SQLITE_IOERR_DELETE = 2570;
const QUERY_THAT_TAKES_BACK_A_STOPPED_WRITE =
  "SELECT count(*) FROM sqlite_master";
const SQLITE_FULL = 13;
const SQLITE_CANTOPEN = 14;
const SQLITE_NOTADB = 26;
const SQLITE_CORRUPT = 11;
const NOT_A_BOOK_MESSAGE = "このファイルはオープン会計の帳簿ではありません";
const NEWER_BOOK_MESSAGE =
  "この帳簿は新しい版のオープン会計で作られています。openkk を更新してください。";

type SqlValue = null | number | bigint | string | Uint8Array;

type ExecOptions = {
  sql: string;
  bind?: unknown[];
  returnValue?: string;
  rowMode?: string;
};

export async function openBookFile(
  path: string,
  seed: DbSnapshot | null,
): Promise<BookFile> {
  takeBackAWriteThatStoppedHalfway(path);
  const database = openDatabase(path);
  try {
    const connection = createNodeSqliteConnection(database, path);
    assertOpenkkBookFile(connection, path);
    migrateTellingWhyItStopped(connection);
    const sqlDb: SqlDb = { exec: async (arg) => connection.exec(arg) };
    const db = await createSqlDbPort(sqlDb, seed);
    return {
      db,
      copyFiscalPeriodInto: (fiscalPeriodId, targetPath) =>
        copyFiscalPeriodInto(database, db, fiscalPeriodId, targetPath),
      readAtOneMoment: (read) => readingAtOneMoment(database, read),
      close: () => database.close(),
    };
  } catch (error) {
    database.close();
    throw error;
  }
}

function migrateTellingWhyItStopped(
  connection: Parameters<typeof runMigrations>[0],
): void {
  try {
    runMigrations(connection);
  } catch (error) {
    throw error instanceof Error && error.cause instanceof AppError
      ? error.cause
      : error;
  }
}

async function copyFiscalPeriodInto(
  source: DatabaseSync,
  db: OpenkkDbPort,
  fiscalPeriodId: string,
  targetPath: string,
): Promise<void> {
  const fiscalPeriod = await db.fiscalPeriods.getById(fiscalPeriodId);
  if (fiscalPeriod == null) {
    throw engineNotFoundError(`fiscal period not found: ${fiscalPeriodId}`);
  }
  const snapshot: DbSnapshot = {
    fiscalPeriods: [fiscalPeriod],
    entries: await db.entries.getAll(fiscalPeriodId),
    fixedAssets: await db.fixedAssets.getAll(fiscalPeriodId),
  };
  const lastChangedAt = source.prepare(LAST_CHANGED_AT_QUERY).get()?.value;
  claimNewBookFile(targetPath);
  try {
    (await openBookFile(targetPath, snapshot)).close();
    if (lastChangedAt != null) {
      const copy = openDatabase(targetPath);
      try {
        copy.prepare(RESTORE_LAST_CHANGED_AT_SQL).run(String(lastChangedAt));
      } finally {
        copy.close();
      }
    }
  } catch (error) {
    rmSync(targetPath, { force: true });
    rmSync(`${targetPath}${SQLITE_JOURNAL_SUFFIX}`, { force: true });
    throw translateSqliteError(error, targetPath, "working");
  }
}

const CREATE_ONLY_NEW_FILE = { flag: "wx" } as const;

function claimNewBookFile(targetPath: string): void {
  try {
    writeFileSync(targetPath, "", CREATE_ONLY_NEW_FILE);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw engineConflictError(
        `book file already exists: ${targetPath}`,
        `同じ名前のファイルがあります: ${targetPath}`,
      );
    }
    throw error;
  }
}

export async function openBookFileToWrite(path: string): Promise<BookFile> {
  if (!existsSync(path)) {
    throw engineValidationError(
      `book file not found: ${path}`,
      `帳簿ファイルがありません: ${path}`,
    );
  }
  takeBackAWriteThatStoppedHalfway(path);
  const database = openDatabase(path);
  try {
    const connection = createNodeSqliteConnection(database, path);
    assertOpenkkBookFile(connection, path);
    if (!holdsAnOpenkkBook(connection)) {
      throw engineValidationError(
        `SQLite file holds no openkk book: ${path}`,
        NOT_A_BOOK_MESSAGE,
      );
    }
    migrateTellingWhyItStopped(connection);
    return await bookFileOn(database, connection, () => database.close());
  } catch (error) {
    if (database.isOpen) database.close();
    throw error;
  }
}

export async function openBookFileToRead(path: string): Promise<BookFile> {
  takeBackAWriteThatStoppedHalfway(path);
  const database = openDatabase(path, { readOnly: true });
  let copyFolder: string | null = null;
  try {
    const connection = createNodeSqliteConnection(database, path);
    assertOpenkkBookFile(connection, path);
    if (!holdsAnOpenkkBook(connection)) {
      throw engineValidationError(
        `SQLite file holds no openkk book: ${path}`,
        NOT_A_BOOK_MESSAGE,
      );
    }
    if (!needsMigration(connection)) {
      return await bookFileOn(database, connection, () => database.close());
    }
    copyFolder = mkdtempSync(join(tmpdir(), MIGRATED_COPY_FOLDER_PREFIX));
    const copyPath = join(copyFolder, MIGRATED_COPY_NAME);
    database.prepare("VACUUM INTO ?").run(copyPath);
    database.close();
    const copy = openDatabase(copyPath, { readOnly: false });
    const folder = copyFolder;
    try {
      const copyConnection = createNodeSqliteConnection(copy, path);
      migrateTellingWhyItStopped(copyConnection);
      return await bookFileOn(copy, copyConnection, () => {
        copy.close();
        rmSync(folder, { recursive: true, force: true });
      });
    } catch (error) {
      copy.close();
      throw error;
    }
  } catch (error) {
    if (database.isOpen) database.close();
    if (copyFolder != null)
      rmSync(copyFolder, { recursive: true, force: true });
    throw error;
  }
}

async function bookFileOn(
  database: DatabaseSync,
  connection: ReturnType<typeof createNodeSqliteConnection>,
  close: () => void,
): Promise<BookFile> {
  const sqlDb: SqlDb = { exec: async (arg) => connection.exec(arg) };
  const db = await createSqlDbPort(sqlDb, null);
  return {
    db,
    copyFiscalPeriodInto: (fiscalPeriodId, targetPath) =>
      copyFiscalPeriodInto(database, db, fiscalPeriodId, targetPath),
    readAtOneMoment: (read) => readingAtOneMoment(database, read),
    close,
  };
}

function openDatabase(
  path: string,
  access: { readOnly: boolean } = { readOnly: false },
): DatabaseSync {
  let database: DatabaseSync;
  try {
    database = new DatabaseSync(path, {
      timeout: BUSY_TIMEOUT_MS,
      readOnly: access.readOnly,
    });
  } catch (error) {
    throw translateSqliteError(error, path, "opening");
  }
  database.exec(DISTRUST_SCHEMA_PRAGMA);
  database.exec(SECURE_DELETE_PRAGMA);
  return database;
}

function takeBackAWriteThatStoppedHalfway(givenPath: string): void {
  if (removeTheJournalOfAStoppedFirstWrite(givenPath)) return;
  if (!existsSync(givenPath)) return;
  const path = realpathSync(givenPath);
  const journalPath = `${path}${SQLITE_JOURNAL_SUFFIX}`;
  if (!existsSync(journalPath)) return;
  if (statSync(path).size === 0) {
    rmSync(journalPath, { force: true });
    return;
  }
  const sqliteWouldTakeBackAWrite = sqliteSeesAWriteToTakeBack(path);
  if (
    sqliteWouldTakeBackAWrite &&
    (!theJournalWasWrittenForThisFile(path, journalPath) ||
      aCopyHoldsASoundBook(path, journalPath) === "not_sound")
  ) {
    throw engineConflictError(
      `the journal of a stopped write does not belong to this book: ${journalPath}`,
      `同じフォルダに「${basename(journalPath)}」が残っていますが、この帳簿ファイルの書きかけではありません (帳簿ファイルを置き換えたときなど)。帳簿ファイルには手を付けていません。「${basename(journalPath)}」を別の場所へ移してから、もう一度開いてください: ${path}`,
    );
  }
  let database: DatabaseSync | null = null;
  try {
    database = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
    database.exec(QUERY_THAT_TAKES_BACK_A_STOPPED_WRITE);
  } catch (error) {
    throw translateSqliteError(error, path, "opening");
  } finally {
    database?.close();
  }
}

const TIMES_TO_LOOK_AGAIN_AT_A_CHANGED_JOURNAL = 3;

function removeTheJournalOfAStoppedFirstWrite(givenPath: string): boolean {
  for (
    let look = 0;
    look < TIMES_TO_LOOK_AGAIN_AT_A_CHANGED_JOURNAL;
    look += 1
  ) {
    if (!existsSync(givenPath)) return false;
    const path = realpathSync(givenPath);
    const journalPath = `${path}${SQLITE_JOURNAL_SUFFIX}`;
    if (!existsSync(journalPath) || statSync(path).size === 0) return false;
    const journalChecked = readFileSync(journalPath);
    if (
      !sqliteSeesAWriteToTakeBack(path) ||
      !takingBackWouldOnlyEmptyTheFile(journalPath)
    ) {
      return false;
    }
    const copy = aCopyHoldsASoundBook(path, null);
    if (copy === "could_not_check") {
      throw engineConflictError(
        `no copy of a book left with the journal of a stopped first write could be made to check it: ${journalPath}`,
        `同じフォルダに「${basename(journalPath)}」が残っています。空のファイルに帳簿を作り始めた書き込みが途中で止まった記録です。帳簿ファイルが帳簿として読めるかを一時フォルダの写しで確かめようとしましたが、写しを作れませんでした。どちらにも手を付けていません。一時フォルダ (${tmpdir()}) の空きと書き込みを確かめてから、もう一度開いてください: ${path}`,
      );
    }
    if (copy === "not_sound") {
      throw engineConflictError(
        `the journal of a stopped first write would empty a file that alone holds no sound book: ${journalPath}`,
        `同じフォルダに「${basename(journalPath)}」が残っています。空のファイルに帳簿を作り始めた書き込みが途中で止まった記録で、取り消すと帳簿ファイルが空になります。帳簿ファイルだけでは帳簿として読めないので、どちらにも手を付けていません。作り始めたばかりの帳簿なら、2 つとも消してから作り直してください: ${path}`,
      );
    }
    if (readFileSync(journalPath).equals(journalChecked)) {
      rmSync(journalPath, { force: true });
      return true;
    }
  }
  const path = realpathSync(givenPath);
  throw engineConflictError(
    `the journal next to the book kept changing while it was checked: ${path}${SQLITE_JOURNAL_SUFFIX}`,
    `帳簿ファイルの隣の「${basename(path)}${SQLITE_JOURNAL_SUFFIX}」が、確かめている間に変わりました。ほかの openkk がこの帳簿を開いていれば、それを閉じてから、もう一度開いてください。どちらのファイルにも手を付けていません: ${path}`,
  );
}

function sqliteSeesAWriteToTakeBack(path: string): boolean {
  let reader: DatabaseSync | null = null;
  try {
    reader = new DatabaseSync(path, { readOnly: true, timeout: 0 });
    reader.exec(QUERY_THAT_TAKES_BACK_A_STOPPED_WRITE);
    return false;
  } catch (error) {
    return sqliteExtendedErrorCode(error) === SQLITE_READONLY_ROLLBACK;
  } finally {
    reader?.close();
  }
}

const STOPPED_WRITE_COPY_FOLDER_PREFIX = "openkk-stopped-write-";
const WRITABLE_COPY_MODE = 0o600;
const JOURNAL_MAGIC = Buffer.from([
  0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7,
]);
const JOURNAL_RECORD_COUNT_OFFSET = 8;
const JOURNAL_ORIGINAL_PAGE_COUNT_OFFSET = 16;
const JOURNAL_SECTOR_SIZE_OFFSET = 20;
const JOURNAL_PAGE_SIZE_OFFSET = 24;
const JOURNAL_RECORDS_TO_THE_END = 0xffffffff;
const PAGE_NUMBER_BYTES = 4;
const PAGE_CHECKSUM_BYTES = 4;
const FIRST_PAGE_NUMBER = 1;
const CHANGE_COUNTER_OFFSET = 24;
const CHANGE_COUNTER_BYTES = 4;
const CHANGE_COUNTER_LIMIT = 0x100000000;

function theJournalWasWrittenForThisFile(
  path: string,
  journalPath: string,
): boolean {
  let journal: Buffer;
  let file: Buffer;
  try {
    journal = readFileSync(journalPath);
    file = readFileSync(path);
  } catch {
    return true;
  }
  const counterBefore = changeCounterInTheJournal(journal);
  if (counterBefore == null) return true;
  if (file.length < CHANGE_COUNTER_OFFSET + CHANGE_COUNTER_BYTES) return false;
  const counterNow = file.readUInt32BE(CHANGE_COUNTER_OFFSET);
  return (
    counterNow === counterBefore ||
    counterNow === (counterBefore + 1) % CHANGE_COUNTER_LIMIT
  );
}

function holdsAJournalHeader(journal: Buffer): boolean {
  return (
    journal.length >= JOURNAL_PAGE_SIZE_OFFSET + 4 &&
    journal.subarray(0, JOURNAL_MAGIC.length).equals(JOURNAL_MAGIC)
  );
}

function takingBackWouldOnlyEmptyTheFile(journalPath: string): boolean {
  let journal: Buffer;
  try {
    journal = readFileSync(journalPath);
  } catch {
    return false;
  }
  return (
    holdsAJournalHeader(journal) &&
    journal.readUInt32BE(JOURNAL_ORIGINAL_PAGE_COUNT_OFFSET) === 0
  );
}

function changeCounterInTheJournal(journal: Buffer): number | null {
  if (!holdsAJournalHeader(journal)) return null;
  const recordCount = journal.readUInt32BE(JOURNAL_RECORD_COUNT_OFFSET);
  const sectorSize = journal.readUInt32BE(JOURNAL_SECTOR_SIZE_OFFSET);
  const pageSize = journal.readUInt32BE(JOURNAL_PAGE_SIZE_OFFSET);
  if (sectorSize === 0 || pageSize === 0) return null;
  const recordSize = PAGE_NUMBER_BYTES + pageSize + PAGE_CHECKSUM_BYTES;
  const recordsInTheFile = Math.floor(
    (journal.length - sectorSize) / recordSize,
  );
  const records =
    recordCount === 0 || recordCount === JOURNAL_RECORDS_TO_THE_END
      ? recordsInTheFile
      : Math.min(recordCount, recordsInTheFile);
  for (let index = 0; index < records; index += 1) {
    const start = sectorSize + index * recordSize;
    if (journal.readUInt32BE(start) !== FIRST_PAGE_NUMBER) continue;
    return journal.readUInt32BE(
      start + PAGE_NUMBER_BYTES + CHANGE_COUNTER_OFFSET,
    );
  }
  return null;
}

type CopyCheck = "sound" | "not_sound" | "could_not_check";

function aCopyHoldsASoundBook(
  path: string,
  journalPath: string | null,
): CopyCheck {
  let folder: string;
  try {
    folder = mkdtempSync(join(tmpdir(), STOPPED_WRITE_COPY_FOLDER_PREFIX));
  } catch {
    return "could_not_check";
  }
  try {
    const copyPath = join(folder, basename(path));
    try {
      copyFileSync(path, copyPath);
      chmodSync(copyPath, WRITABLE_COPY_MODE);
      if (journalPath != null) {
        copyFileSync(journalPath, `${copyPath}${SQLITE_JOURNAL_SUFFIX}`);
        chmodSync(`${copyPath}${SQLITE_JOURNAL_SUFFIX}`, WRITABLE_COPY_MODE);
      }
    } catch {
      return "could_not_check";
    }
    let copy: DatabaseSync | null = null;
    try {
      copy = new DatabaseSync(copyPath);
      copy.exec(QUERY_THAT_TAKES_BACK_A_STOPPED_WRITE);
      const findings = copy
        .prepare("PRAGMA integrity_check")
        .all()
        .map((row) => Object.values(row)[0]);
      if (findings.length !== 1 || findings[0] !== "ok") return "not_sound";
      return holdsAnOpenkkBook(createNodeSqliteConnection(copy, copyPath))
        ? "sound"
        : "not_sound";
    } catch {
      return "not_sound";
    } finally {
      copy?.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function sqliteExtendedErrorCode(error: unknown): number | null {
  if (error == null || typeof error !== "object" || !("errcode" in error)) {
    return null;
  }
  return typeof error.errcode === "number" ? error.errcode : null;
}

function sqliteErrorCode(error: unknown): number | null {
  const extendedCode = sqliteExtendedErrorCode(error);
  return extendedCode == null ? null : extendedCode & 0xff;
}

type SqliteErrorScene = "opening" | "working";

function translateSqliteError(
  error: unknown,
  path: string,
  scene: SqliteErrorScene,
): unknown {
  const code = sqliteErrorCode(error);
  const extendedCode = sqliteExtendedErrorCode(error);
  const detail = error instanceof Error ? error.message : String(error);
  if (extendedCode === SQLITE_IOERR_DELETE && scene === "working") {
    return engineConflictError(
      `SQLite file is in a folder where the journal of a write cannot be removed: ${path}: ${detail}`,
      `帳簿ファイルのあるフォルダに書き込めないため、保存できませんでした。フォルダに書き込めるか確かめてください: ${path}`,
    );
  }
  if (
    extendedCode === SQLITE_READONLY_ROLLBACK ||
    extendedCode === SQLITE_IOERR_DELETE
  ) {
    return engineConflictError(
      `SQLite file holds a write that stopped halfway and cannot be written to take it back: ${path}: ${detail}`,
      `前回の書き込みが途中で止まっています (同じフォルダに「${basename(path)}${SQLITE_JOURNAL_SUFFIX}」が残っています)。帳簿ファイルとそのフォルダに書き込めるようにしてから、もう一度開いてください (開くと途中の書き込みを取り消します): ${path}`,
    );
  }
  if (extendedCode === SQLITE_READONLY_DIRECTORY) {
    return engineConflictError(
      `SQLite file is in a folder that cannot be written: ${path}: ${detail}`,
      `帳簿ファイルのあるフォルダに書き込めません。フォルダに書き込めるか確かめてください: ${path}`,
    );
  }
  if (code === SQLITE_BUSY || code === SQLITE_LOCKED) {
    return engineConflictError(
      `SQLite file is busy: ${path}: ${detail}`,
      "帳簿ファイルをほかのプログラムが使っています。少し待ってからやり直してください。",
    );
  }
  if (code === SQLITE_READONLY) {
    return engineConflictError(
      `SQLite file is read-only: ${path}: ${detail}`,
      `帳簿ファイルに書き込めません。読み取り専用になっていないか確かめてください: ${path}`,
    );
  }
  if (code === SQLITE_FULL) {
    return engineConflictError(
      `Disk is full: ${path}: ${detail}`,
      `ディスクの空きが足りないので帳簿ファイルに書き込めません: ${path}`,
    );
  }
  if (code === SQLITE_CANTOPEN) {
    return engineValidationError(
      `SQLite file cannot be opened: ${path}: ${detail}`,
      existsSync(dirname(path))
        ? `帳簿ファイルを開けませんでした。フォルダに書き込めるか確かめてください: ${path}`
        : `帳簿ファイルを開けませんでした。フォルダがありません: ${path}`,
    );
  }
  if (code === SQLITE_NOTADB) {
    return engineValidationError(
      `File is not a SQLite database: ${path}: ${detail}`,
      NOT_A_BOOK_MESSAGE,
    );
  }
  if (code === SQLITE_CORRUPT) {
    return engineValidationError(
      `SQLite file is damaged: ${path}: ${detail}`,
      `帳簿ファイルが壊れています: ${path}`,
    );
  }
  return error;
}

function assertOpenkkBookFile(
  connection: { selectValue(sql: string): unknown },
  path: string,
): void {
  try {
    assertOpenkkBook(connection);
  } catch (error) {
    if (!(error instanceof BookFileFormatError)) throw error;
    if (error.problem === "not_openkk") {
      throw engineValidationError(
        `SQLite file is not an openkk book: ${path}`,
        NOT_A_BOOK_MESSAGE,
      );
    }
    if (error.problem === "newer_schema") {
      throw engineValidationError(
        `schema_version is newer than app SCHEMA_VERSION ${SCHEMA_VERSION}: ${path}: ${error.message}`,
        NEWER_BOOK_MESSAGE,
      );
    }
    throw engineValidationError(
      `SQLite file holds an unreadable schema_version: ${path}: ${error.message}`,
      `帳簿ファイルが壊れています: ${path}`,
    );
  }
}

function createNodeSqliteConnection(database: DatabaseSync, path: string) {
  const translated = <Result>(run: () => Result): Result => {
    try {
      return run();
    } catch (error) {
      throw translateSqliteError(error, path, "working");
    }
  };
  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    const cached = statements.get(sql);
    if (cached != null) return cached;
    const statement = database.prepare(sql);
    statements.set(sql, statement);
    return statement;
  };

  return {
    exec(...args: unknown[]): unknown {
      return translated(() => {
        const [arg] = args;
        if (typeof arg === "string") {
          database.exec(arg);
          return undefined;
        }
        const options = arg as ExecOptions;
        const statement = prepare(options.sql);
        const params = (options.bind ?? []).map(toSqlValue);
        if (options.returnValue === "resultRows") {
          statement.setReturnArrays(options.rowMode === "array");
          return statement.all(...params);
        }
        statement.run(...params);
        return undefined;
      });
    },
    selectValue(sql: string): unknown {
      return translated(() => {
        const statement = prepare(sql);
        statement.setReturnArrays(true);
        const row = statement.get() as unknown[] | undefined;
        return row?.[0];
      });
    },
  };
}

function toSqlValue(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string" ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  throw new TypeError(`Unsupported SQLite bind value: ${typeof value}`);
}
