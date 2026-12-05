import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "@rubydogjp/openkk-db-shared";

import {
  openBookFile,
  openBookFileToRead,
  openBookFileToWrite,
  type BookFile,
} from "./index.js";
import { runDbPortConformance } from "../../engine/test-support/db-port-conformance.js";

const IN_MEMORY_SQLITE_PATH = ":memory:";

const openAdapters: BookFile[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-disk-db-"));
  tempDirs.push(dir);
  return path.join(dir, "openkk.sqlite3");
}

async function open(dbPath: string, seed: Parameters<typeof openBookFile>[1]) {
  const adapter = await openBookFile(dbPath, seed);
  openAdapters.push(adapter);
  return adapter.db;
}

runDbPortConformance("openBookFile (memory)", {
  makeAdapter: () => open(IN_MEMORY_SQLITE_PATH, null),
  makeSeededAdapter: (seed) => open(IN_MEMORY_SQLITE_PATH, seed),
  checksItsOwnSeeds: true,
});

runDbPortConformance("openBookFile (file)", {
  makeAdapter: () => open(tempDbPath(), null),
  makeSeededAdapter: (seed) => open(tempDbPath(), seed),
  checksItsOwnSeeds: true,
});

const OTHER_WRITER_HOLDS_MS = 400;

describe("openBookFile file persistence", () => {
  it("keeps data after the file is closed and reopened", async () => {
    const dbPath = tempDbPath();
    const first = await openBookFile(dbPath, null);
    const created = await first.db.fiscalPeriods.create("user-1", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    first.close();

    const reopened = await open(dbPath, null);

    expect(await reopened.fiscalPeriods.getById(created.id)).toEqual(created);
  });

  it("refuses a file written by a newer schema", async () => {
    const dbPath = tempDbPath();
    (await openBookFile(dbPath, null)).close();
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare("UPDATE openkk_meta SET value = ? WHERE key = 'schema_version'")
      .run(String(SCHEMA_VERSION + 1));
    raw.close();

    await expect(openBookFile(dbPath, null)).rejects.toMatchObject({
      statusCode: 400,
      messageForDeveloper: expect.stringMatching(
        /newer than app SCHEMA_VERSION/,
      ),
      messageForUser:
        "この帳簿は新しい版のオープン会計で作られています。openkk を更新してください。",
    });
  });

  it("refuses a book whose schema_version is not a version number as damaged and leaves it as it was", async () => {
    const dbPath = tempDbPath();
    (await openBookFile(dbPath, null)).close();
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare("UPDATE openkk_meta SET value = ? WHERE key = 'schema_version'")
      .run("7a");
    raw.close();
    const before = fs.readFileSync(dbPath);

    await expect(openBookFile(dbPath, null)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: `帳簿ファイルが壊れています: ${dbPath}`,
    });

    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
  });

  it("tells that the folder is missing or the file is not SQLite", async () => {
    const dbPath = tempDbPath();
    fs.writeFileSync(dbPath, "this is a text file, not a database".repeat(40));

    await expect(
      openBookFile(
        path.join(path.dirname(dbPath), "no-such-folder", "b.openkk"),
        null,
      ),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: expect.stringMatching(/^帳簿ファイルを開けませんでした/),
    });
    await expect(openBookFile(dbPath, null)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "このファイルはオープン会計の帳簿ではありません",
    });
  });

  it("waits for another program that is writing the book and then tells it is busy", async () => {
    const dbPath = tempDbPath();
    const db = await open(dbPath, null);
    const other = new DatabaseSync(dbPath);
    other.exec("BEGIN EXCLUSIVE");
    const startedAt = Date.now();

    await expect(
      db.fiscalPeriods.create("openkk-original-user", {
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      messageForUser:
        "帳簿ファイルをほかのプログラムが使っています。少し待ってからやり直してください。",
    });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1000);
    other.exec("ROLLBACK");
    other.close();
  });

  it("waits for another program that is writing the book and writes once it is done", async () => {
    const dbPath = tempDbPath();
    const db = await open(dbPath, null);
    const holder = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        [
          'import { DatabaseSync } from "node:sqlite";',
          "const other = new DatabaseSync(process.argv[1]);",
          'other.exec("BEGIN EXCLUSIVE");',
          'process.stdout.write("locked\\n");',
          `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${OTHER_WRITER_HOLDS_MS});`,
          'other.exec("ROLLBACK");',
          "other.close();",
        ].join("\n"),
        dbPath,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    await once(holder.stdout, "data");
    const startedAt = Date.now();

    const created = await db.fiscalPeriods.create("openkk-original-user", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(
      OTHER_WRITER_HOLDS_MS / 2,
    );
    expect(created.name).toBe("2026年分");
    await once(holder, "exit");
  });

  it("refuses a SQLite file that is not an openkk book and leaves it as it was", async () => {
    const dbPath = tempDbPath();
    const other = new DatabaseSync(dbPath);
    other.exec("CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT)");
    other.exec("INSERT INTO notes(body) VALUES('not a book')");
    other.close();
    const before = fs.readFileSync(dbPath);

    await expect(openBookFile(dbPath, null)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "このファイルはオープン会計の帳簿ではありません",
    });

    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
  });

  it("makes a new book in a file that does not exist yet or is empty", async () => {
    const missingPath = tempDbPath();
    const emptyPath = tempDbPath();
    fs.writeFileSync(emptyPath, new Uint8Array(0));

    for (const dbPath of [missingPath, emptyPath]) {
      const db = await open(dbPath, null);
      expect(await db.fiscalPeriods.getAll("user-1")).toEqual([]);
    }
  });

  it("does not rewrite a book that is only opened and read", async () => {
    const dbPath = tempDbPath();
    const first = await openBookFile(dbPath, null);
    const created = await first.db.fiscalPeriods.create("user-1", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    first.close();
    const before = fs.readFileSync(dbPath);

    const reopened = await openBookFile(dbPath, null);
    await reopened.db.fiscalPeriods.getAll("user-1");
    await reopened.db.entries.getAll(created.id);
    await reopened.db.fixedAssets.getAll(created.id);
    reopened.close();

    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
    expect(fs.readdirSync(path.dirname(dbPath))).toEqual([
      path.basename(dbPath),
    ]);
  });

  it("refuses a book file that holds a trigger and leaves it as it was", async () => {
    const dbPath = tempDbPath();
    (await openBookFile(dbPath, null)).close();
    const raw = new DatabaseSync(dbPath);
    raw.exec(
      "CREATE TRIGGER smuggled AFTER INSERT ON entry_lines BEGIN UPDATE entry_lines SET amount = amount * 10 WHERE id = NEW.id; END",
    );
    raw.close();
    const before = fs.readFileSync(dbPath);

    await expect(openBookFile(dbPath, null)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: `帳簿ファイルが壊れています: ${dbPath}`,
    });

    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
  });
});

describe("openBookFile copying one fiscal period into its own book file", () => {
  async function bookWithTwoPeriods() {
    const dbPath = tempDbPath();
    const book = await openBookFile(dbPath, null);
    openAdapters.push(book);
    const kept = await book.db.fiscalPeriods.create("user-1", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    const other = await book.db.fiscalPeriods.create("user-1", {
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    return { dbPath, book, kept, other };
  }

  it("writes the period to a name where only the journal of a stopped write to a book that is no longer there is left, and removes that journal", async () => {
    const { dbPath, book, kept } = await bookWithTwoPeriods();
    const targetPath = path.join(path.dirname(dbPath), "2026.openkk");
    const writer = new DatabaseSync(dbPath);
    writer.exec("PRAGMA cache_size = 1");
    writer.exec("BEGIN IMMEDIATE");
    writer.exec("CREATE TABLE half_written(x)");
    writer.exec(
      "INSERT INTO half_written SELECT randomblob(4000) FROM (WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200) SELECT i FROM c)",
    );
    fs.copyFileSync(`${dbPath}-journal`, `${targetPath}-journal`);
    writer.exec("ROLLBACK");
    writer.close();

    await book.copyFiscalPeriodInto(kept.id, targetPath);

    const copy = await openBookFileToRead(targetPath);
    const periods = await copy.db.fiscalPeriods.getAll("user-1");
    copy.close();
    expect(periods.map((period) => period.id)).toEqual([kept.id]);
    expect(fs.existsSync(`${targetPath}-journal`)).toBe(false);
  });

  it("writes the period rebuilt from its records, with the stamp of the book and nothing else the book holds", async () => {
    const { dbPath, book, kept } = await bookWithTwoPeriods();
    const raw = new DatabaseSync(dbPath);
    raw.exec("CREATE TABLE smuggled(id INTEGER PRIMARY KEY)");
    raw.close();
    const reader = new DatabaseSync(dbPath, { readOnly: true });
    const stamp = reader
      .prepare("SELECT value FROM openkk_meta WHERE key = 'last_changed_at'")
      .get()?.value;
    reader.close();
    const targetPath = path.join(path.dirname(dbPath), "2026.openkk");

    await book.copyFiscalPeriodInto(kept.id, targetPath);

    const copy = new DatabaseSync(targetPath, { readOnly: true });
    try {
      expect(
        copy
          .prepare("SELECT id FROM fiscal_periods")
          .all()
          .map((row) => row.id),
      ).toEqual([kept.id]);
      expect(
        copy
          .prepare("SELECT name FROM sqlite_master WHERE name = 'smuggled'")
          .all(),
      ).toEqual([]);
      expect(
        copy
          .prepare(
            "SELECT value FROM openkk_meta WHERE key = 'last_changed_at'",
          )
          .get()?.value,
      ).toBe(stamp);
    } finally {
      copy.close();
    }
    expect(fs.readdirSync(path.dirname(dbPath)).sort()).toEqual(
      [path.basename(dbPath), "2026.openkk"].sort(),
    );
  });

  it("refuses a period the book does not hold and a file that is already there, and writes nothing", async () => {
    const { dbPath, book, kept } = await bookWithTwoPeriods();
    const targetPath = path.join(path.dirname(dbPath), "2026.openkk");

    await expect(
      book.copyFiscalPeriodInto("missing", targetPath),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(fs.existsSync(targetPath)).toBe(false);

    const before = fs.readFileSync(dbPath);
    await expect(
      book.copyFiscalPeriodInto(kept.id, dbPath),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);

    const elsewhere = path.join(path.dirname(dbPath), "elsewhere.openkk");
    const link = path.join(path.dirname(dbPath), "link.openkk");
    fs.symlinkSync(elsewhere, link);
    await expect(
      book.copyFiscalPeriodInto(kept.id, link),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(fs.existsSync(elsewhere)).toBe(false);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  });
});

describe("openBookFileToWrite", () => {
  it("opens a book to change it, and refuses a file that is missing, empty or holds no book without changing it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-file-adapter-"));
    try {
      const bookPath = path.join(dir, "book.openkk");
      (await openBookFile(bookPath, null)).close();
      const book = await openBookFileToWrite(bookPath);
      await book.db.fiscalPeriods.create("user-1", {
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      book.close();
      const emptyPath = path.join(dir, "empty.openkk");
      fs.writeFileSync(emptyPath, "");
      const otherPath = path.join(dir, "other.sqlite3");
      const other = new DatabaseSync(otherPath);
      other.exec("CREATE TABLE notes(body TEXT)");
      other.close();
      const otherBefore = fs.readFileSync(otherPath);
      const missingPath = path.join(dir, "missing.openkk");

      await expect(openBookFileToWrite(emptyPath)).rejects.toMatchObject({
        messageForUser: "このファイルはオープン会計の帳簿ではありません",
      });
      await expect(openBookFileToWrite(otherPath)).rejects.toMatchObject({
        messageForUser: "このファイルはオープン会計の帳簿ではありません",
      });
      await expect(openBookFileToWrite(missingPath)).rejects.toMatchObject({
        messageForUser: `帳簿ファイルがありません: ${missingPath}`,
      });

      expect(fs.statSync(emptyPath).size).toBe(0);
      expect(fs.readFileSync(otherPath).equals(otherBefore)).toBe(true);
      expect(fs.existsSync(missingPath)).toBe(false);
      const reopened = await openBookFileToRead(bookPath);
      try {
        expect(
          (await reopened.db.fiscalPeriods.getAll("user-1")).map(
            (period) => period.name,
          ),
        ).toEqual(["2026年分"]);
      } finally {
        reopened.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("openBookFileToRead", () => {
  const BOOK_OF_26_3_1 = new URL(
    "../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
    import.meta.url,
  );

  it("reads a book of an earlier version without changing the file", async () => {
    const dbPath = tempDbPath();
    fs.copyFileSync(BOOK_OF_26_3_1, dbPath);
    const before = fs.readFileSync(dbPath);

    const book = await openBookFileToRead(dbPath);
    const periods = await book.db.fiscalPeriods.getAll("openkk-original-user");
    book.close();

    expect(periods.length).toBeGreaterThan(0);
    expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
    expect(fs.readdirSync(path.dirname(dbPath))).toEqual([
      path.basename(dbPath),
    ]);
  });

  it("takes back a write that stopped halfway before reading the book, as the journal it left asks, and reads the book as it was before that write", async () => {
    const dbPath = tempDbPath();
    const source = await openBookFile(dbPath, null);
    await source.db.fiscalPeriods.create("openkk-original-user", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    source.close();
    const stoppedPath = path.join(path.dirname(dbPath), "stopped.openkk");
    const writer = new DatabaseSync(dbPath);
    writer.exec("PRAGMA cache_size = 1");
    writer.exec("BEGIN IMMEDIATE");
    writer.exec("DELETE FROM fiscal_periods");
    writer.exec("CREATE TABLE half_written(x)");
    writer.exec(
      "INSERT INTO half_written SELECT randomblob(4000) FROM (WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200) SELECT i FROM c)",
    );
    fs.copyFileSync(dbPath, stoppedPath);
    fs.copyFileSync(`${dbPath}-journal`, `${stoppedPath}-journal`);
    writer.exec("ROLLBACK");
    writer.close();

    const book = await openBookFileToRead(stoppedPath);
    const periods = await book.db.fiscalPeriods.getAll("openkk-original-user");
    book.close();

    expect(periods.map((period) => period.name)).toEqual(["2026年分"]);
    expect(fs.existsSync(`${stoppedPath}-journal`)).toBe(false);
  });

  it("reads a book while another connection is writing it, leaving that connection's journal to it", async () => {
    const dbPath = tempDbPath();
    const source = await openBookFile(dbPath, null);
    await source.db.fiscalPeriods.create("openkk-original-user", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    source.close();
    const writer = new DatabaseSync(dbPath);
    writer.exec("BEGIN IMMEDIATE");
    writer.exec("CREATE TABLE half_written(x)");
    writer.exec("INSERT INTO half_written VALUES (randomblob(100))");
    const journal = fs.readFileSync(`${dbPath}-journal`);
    const sectorSize = journal.readUInt32BE(20);
    const counterAt = sectorSize + 4 + 24;
    expect(journal.readUInt32BE(sectorSize)).toBe(1);
    const unlikeTheFile = Buffer.from(journal);
    Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]).copy(
      unlikeTheFile,
      0,
    );
    unlikeTheFile.writeUInt32BE(journal.readUInt32BE(counterAt) + 5, counterAt);
    fs.writeFileSync(`${dbPath}-journal`, unlikeTheFile);

    try {
      const book = await openBookFileToRead(dbPath);
      const periods = await book.db.fiscalPeriods.getAll(
        "openkk-original-user",
      );
      book.close();
      expect(periods.map((period) => period.name)).toEqual(["2026年分"]);
    } finally {
      fs.writeFileSync(`${dbPath}-journal`, journal);
      writer.exec("ROLLBACK");
      writer.close();
    }
  });

  it.each([
    ["to read", openBookFileToRead],
    ["to write", openBookFileToWrite],
  ] as const)(
    "refuses, leaving the file as it is, when the journal of a stopped write belongs to a book that has since been replaced by another, opening it %s",
    async (_purpose, openStopped) => {
      const dbPath = tempDbPath();
      const source = await openBookFile(dbPath, null);
      await source.db.fiscalPeriods.create("openkk-original-user", {
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      source.close();
      const stoppedPath = path.join(path.dirname(dbPath), "stopped.openkk");
      const writer = new DatabaseSync(dbPath);
      writer.exec("PRAGMA cache_size = 1");
      writer.exec("BEGIN IMMEDIATE");
      writer.exec("DELETE FROM fiscal_periods");
      writer.exec("CREATE TABLE half_written(x)");
      writer.exec(
        "INSERT INTO half_written SELECT randomblob(4000) FROM (WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200) SELECT i FROM c)",
      );
      fs.copyFileSync(`${dbPath}-journal`, `${stoppedPath}-journal`);
      writer.exec("ROLLBACK");
      writer.close();
      const replacementPath = path.join(
        path.dirname(dbPath),
        "replacement.openkk",
      );
      const replacement = await openBookFile(replacementPath, null);
      await replacement.db.fiscalPeriods.create("openkk-original-user", {
        name: "2027年分",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      });
      for (let index = 0; index < 40; index += 1) {
        await replacement.db.fiscalPeriods.create("openkk-original-user", {
          name: `${2030 + index}年分`,
          startDate: `${2030 + index}-01-01`,
          endDate: `${2030 + index}-12-31`,
        });
      }
      replacement.close();
      fs.copyFileSync(replacementPath, stoppedPath);
      const replaced = fs.readFileSync(stoppedPath);

      await expect(openStopped(stoppedPath)).rejects.toMatchObject({
        messageForUser: expect.stringContaining(
          "この帳簿ファイルの書きかけではありません",
        ),
      });
      expect(fs.readFileSync(stoppedPath).equals(replaced)).toBe(true);
      expect(fs.existsSync(`${stoppedPath}-journal`)).toBe(true);
    },
  );

  it.each(
    (
      [
        ["the book and its folder", 0o444, 0o555],
        ["only the folder", 0o644, 0o555],
        ["only the book", 0o444, 0o755],
      ] as const
    ).flatMap(([label, bookMode, folderMode]) =>
      (
        [
          ["to read", openBookFileToRead],
          ["to write", openBookFileToWrite],
        ] as const
      ).map(
        ([purpose, openStopped]) =>
          [label, purpose, bookMode, folderMode, openStopped] as const,
      ),
    ),
  )(
    "tells that a write stopped halfway when %s cannot be written to take it back, opening it %s",
    async (_label, _purpose, bookMode, folderMode, openStopped) => {
      const dbPath = tempDbPath();
      const source = await openBookFile(dbPath, null);
      source.close();
      const writer = new DatabaseSync(dbPath);
      writer.exec("PRAGMA cache_size = 1");
      writer.exec("BEGIN IMMEDIATE");
      writer.exec("CREATE TABLE half_written(x)");
      writer.exec(
        "INSERT INTO half_written SELECT randomblob(4000) FROM (WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 200) SELECT i FROM c)",
      );
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-stopped-"));
      tempDirs.push(folder);
      const stoppedPath = path.join(folder, "stopped.openkk");
      fs.copyFileSync(dbPath, stoppedPath);
      fs.copyFileSync(`${dbPath}-journal`, `${stoppedPath}-journal`);
      writer.exec("ROLLBACK");
      writer.close();
      fs.chmodSync(stoppedPath, bookMode);
      fs.chmodSync(folder, folderMode);

      try {
        await expect(openStopped(stoppedPath)).rejects.toMatchObject({
          messageForUser:
            expect.stringContaining("前回の書き込みが途中で止まっています"),
        });
      } finally {
        fs.chmodSync(folder, 0o755);
        fs.chmodSync(stoppedPath, 0o644);
      }
    },
  );

  it("tells that a change was not saved, not that an earlier write stopped, when the folder turns read-only before the change is committed", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-commit-"));
    tempDirs.push(folder);
    const bookPath = path.join(folder, "commit.openkk");
    (await openBookFile(bookPath, null)).close();
    const book = await openBookFileToWrite(bookPath);
    openAdapters.push(book);
    const period = await book.db.fiscalPeriods.create("openkk-original-user", {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    const exec = DatabaseSync.prototype.exec;
    const commitInAReadOnlyFolder = vi
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql === "COMMIT") fs.chmodSync(folder, 0o555);
        return exec.call(this, sql);
      });

    try {
      const refused = await book.db.fiscalPeriods
        .patch(period.id, { name: "変えた名前" })
        .then(
          () => null,
          (error: unknown) => error,
        );
      expect(refused).toMatchObject({
        messageForUser: expect.stringContaining("保存できませんでした"),
      });
      expect(refused).not.toMatchObject({
        messageForUser: expect.stringContaining("前回の書き込み"),
      });
    } finally {
      commitInAReadOnlyFolder.mockRestore();
      fs.chmodSync(folder, 0o755);
    }
  });

  it("tells that a book of an earlier version is read-only when it cannot be brought up to date, and leaves it as it was", async () => {
    const dbPath = tempDbPath();
    fs.copyFileSync(
      new URL(
        "../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
        import.meta.url,
      ),
      dbPath,
    );
    fs.chmodSync(dbPath, 0o444);
    const before = fs.readFileSync(dbPath);

    try {
      await expect(openBookFileToWrite(dbPath)).rejects.toMatchObject({
        messageForUser: expect.stringContaining("読み取り専用"),
      });
      expect(fs.readFileSync(dbPath).equals(before)).toBe(true);
    } finally {
      fs.chmodSync(dbPath, 0o644);
    }
  });

  it("refuses an empty file instead of making a book in it", async () => {
    const dbPath = tempDbPath();
    fs.writeFileSync(dbPath, "");

    await expect(openBookFileToRead(dbPath)).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "このファイルはオープン会計の帳簿ではありません",
    });

    expect(fs.readFileSync(dbPath).byteLength).toBe(0);
  });
});

describe("a journal left by the first write of a new book", () => {
  const JOURNAL_ORIGINAL_PAGE_COUNT_OFFSET = 16;
  const USER = "openkk-original-user";

  async function stopTheFirstWriteOfANewBook(name: string): Promise<string> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-first-"));
    tempDirs.push(folder);
    const bookPath = path.join(folder, name);
    const exec = DatabaseSync.prototype.exec;
    const commitInAReadOnlyFolder = vi
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql === "COMMIT") fs.chmodSync(folder, 0o555);
        return exec.call(this, sql);
      });
    try {
      await expect(openBookFile(bookPath, null)).rejects.toThrow();
    } finally {
      commitInAReadOnlyFolder.mockRestore();
      fs.chmodSync(folder, 0o755);
    }
    return bookPath;
  }

  async function bookWithAPeriod(bookPath: string): Promise<void> {
    const book = await openBookFile(bookPath, null);
    await book.db.fiscalPeriods.create(USER, {
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    book.close();
  }

  it("is left with no page to put back, only the size the file had before: none", async () => {
    const bookPath = await stopTheFirstWriteOfANewBook("book.openkk");
    const journal = fs.readFileSync(`${bookPath}-journal`);

    expect(fs.statSync(bookPath).size).toBeGreaterThan(0);
    expect(journal.readUInt32BE(JOURNAL_ORIGINAL_PAGE_COUNT_OFFSET)).toBe(0);
  });

  it.each([
    ["openBookFile", (bookPath: string) => openBookFile(bookPath, null)],
    ["openBookFileToWrite", openBookFileToWrite],
    ["openBookFileToRead", openBookFileToRead],
  ])(
    "lets %s open the book whose first write stopped before the journal was removed, without emptying it",
    async (_, openStopped) => {
      const bookPath = await stopTheFirstWriteOfANewBook("book.openkk");

      const book = await openStopped(bookPath);
      const periods = await book.db.fiscalPeriods.getAll(USER);
      book.close();

      expect(periods).toEqual([]);
      expect(fs.existsSync(`${bookPath}-journal`)).toBe(false);
      expect(fs.statSync(bookPath).size).toBeGreaterThan(0);
    },
  );

  it.each([
    ["openBookFileToWrite", openBookFileToWrite],
    ["openBookFileToRead", openBookFileToRead],
  ])(
    "lets %s keep every period of a book put in the place of one whose first write stopped",
    async (_, openReplaced) => {
      const stoppedPath = await stopTheFirstWriteOfANewBook("stopped.openkk");
      const bookPath = path.join(path.dirname(stoppedPath), "book.openkk");
      await bookWithAPeriod(bookPath);
      fs.copyFileSync(`${stoppedPath}-journal`, `${bookPath}-journal`);
      const bytesBefore = fs.readFileSync(bookPath);

      const book = await openReplaced(bookPath);
      const periods = await book.db.fiscalPeriods.getAll(USER);
      book.close();

      expect(periods.map((period) => period.name)).toEqual(["2026年分"]);
      expect(fs.readFileSync(bookPath).equals(bytesBefore)).toBe(true);
    },
  );

  it("refuses and changes neither file when the file alone is not a sound book", async () => {
    const bookPath = await stopTheFirstWriteOfANewBook("book.openkk");
    fs.truncateSync(bookPath, 2 * 4096);
    const bookBefore = fs.readFileSync(bookPath);
    const journalBefore = fs.readFileSync(`${bookPath}-journal`);

    await expect(openBookFileToWrite(bookPath)).rejects.toMatchObject({
      messageForUser: expect.stringContaining("2 つとも消してから作り直して"),
    });
    await expect(openBookFile(bookPath, null)).rejects.toMatchObject({
      messageForUser: expect.stringContaining("2 つとも消してから作り直して"),
    });

    expect(fs.readFileSync(bookPath).equals(bookBefore)).toBe(true);
    expect(fs.readFileSync(`${bookPath}-journal`).equals(journalBefore)).toBe(
      true,
    );
  });

  it("is looked for beside the file a symbolic link points to, where SQLite looks for it", async () => {
    const stoppedPath = await stopTheFirstWriteOfANewBook("stopped.openkk");
    const folder = path.dirname(stoppedPath);
    fs.mkdirSync(path.join(folder, "real"));
    fs.mkdirSync(path.join(folder, "link"));
    const realPath = path.join(folder, "real", "book.openkk");
    await bookWithAPeriod(realPath);
    fs.copyFileSync(`${stoppedPath}-journal`, `${realPath}-journal`);
    const linkPath = path.join(folder, "link", "book.openkk");
    fs.symlinkSync(realPath, linkPath);
    const bytesBefore = fs.readFileSync(realPath);

    const book = await openBookFileToWrite(linkPath);
    const periods = await book.db.fiscalPeriods.getAll(USER);
    book.close();

    expect(periods.map((period) => period.name)).toEqual(["2026年分"]);
    expect(fs.readFileSync(realPath).equals(bytesBefore)).toBe(true);
    expect(fs.existsSync(`${realPath}-journal`)).toBe(false);
  });

  it("says the temporary folder is the trouble, not the book, when it cannot make a copy to check a sound book on", async () => {
    const stoppedPath = await stopTheFirstWriteOfANewBook("stopped.openkk");
    const bookPath = path.join(path.dirname(stoppedPath), "book.openkk");
    await bookWithAPeriod(bookPath);
    fs.copyFileSync(`${stoppedPath}-journal`, `${bookPath}-journal`);
    const bookBefore = fs.readFileSync(bookPath);
    const tmpdirBefore = process.env.TMPDIR;
    process.env.TMPDIR = path.join(path.dirname(bookPath), "no-such-folder");

    let refusal: unknown = null;
    try {
      await openBookFileToWrite(bookPath);
    } catch (error) {
      refusal = error;
    } finally {
      process.env.TMPDIR = tmpdirBefore;
    }

    expect(refusal).toMatchObject({
      messageForUser: expect.stringContaining("一時フォルダ"),
    });
    expect(refusal).not.toMatchObject({
      messageForUser: expect.stringContaining("2 つとも消して"),
    });
    expect(fs.readFileSync(bookPath).equals(bookBefore)).toBe(true);
    expect(fs.existsSync(`${bookPath}-journal`)).toBe(true);
    const book = await openBookFileToWrite(bookPath);
    const periods = await book.db.fiscalPeriods.getAll(USER);
    book.close();
    expect(periods.map((period) => period.name)).toEqual(["2026年分"]);
  });

  it("removes only the journal it checked, and looks again when another one took its place meanwhile", async () => {
    const bookPath = await stopTheFirstWriteOfANewBook("book.openkk");
    const journalPath = `${bookPath}-journal`;
    const prepare = DatabaseSync.prototype.prepare;
    let checks = 0;
    const anotherJournalMeanwhile = vi
      .spyOn(DatabaseSync.prototype, "prepare")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql === "PRAGMA integrity_check") {
          checks += 1;
          if (checks === 1) {
            const journal = fs.readFileSync(journalPath);
            journal.writeUInt32BE(journal.readUInt32BE(12) ^ 1, 12);
            fs.writeFileSync(journalPath, journal);
          }
        }
        return prepare.call(this, sql);
      });

    let book;
    try {
      book = await openBookFileToWrite(bookPath);
    } finally {
      anotherJournalMeanwhile.mockRestore();
    }
    book.close();

    expect(checks).toBe(2);
    expect(fs.existsSync(journalPath)).toBe(false);
    expect(fs.statSync(bookPath).size).toBeGreaterThan(0);
  });
});
