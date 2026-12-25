import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  loadFiscalPeriodArchivePayload,
  PORTABLE_BOOK_OWNER_USER_ID,
} from "@rubydogjp/openkk-driver";

import { createLegacyArchiveZip } from "../../driver/test-support/legacy/legacy-archive-zip.js";

import { runTerminalClient } from "@rubydogjp/openkk-client-terminal";
import type { OpenkkBackendPort } from "@rubydogjp/openkk-driver";
import type { OpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import { createOpenkkEmbeddedBackendAdapter } from "@rubydogjp/openkk-embedded-backend-adapter";

import { openBookFile } from "@rubydogjp/openkk-file-adapter";

import { openCliBook } from "./book.js";
import { CLI_FILE_ENV, DEFAULT_CLI_FILE, runOpenkkCli } from "./openkk-cli.js";

const tempDirs: string[] = [];
const TIMEOUT_WAITING_FOR_A_BUSY_BOOK_MS = 15_000;

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function whileAnotherProgramWrites<Result>(
  bookPath: string,
  work: () => Promise<Result>,
): Promise<Result> {
  const anotherProgram = new DatabaseSync(bookPath);
  anotherProgram.exec("BEGIN EXCLUSIVE");
  try {
    return await work();
  } finally {
    anotherProgram.exec("ROLLBACK");
    anotherProgram.close();
  }
}

function workspace() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-cli-"));
  tempDirs.push(cwd);
  const env = new Map<string, string>();
  const terminal = { stdout: false };
  const run = async (...argv: string[]) => {
    let stdout = "";
    let stderr = "";
    const code = await runOpenkkCli(argv, {
      stdout: (text) => {
        stdout += text;
      },
      stdoutIsTerminal: terminal.stdout,
      stderr: (text) => {
        stderr += text;
      },
      cwd,
      env: (name) => env.get(name) ?? null,
      now: () => new Date("2026-12-31T12:00:00"),
    });
    return { code, stdout, stderr };
  };
  return { cwd, env, run, terminal };
}

async function startedPeriod(
  run: ReturnType<typeof workspace>["run"],
  year = "2026",
): Promise<string> {
  if (!(await run("periods", "list")).stdout.includes("..")) await run("init");
  const created = await run(
    "periods",
    "create",
    "--name",
    `${year}年分`,
    "--start",
    `${year}-01-01`,
    "--end",
    `${year}-12-31`,
    "--json",
  );
  const id = (JSON.parse(created.stdout) as { id: string }).id;
  await run("periods", "start", id);
  return id;
}

const LAPTOP_OPTIONS = [
  "--name",
  "ノートパソコン",
  "--account",
  "工具器具備品",
  "--date",
  "2026-01-10",
  "--cost",
  "240,000",
  "--life",
  "4",
];

function shellWords(command: string): string[] {
  return [...command.matchAll(/'((?:[^']|'\\'')*)'|(\S+)/g)].map(
    (match) => match[1]?.replaceAll("'\\''", "'") ?? match[2]!,
  );
}

async function closedPeriodWithAccrual(
  run: ReturnType<typeof workspace>["run"],
): Promise<{ id: string; accrualNumber: string }> {
  const id = await startedPeriod(run);
  await run("opening", "set", id, "現金=100000", "元入金=100000");
  const accrual = await run(
    "entries",
    "add",
    id,
    "--date",
    "2026-12-31",
    "--debit",
    "通信費",
    "--credit",
    "未払金",
    "--amount",
    "5000",
    "--description",
    "12月分の通信費",
    "--json",
  );
  await run("closing", "pre", id, "--yes");
  await run("closing", "final", id, "--yes");
  await run("periods", "receive", id);
  return {
    id,
    accrualNumber: (JSON.parse(accrual.stdout) as { id: string }).id,
  };
}

describe("openkk cli", () => {
  it("creates the book file with init and is idempotent", async () => {
    const { cwd, run } = workspace();

    const first = await run("init");
    const second = await run("init");

    expect(first.code).toBe(0);
    expect(first.stdout).toContain("帳簿ファイルを作りました");
    expect(fs.existsSync(path.join(cwd, DEFAULT_CLI_FILE))).toBe(true);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("作成済み");
  });

  it("refuses extra arguments to init, and tells a missing folder from one it cannot write to", async () => {
    const { cwd, run } = workspace();
    fs.mkdirSync(path.join(cwd, "read-only"));
    fs.chmodSync(path.join(cwd, "read-only"), 0o555);

    const extra = await run("init", "extra");
    const readOnly = await run("--file", "read-only/book.openkk", "init");
    const missing = await run("--file", "missing/book.openkk", "init");
    fs.chmodSync(path.join(cwd, "read-only"), 0o755);

    expect(extra.code).not.toBe(0);
    expect(extra.stderr).toContain("余分な引数があります: extra");
    expect(fs.existsSync(path.join(cwd, DEFAULT_CLI_FILE))).toBe(false);
    expect(readOnly.stderr).toContain("フォルダに書き込めるか確かめてください");
    expect(missing.stderr).toContain("フォルダがありません");
  });

  it("refuses to open a missing book file outside init", async () => {
    const { cwd, run } = workspace();

    const result = await run("periods", "list");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("openkk init");
    expect(result.stderr).not.toContain("使い方");
    expect(fs.existsSync(path.join(cwd, DEFAULT_CLI_FILE))).toBe(false);
  });

  it("refuses a command it does not know, a missing argument and an option the command does not use, before it opens the book", async () => {
    const { cwd, run } = workspace();

    const unknown = await run("periods", "foo");
    const missing = await run("entries", "add");
    const unused = await run("periods", "list", "--out", "list.txt");
    const notForReports = await run("report", "fp-1", "fs", "--format", "pdf");

    for (const result of [unknown, missing, unused, notForReports]) {
      expect(result.code).toBe(2);
    }
    expect(unknown.stderr).toContain("periods foo というコマンドはありません");
    expect(missing.stderr).toContain("会計期間の ID を指定してください");
    expect(unused.stderr).toContain("--out は periods list では使えません");
    expect(notForReports.stderr).toContain("--format は report では使えません");
    expect(fs.existsSync(path.join(cwd, DEFAULT_CLI_FILE))).toBe(false);
    expect(fs.existsSync(path.join(cwd, "list.txt"))).toBe(false);
  });

  it("leaves a book unchanged when a command only reads it, even one of an earlier version", async () => {
    const { cwd, run } = workspace();
    const bookPath = path.join(cwd, "old.openkk");
    fs.copyFileSync(
      new URL(
        "../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
        import.meta.url,
      ),
      bookPath,
    );
    const before = fs.readFileSync(bookPath);

    const listed = await run("--file", "old.openkk", "periods", "list");
    const nextInAnotherFile = await run(
      "--file",
      "old.openkk",
      "--user",
      "openkk-original-user",
      "periods",
      "next",
      "fp_54d0dbdd-0de6-4ea3-9cfe-4cf4f7ea8a15",
      "--out",
      "next.openkk",
    );

    expect(listed.code).toBe(0);
    expect(listed.stdout).not.toBe("");
    expect(nextInAnotherFile.code).toBe(0);
    expect(fs.existsSync(path.join(cwd, "next.openkk"))).toBe(true);
    expect(fs.readFileSync(bookPath).equals(before)).toBe(true);
  });

  it("refuses a command missing what it needs before it opens the book, so a book of an earlier version is not moved to the current form for nothing", async () => {
    const { cwd, run } = workspace();
    const bookPath = path.join(cwd, "old.openkk");
    fs.copyFileSync(
      new URL(
        "../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
        import.meta.url,
      ),
      bookPath,
    );
    const before = fs.readFileSync(bookPath);

    const created = await run(
      "--file",
      "old.openkk",
      "periods",
      "create",
      "--name",
      "x",
    );
    const misused = [
      await run("--file", "none.openkk", "report", "P", "xyz"),
      await run(
        "--file",
        "none.openkk",
        "entries",
        "export",
        "P",
        "--format",
        "xml",
      ),
      await run(
        "--file",
        "none.openkk",
        "opening",
        "carry",
        "P",
        "--from",
        "x",
        "--items",
        "foo",
      ),
      await run(
        "--file",
        "none.openkk",
        "entries",
        "add",
        "P",
        "--date",
        "2026-01-01",
      ),
    ];

    expect(created.code).toBe(2);
    expect(created.stderr).toContain(
      "periods create には --name と --start と --end が要ります",
    );
    expect(fs.readFileSync(bookPath).equals(before)).toBe(true);
    for (const result of misused) {
      expect(result.code).toBe(2);
      expect(result.stderr).not.toContain("帳簿ファイルがありません");
    }
  });

  it("tells a period whose data an earlier version deleted as such, and shows no opening of it", async () => {
    const { cwd, run } = workspace();
    fs.copyFileSync(
      new URL(
        "../../../test/legacy-fixtures/v26.3.1/openkk.sqlite3",
        import.meta.url,
      ),
      path.join(cwd, "old.openkk"),
    );
    const purgedId = "fp_8cdc4652-f6d5-4f71-a7d3-fc5c6bef01f8";

    const listed = await run("--file", "old.openkk", "periods", "list");
    const shown = await run(
      "--file",
      "old.openkk",
      "periods",
      "show",
      purgedId,
    );
    const opening = await run(
      "--file",
      "old.openkk",
      "opening",
      "show",
      purgedId,
    );
    const openingJson = await run(
      "--file",
      "old.openkk",
      "opening",
      "show",
      purgedId,
      "--json",
    );

    expect(
      listed.stdout.split("\n").find((line) => line.startsWith(purgedId)),
    ).toBe(`${purgedId}  2021-01-01..2021-12-31  データ削除済み  2021年分`);
    expect(shown.stdout).toBe(
      `ID: ${purgedId}\n名称: 2021年分\n期間: 2021-01-01..2021-12-31\n状態: データ削除済み\n`,
    );
    for (const refused of [opening, openingJson]) {
      expect(refused.code).toBe(1);
      expect(refused.stdout).toBe("");
      expect(refused.stderr).toBe(
        "エラー: この会計期間のデータは、ここには残っていません\n",
      );
    }
  });

  it("does not turn an empty file named as the carryover source into a book", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(path.join(cwd, "empty.openkk"), "");

    const carried = await run("opening", "carry", id, "--from", "empty.openkk");

    expect(carried.code).toBe(1);
    expect(carried.stderr).toContain(
      "このファイルはオープン会計の帳簿ではありません",
    );
    expect(fs.readFileSync(path.join(cwd, "empty.openkk")).byteLength).toBe(0);
  });

  it("says a folder named as the carryover source is a folder, not a broken book", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.mkdirSync(path.join(cwd, "a-folder"));

    const carried = await run("opening", "carry", id, "--from", "a-folder");

    expect(carried.code).toBe(1);
    expect(carried.stderr).toBe(
      `エラー: 帳簿ファイルの場所にフォルダが指定されています: ${path.join(cwd, "a-folder")}\n`,
    );
  });

  it("shows the text of a book on a terminal without letting it act as terminal commands or make up rows", async () => {
    const { run, terminal } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-06-01",
      "--debit",
      "通信費",
      "--credit",
      "普通預金",
      "--amount",
      "1000",
      "--description",
      "回線\u001b]0;title\u0007\n2026-12-31  偽の行",
    );
    terminal.stdout = true;

    const listed = await run("entries", "list", id);
    const exported = await run("entries", "export", id);

    expect(listed.stdout).not.toContain("\u001b");
    expect(listed.stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(listed.stdout).toContain("\\u000a2026-12-31  偽の行");
    expect(exported.stdout).not.toContain("\u001b");
    expect(exported.stdout).not.toContain("\u0007");
    expect(exported.stdout).toContain("\\u001b");
  });

  it("checks dates, names and the phase before it changes anything", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const badMonth = await run(
      "periods",
      "create",
      "--name",
      "2027年分",
      "--start",
      "2027-13-01",
      "--end",
      "2027-12-31",
    );
    const backwards = await run(
      "periods",
      "create",
      "--name",
      "2027年分",
      "--start",
      "2027-12-31",
      "--end",
      "2027-01-01",
    );
    const emptyName = await run(
      "periods",
      "create",
      "--name",
      " ",
      "--start",
      "2027-01-01",
      "--end",
      "2027-12-31",
    );
    const noSuchDay = await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-02-30",
      "--debit",
      "通信費",
      "--credit",
      "普通預金",
      "--amount",
      "100",
      "--description",
      "回線",
    );
    const receivedTooEarly = await run("periods", "receive", id);

    expect(badMonth.code).toBe(2);
    expect(badMonth.stderr).toContain("期間の日付を正しく入力してください");
    expect(backwards.code).toBe(2);
    expect(backwards.stderr).toContain(
      "期間の開始日は終了日以前にしてください",
    );
    expect(emptyName.code).toBe(2);
    expect(emptyName.stderr).toContain(
      "--name に会計期間の名称を入れてください",
    );
    expect(noSuchDay.code).toBe(2);
    expect(noSuchDay.stderr).toContain(
      "--date は YYYY-MM-DD で指定してください",
    );
    expect(receivedTooEarly.code).toBe(1);
    expect(receivedTooEarly.stderr).toContain(
      "書類の受け取りは本締めのあとに記録できます",
    );
    expect(
      (await run("periods", "list")).stdout.trim().split("\n"),
    ).toHaveLength(1);
  });

  it("gives a carryover command that works as written in a book with several periods", async () => {
    const { run } = workspace();
    await run("init");
    await run(
      "periods",
      "create",
      "--name",
      "2025年分",
      "--start",
      "2025-01-01",
      "--end",
      "2025-12-31",
    );
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    const note = await run("periods", "next", id, "--out", "2027.openkk");
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);
    const command = /openkk (--file .*)で引き継げます/.exec(note.stdout)?.[1];
    expect(command).toBeDefined();

    const carried = await run(...shellWords(command!));

    expect(carried.code).toBe(0);
    expect(carried.stdout).toContain("引き継ぎました");
  });

  it("writes no new file through a symbolic link that points to a place with no file yet", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const elsewhere = path.join(cwd, "elsewhere");
    fs.mkdirSync(elsewhere);
    const linkTo = (name: string) => {
      fs.symlinkSync(path.join(elsewhere, name), path.join(cwd, name));
    };
    linkTo("next.openkk");
    linkTo("export.openkk");
    linkTo("entries.csv");

    const next = await run("periods", "next", id, "--out", "next.openkk");
    const exported = await run(
      "periods",
      "export",
      id,
      "--out",
      "export.openkk",
    );
    const entries = await run("entries", "export", id, "--out", "entries.csv");

    for (const result of [next, exported, entries]) {
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^エラー: すでにファイルがあります: /);
    }
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(
      fs.readdirSync(cwd).filter((name) => name.includes(".unfinished")),
    ).toEqual([]);
    expect(fs.lstatSync(path.join(cwd, "next.openkk")).isSymbolicLink()).toBe(
      true,
    );
  });

  it("reads the book at one moment while it exports a period, so a write of another process waits instead of mixing in", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-03-01",
      "--debit",
      "消耗品費",
      "--credit",
      "現金",
      "--amount",
      "100",
      "--description",
      "ペン",
    );
    const prepare = DatabaseSync.prototype.prepare;
    let writerRefused: boolean | null = null;
    const writeMeanwhile = vi
      .spyOn(DatabaseSync.prototype, "prepare")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (writerRefused == null && /FROM entries/i.test(sql)) {
          const writer = new DatabaseSync(path.join(cwd, DEFAULT_CLI_FILE), {
            timeout: 0,
          });
          try {
            writer.exec("DELETE FROM entry_lines");
            writerRefused = false;
          } catch {
            writerRefused = true;
          } finally {
            writer.close();
          }
        }
        return prepare.call(this, sql);
      });

    let exported;
    try {
      exported = await run("periods", "export", id, "--out", "2026.openkk");
    } finally {
      writeMeanwhile.mockRestore();
    }

    expect(exported.code).toBe(0);
    expect(writerRefused).toBe(true);
    expect(
      (await run("--file", "2026.openkk", "entries", "list", id)).stdout,
    ).toContain("ペン");
  });

  it("tells that the next period's file is made only once the file is at its name", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const renameRefused = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("EACCES: permission denied, rename"), {
        code: "EACCES",
      });
    });

    let results;
    try {
      results = [
        await run("periods", "next", id, "--out", "2027.openkk"),
        await run("periods", "next", id, "--out", "2027.openkk", "--json"),
      ];
    } finally {
      renameRefused.mockRestore();
    }

    for (const result of results) {
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toMatch(/^エラー: /);
    }
    expect(fs.existsSync(path.join(cwd, "2027.openkk"))).toBe(false);
  });

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)(
    "removes the book file it was making when %s stops it",
    async (signal, exitCode) => {
      const { cwd, run } = workspace();
      const id = await startedPeriod(run);
      let exitedWith: number | null = null;
      const exited = vi.spyOn(process, "exit").mockImplementation((code) => {
        exitedWith = Number(code);
        throw new Error("exited");
      });
      const stoppedBeforePlacing = vi
        .spyOn(fs, "renameSync")
        .mockImplementation(() => {
          process.emit(signal, signal);
        });

      try {
        await run("periods", "export", id, "--out", "2026.openkk");
      } finally {
        stoppedBeforePlacing.mockRestore();
        exited.mockRestore();
      }

      expect(exitedWith).toBe(exitCode);
      expect(
        fs.readdirSync(cwd).filter((name) => name.startsWith("2026.openkk")),
      ).toEqual([]);
    },
  );

  it("leaves no empty file at the name when making a new book file fails", async () => {
    const { cwd, run } = workspace();
    const exec = DatabaseSync.prototype.exec;
    const diskFull = vi
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql === "COMMIT") {
          throw Object.assign(new Error("database or disk is full"), {
            errcode: 13,
          });
        }
        return exec.call(this, sql);
      });

    let failed;
    try {
      failed = await run("init");
    } finally {
      diskFull.mockRestore();
    }

    expect(failed.code).toBe(1);
    expect(fs.readdirSync(cwd)).toEqual([]);
    expect((await run("init")).code).toBe(0);
  });

  it("keeps the link and removes the empty file it made at the link's target when making a new book file through a link fails", async () => {
    const { cwd, run } = workspace();
    fs.mkdirSync(path.join(cwd, "real"));
    fs.symlinkSync(
      path.join("real", "book.openkk"),
      path.join(cwd, "link.openkk"),
    );
    const exec = DatabaseSync.prototype.exec;
    const diskFull = vi
      .spyOn(DatabaseSync.prototype, "exec")
      .mockImplementation(function (this: DatabaseSync, sql: string) {
        if (sql === "COMMIT") {
          throw Object.assign(new Error("database or disk is full"), {
            errcode: 13,
          });
        }
        return exec.call(this, sql);
      });

    let failed;
    try {
      failed = await run("--file", "link.openkk", "init");
    } finally {
      diskFull.mockRestore();
    }

    expect(failed.code).toBe(1);
    expect(fs.lstatSync(path.join(cwd, "link.openkk")).isSymbolicLink()).toBe(
      true,
    );
    expect(fs.readdirSync(path.join(cwd, "real"))).toEqual([]);
    expect((await run("--file", "link.openkk", "init")).code).toBe(0);
    expect(fs.lstatSync(path.join(cwd, "link.openkk")).isSymbolicLink()).toBe(
      true,
    );
    expect(
      fs.statSync(path.join(cwd, "real", "book.openkk")).size,
    ).toBeGreaterThan(0);
  });

  it("removes only the link left at the working name, not the file it points to, and still writes the book", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.mkdirSync(path.join(cwd, "keep"));
    fs.writeFileSync(path.join(cwd, "keep", "precious.openkk"), "precious");
    fs.symlinkSync(
      path.join("keep", "precious.openkk"),
      path.join(cwd, "2026.openkk.unfinished"),
    );

    const exported = await run("periods", "export", id, "--out", "2026.openkk");

    expect(exported.code).toBe(0);
    expect(
      fs.readFileSync(path.join(cwd, "keep", "precious.openkk"), "utf8"),
    ).toBe("precious");
    expect(fs.existsSync(path.join(cwd, "2026.openkk"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, "2026.openkk.unfinished"))).toBe(false);
  });

  it("puts a new book file at its name only when it is whole, and leaves no working file", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(path.join(cwd, "2027.openkk.unfinished"), "left over");
    fs.writeFileSync(
      path.join(cwd, "2027.openkk.unfinished-journal"),
      "left over",
    );

    const next = await run("periods", "next", id, "--out", "2027.openkk");
    const exported = await run("periods", "export", id, "--out", "2026.openkk");

    expect(next.code).toBe(0);
    expect(exported.code).toBe(0);
    expect(
      fs.readdirSync(cwd).filter((name) => name.includes(".unfinished")),
    ).toEqual([]);
    expect(
      (await run("--file", "2027.openkk", "periods", "list")).stdout,
    ).toContain("2027年分");
    expect(
      (await run("--file", "2026.openkk", "periods", "list")).stdout,
    ).toContain(id);
  });

  it("lists the rows it cannot read below the error, one row a line, with what a cell holds kept on its line", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(
      path.join(cwd, "bad.csv"),
      [
        "日付,借方科目,借方金額,貸方科目,貸方金額,摘要,取引先,税区分,事業区分,事業割合,仕訳番号",
        '"2026-02-30\n2026-12-31  偽の行\u001b[2J",通信費,1000,普通預金,1000,回線,,,,,',
        "2026-03-01,通信費,abc,普通預金,1000,回線,,,,,",
      ].join("\n"),
    );

    const imported = await run("entries", "import", id, "bad.csv", "--yes");

    expect(imported.code).toBe(1);
    const lines = imported.stderr.trimEnd().split("\n");
    expect(lines[0]).toBe(
      "エラー: 取り込めない行があります。CSV を直してから、もう一度取り込んでください。",
    );
    expect(lines.slice(1).every((line) => /^  \d+ 行目: /.test(line))).toBe(
      true,
    );
    expect(lines.length).toBeGreaterThan(1);
    expect(imported.stderr).not.toContain("\u001b");
    expect(imported.stderr).toContain("\\u000a2026-12-31  偽の行");
  });

  it("makes a book in an empty file only with init, and leaves the file as it was for any other command", async () => {
    const { cwd, run } = workspace();
    const bookPath = path.join(cwd, DEFAULT_CLI_FILE);
    fs.writeFileSync(bookPath, "");

    const written = await run("opening", "set", "fp-x", "現金=1", "元入金=1");
    const listed = await run("periods", "list");

    expect(written.code).toBe(1);
    expect(written.stderr).toBe(
      "エラー: このファイルはオープン会計の帳簿ではありません\n",
    );
    expect(listed.code).toBe(1);
    expect(fs.statSync(bookPath).size).toBe(0);

    const init = await run("init");
    const listedAfterInit = await run("periods", "list");

    expect(init.code).toBe(0);
    expect(listedAfterInit.stdout).toBe("会計期間はまだありません\n");
  });

  it("tells, in its own options, how to carry only the balances when a fixed asset was sold in the period", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    const next = await run(
      "periods",
      "next",
      id,
      "--out",
      "2027.openkk",
      "--json",
    );
    const nextId = (JSON.parse(next.stdout) as { fiscalPeriod: { id: string } })
      .fiscalPeriod.id;
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);
    const nextBook = await openCliBook(
      path.join(cwd, "2027.openkk"),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    await nextBook.backend.fiscalPeriods.start(nextId);
    const desk = await nextBook.backend.fixedAssets.create(nextId, {
      name: "前の年に買って手で入れた机",
      acquisitionDate: "2026-06-01",
      acquisitionCost: 150000,
      acquisitionPaidFrom: null,
      usefulLife: 8,
      depreciationMethod: "straight_line",
      openingBookValue: 139_063,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    await nextBook.backend.fixedAssets.patch(nextId, desk.id, {
      status: "sold",
      disposalDate: "2027-03-01",
      disposalPrice: 50000,
      disposalProceedsTo: "cash",
    });
    nextBook.close();

    const carried = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      nextId,
      "--from",
      DEFAULT_CLI_FILE,
      "--items",
      "bs,fixed-assets",
      "--yes",
    );
    const balancesOnly = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      nextId,
      "--from",
      DEFAULT_CLI_FILE,
      "--items",
      "bs",
      "--yes",
    );

    expect(carried.code).toBe(1);
    expect(carried.stderr).toContain(
      "その記録を取り消すか、--items bs で期首のBSだけを引き継いでください",
    );
    expect(carried.stderr).not.toContain("項目から外して");
    expect(balancesOnly.code).toBe(0);
  });

  it("gives a carryover command that keeps the --user it was run with", async () => {
    const { run } = workspace();
    const asUser = (...argv: string[]) => run("--user", "user b", ...argv);
    await asUser("init");
    const created = await asUser(
      "periods",
      "create",
      "--name",
      "2026年分",
      "--start",
      "2026-01-01",
      "--end",
      "2026-12-31",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;
    await asUser("periods", "start", id);
    await asUser("opening", "set", id, "現金=100000", "元入金=100000");
    const note = await asUser("periods", "next", id, "--out", "2027.openkk");
    await asUser("closing", "pre", id, "--yes");
    await asUser("closing", "final", id, "--yes");
    await asUser("periods", "receive", id);
    const command = /openkk (--file .*)で引き継げます/.exec(note.stdout)?.[1];
    expect(command).toContain("--user 'user b'");

    const carried = await run(...shellWords(command!));

    expect(carried.code).toBe(0);
    expect(carried.stdout).toContain("引き継ぎました");
  });

  it("prints the version of the package, and names the part of an output path that is not a folder", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(path.join(cwd, "notes.txt"), "not a folder");
    const packageVersion = (
      JSON.parse(
        fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
      ) as { version: string }
    ).version;

    const version = await run("--version");
    const throughAFile = await run(
      "entries",
      "export",
      id,
      "--out",
      "notes.txt/entries.csv",
    );

    expect(version.code).toBe(0);
    expect(version.stdout).toBe(`${packageVersion}\n`);
    expect(throughAFile.code).toBe(1);
    expect(throughAFile.stderr).toBe(
      `エラー: パスの途中にフォルダでないファイルがあります: ${path.join(cwd, "notes.txt/entries.csv")}\n`,
    );
  });

  it("refuses an empty --user before it writes anything", async () => {
    const { cwd, run } = workspace();
    await run("init");
    const before = fs.readFileSync(path.join(cwd, DEFAULT_CLI_FILE));

    const result = await run(
      "periods",
      "create",
      "--user",
      " ",
      "--name",
      "2026年分",
      "--start",
      "2026-01-01",
      "--end",
      "2026-12-31",
    );

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("--user には空でない ID を入れてください");
    expect(
      fs.readFileSync(path.join(cwd, DEFAULT_CLI_FILE)).equals(before),
    ).toBe(true);
  });

  it("creates, starts, and lists fiscal periods across separate runs", async () => {
    const { run } = workspace();
    await run("init");

    const created = await run(
      "periods",
      "create",
      "--name",
      "2026年分",
      "--start",
      "2026-01-01",
      "--end",
      "2026-12-31",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;
    const started = await run("periods", "start", id);
    const listed = await run("periods", "list");
    const shown = await run("periods", "show", id, "--json");

    expect(created.code).toBe(0);
    expect(started.stdout).toContain("記帳中");
    expect(listed.stdout).toContain(
      `${id}  2026-01-01..2026-12-31  記帳中  2026年分`,
    );
    expect(JSON.parse(shown.stdout)).toMatchObject({
      id,
      name: "2026年分",
      phase: "journalizing",
    });
  });

  it("fixes the name and dates of a period not started yet, and deletes a period only with --yes", async () => {
    const { run } = workspace();
    await run("init");
    const created = await run(
      "periods",
      "create",
      "--name",
      "2062年分",
      "--start",
      "2026-01-01",
      "--end",
      "2026-12-31",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;

    const nothingToFix = await run("periods", "update", id);
    const renamed = await run("periods", "update", id, "--name", "2026年分");
    const tooLong = await run("periods", "update", id, "--end", "2027-06-30");
    const moved = await run(
      "periods",
      "update",
      id,
      "--start",
      "2026-04-01",
      "--end",
      "2027-03-31",
    );
    await run("periods", "start", id);
    const afterStart = await run("periods", "update", id, "--name", "別の名前");
    const withoutYes = await run("periods", "delete", id);
    const listedBeforeDeleting = await run("periods", "list");
    const deleted = await run("periods", "delete", id, "--yes");
    const listedAfterDeleting = await run("periods", "list");

    expect(nothingToFix.code).toBe(2);
    expect(nothingToFix.stderr).toContain("--name・--start・--end のどれか");
    expect(renamed.code).toBe(0);
    expect(renamed.stdout).toBe(
      `直しました: ${id}  2026-01-01..2026-12-31  開始前  2026年分\n`,
    );
    expect(tooLong.code).toBe(2);
    expect(tooLong.stderr).toContain("期間は 1 年以内にしてください");
    expect(moved.stdout).toBe(
      `直しました: ${id}  2026-04-01..2027-03-31  開始前  2026年分\n`,
    );
    expect(afterStart.code).toBe(1);
    expect(afterStart.stderr).toBe(
      "エラー: 名前と日付を直せるのは、開始する前の会計期間だけです\n",
    );
    expect(withoutYes.code).toBe(1);
    expect(withoutYes.stderr).toBe(
      "エラー: 「2026年分」のデータを消します (戻せません)。消すときは --yes を付けてください。\n",
    );
    expect(listedBeforeDeleting.stdout).toContain(id);
    expect(deleted.stdout).toBe(
      `消しました: ${id}  2026-04-01..2027-03-31  記帳中  2026年分\n`,
    );
    expect(listedAfterDeleting.stdout).toBe("会計期間はまだありません\n");
  });

  it("reports backend validation errors in the user's language", async () => {
    const { run } = workspace();
    await run("init");
    const create = (start: string, end: string) =>
      run(
        "periods",
        "create",
        "--name",
        "期間",
        "--start",
        start,
        "--end",
        end,
      );
    await create("2026-01-01", "2026-12-31");

    const overlapping = await create("2026-06-01", "2027-05-31");

    expect(overlapping.code).toBe(1);
    expect(overlapping.stderr).toMatch(/^エラー: /);
    expect(overlapping.stderr).not.toContain("Error");
  });

  it("reads the book file location from --file or the environment", async () => {
    const { cwd, env, run } = workspace();
    env.set(CLI_FILE_ENV, "from-env.sqlite3");

    await run("init");
    await run("--file", "from-flag.sqlite3", "init");

    expect(fs.existsSync(path.join(cwd, "from-env.sqlite3"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, "from-flag.sqlite3"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, DEFAULT_CLI_FILE))).toBe(false);
  });

  it("takes an account by the name the CSV gives it, and asks for that name when one name is shared", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    const add = (debit: string, credit: string) =>
      run(
        "entries",
        "add",
        id,
        "--date",
        "2026-04-01",
        "--debit",
        debit,
        "--credit",
        credit,
        "--amount",
        "1000",
        "--description",
        `${debit} / ${credit}`,
        "--json",
      );

    const costOfSales = await add("通信費（売上原価）", "普通預金");
    const expense = await add("通信費", "普通預金");
    const shared = await add("普通預金", "貸倒引当金");
    const named = await add("普通預金", "貸倒引当金（固定資産）");
    const listed = await run("entries", "export", id, "--format", "csv");

    expect(costOfSales.code).toBe(0);
    expect(expense.code).toBe(0);
    expect(shared.code).toBe(1);
    expect(shared.stderr).toContain("「貸倒引当金（流動資産）」");
    expect(shared.stderr).toContain("「貸倒引当金（固定資産）」");
    expect(named.code).toBe(0);
    expect(listed.stdout).toContain("通信費（売上原価）");
    expect(listed.stdout).toContain(",通信費,");
    expect(listed.stdout).toContain("貸倒引当金（固定資産）");
  });

  it("refuses an empty book file path and a folder as the book file before opening anything", async () => {
    const { cwd, env, run } = workspace();
    fs.mkdirSync(path.join(cwd, "books"));

    const emptyOption = await run("--file", "", "periods", "list");
    env.set(CLI_FILE_ENV, "");
    const emptyEnvironment = await run("periods", "list");
    env.delete(CLI_FILE_ENV);
    const folder = await run("--file", "books", "periods", "list");

    expect(emptyOption.code).toBe(2);
    expect(emptyOption.stderr).toContain("空でない帳簿ファイルのパス");
    expect(emptyEnvironment.code).toBe(2);
    expect(folder.code).toBe(2);
    expect(folder.stderr).toContain("フォルダが指定されています");
    expect(fs.readdirSync(cwd)).toEqual(["books"]);
  });

  it("adds, lists, exports, and re-imports entries", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);

    const added = await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-04-01",
      "--debit",
      "消耗品費",
      "--credit",
      "普通預金",
      "--amount",
      "12,000",
      "--description",
      "プリンタのインク",
      "--business-rate",
      "80",
    );
    const listed = await run("entries", "list", id);
    const exportedCsv = await run(
      "entries",
      "export",
      id,
      "--out",
      "journal.csv",
    );
    const exportedJson = await run("entries", "export", id, "--format", "json");
    const reimported = await run("entries", "import", id, "journal.csv");
    const csvPath = path.join(cwd, "journal.csv");
    fs.writeFileSync(
      csvPath,
      fs
        .readFileSync(csvPath, "utf8")
        .replaceAll(",12000,", ",15000,")
        .concat("2026-04-02,消耗品費,500,現金,500,切手,,課税10%,第5種,,\n"),
    );
    const unconfirmed = await run("entries", "import", id, "journal.csv");
    const unconfirmedJson = await run(
      "entries",
      "import",
      id,
      "journal.csv",
      "--json",
    );
    const replaced = await run("entries", "import", id, "journal.csv", "--yes");
    const relisted = await run("entries", "list", id);

    expect(added.code).toBe(0);
    expect(listed.stdout).toContain(
      "2026-04-01  借 消耗品費 12,000 / 貸 普通預金 12,000  プリンタのインク",
    );
    expect(exportedCsv.stdout).toContain("1 件");
    expect(
      fs
        .readFileSync(path.join(cwd, "journal.csv"), "utf8")
        .startsWith("\uFEFF"),
    ).toBe(true);
    expect(JSON.parse(exportedJson.stdout)).toMatchObject({
      schema: "openkk-journal-v1",
      entries: [{ description: "プリンタのインク", businessRateRatio: 0.8 }],
    });
    expect(reimported.stdout).toContain("CSV は今の仕訳と同じです");
    expect(unconfirmed.code).toBe(0);
    expect(unconfirmed.stderr).toBe("");
    expect(unconfirmed.stdout).toContain(
      "追加 1 件・変更 1 件・削除 0 件 (そのまま 0 件)",
    );
    expect(unconfirmed.stdout).toContain("まだ上書きしていません");
    expect(unconfirmed.stdout).toContain(
      "未知の事業区分があります。カスタム値(第5種)として取り込みます。",
    );
    expect(JSON.parse(unconfirmedJson.stdout)).toEqual({
      applied: false,
      needsYes: true,
      added: 1,
      changed: 1,
      removed: 0,
      unchanged: 0,
      unknownTaxCategories: [],
      unknownBusinessCategories: ["第5種"],
    });
    expect(replaced.stdout).toContain(
      "上書きしました。追加 1 件・変更 1 件・削除 0 件 (そのまま 0 件)",
    );
    expect(relisted.stdout).toContain(
      "2026-04-01  借 消耗品費 15,000 / 貸 普通預金 15,000  プリンタのインク",
    );
    expect(relisted.stdout).toContain(
      "2026-04-02  借 消耗品費 500 / 貸 現金 500  切手",
    );
  });

  it("adds entries from a CSV in the previous format without replacing", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-04-01",
      "--debit",
      "消耗品費",
      "--credit",
      "普通預金",
      "--amount",
      "1000",
      "--description",
      "あとで入力した仕訳",
    );
    fs.writeFileSync(
      path.join(cwd, "old.csv"),
      [
        "localId,date,debit,debitType,debitAmount,credit,creditType,creditAmount,description,businessRate",
        "old-1,2026-03-01,通信費,expense,8000,普通預金,asset,8000,以前の CSV の仕訳,100",
      ].join("\n"),
    );

    const imported = await run("entries", "import", id, "old.csv");
    const listed = await run("entries", "list", id);

    expect(imported.stdout).toContain(
      "以前の形式の CSV なので、追加だけで取り込みました (1 件)",
    );
    expect(listed.stdout).toContain("以前の CSV の仕訳");
    expect(listed.stdout).toContain("あとで入力した仕訳");
  });

  it("asks before adding the rows of a CSV without entry numbers, so the same file is not added twice by mistake", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(
      path.join(cwd, "bank.csv"),
      [
        "日付,借方科目,借方金額,貸方科目,貸方金額,摘要",
        "2026-04-01,消耗品費,1000,普通預金,1000,明細の 1 行目",
        "2026-04-02,消耗品費,2000,普通預金,2000,明細の 2 行目",
      ].join("\n"),
    );

    const asked = await run("entries", "import", id, "bank.csv");
    const listedBefore = await run("entries", "list", id, "--json");
    const added = await run("entries", "import", id, "bank.csv", "--yes");
    const listedAfter = await run("entries", "list", id, "--json");

    expect(asked.code).toBe(0);
    expect(asked.stdout).toContain("まだ追加していません");
    expect(asked.stdout).toContain("2 件");
    expect(asked.stdout).not.toContain("重複");
    expect(JSON.parse(listedBefore.stdout)).toEqual([]);
    expect(added.code).toBe(0);
    expect(added.stdout).toContain(
      "仕訳番号の列がないので、追加だけで取り込みました (2 件)",
    );
    expect(JSON.parse(listedAfter.stdout)).toHaveLength(2);

    const askedAgain = await run("entries", "import", id, "bank.csv");
    const askedAgainAsJson = await run(
      "entries",
      "import",
      id,
      "bank.csv",
      "--json",
    );
    expect(askedAgain.stdout).toContain("重複の可能性があります (2 件)");
    expect(JSON.parse(askedAgainAsJson.stdout)).toEqual({
      applied: false,
      needsYes: true,
      added: 2,
      possibleDuplicates: 2,
      unknownTaxCategories: [],
      unknownBusinessCategories: [],
    });
  });

  it("refuses a journal CSV with rows it cannot read", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    fs.writeFileSync(
      path.join(cwd, "bad.csv"),
      "日付,借方科目,借方金額,貸方科目,貸方金額,摘要\n2026-04-01,消耗品,100,現金,100,ペン\n",
    );

    const result = await run("entries", "import", id, "bad.csv", "--yes");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "2 行目: 借方: 勘定科目「消耗品」が見つかりません",
    );
  });

  it("imports a JSON journal into another period", async () => {
    const { cwd, run } = workspace();
    const source = await startedPeriod(run);
    await run(
      "entries",
      "add",
      source,
      "--date",
      "2026-05-10",
      "--debit",
      "普通預金",
      "--credit",
      "売上",
      "--amount",
      "50000",
      "--description",
      "報酬の入金",
    );
    await run(
      "entries",
      "export",
      source,
      "--format",
      "json",
      "--out",
      "j.json",
    );
    const json = JSON.parse(
      fs.readFileSync(path.join(cwd, "j.json"), "utf8"),
    ) as {
      entries: Array<{ date: string }>;
    };
    for (const entry of json.entries) entry.date = "2027-05-10";
    fs.writeFileSync(path.join(cwd, "j.json"), JSON.stringify(json));
    const target = await startedPeriod(run, "2027");

    const imported = await run("entries", "import", target, "j.json", "--json");
    const listed = await run("entries", "list", target, "--json");
    const importedAgain = await run(
      "entries",
      "import",
      target,
      "j.json",
      "--json",
    );

    expect(JSON.parse(imported.stdout)).toEqual({
      applied: true,
      needsYes: false,
      added: 1,
      skipped: 0,
    });
    expect(JSON.parse(importedAgain.stdout)).toEqual({
      applied: false,
      needsYes: false,
      added: 0,
      skipped: 1,
    });
    expect(JSON.parse(listed.stdout)).toMatchObject([
      {
        date: "2027-05-10",
        lines: [{ accountName: "普通預金" }, { accountName: "売上" }],
      },
    ]);

    const again = await run("entries", "import", target, "j.json");
    expect(again.code).toBe(0);
    expect(again.stdout).toContain(
      "取り込みました (0 件。同じ仕訳 1 件は飛ばしました)",
    );
    expect(
      JSON.parse((await run("entries", "list", target, "--json")).stdout),
    ).toHaveLength(1);
  });

  it("asks before taking in rows whose tax category is not in the list, as the screen does", async () => {
    const { cwd, run } = workspace();
    const source = await startedPeriod(run);
    await run(
      "entries",
      "add",
      source,
      "--date",
      "2026-05-10",
      "--debit",
      "普通預金",
      "--credit",
      "売上",
      "--amount",
      "50000",
      "--description",
      "報酬の入金",
    );
    await run(
      "entries",
      "export",
      source,
      "--format",
      "json",
      "--out",
      "j.json",
    );
    const json = JSON.parse(
      fs.readFileSync(path.join(cwd, "j.json"), "utf8"),
    ) as {
      entries: Array<{
        date: string;
        taxCategory: string;
        lines: Array<{
          taxCategoryId: string | null;
          taxCategoryName: string | null;
        }>;
      }>;
    };
    for (const entry of json.entries) {
      entry.date = "2027-05-10";
      entry.taxCategory = "海外の税";
      for (const line of entry.lines) {
        line.taxCategoryId = "海外の税";
        line.taxCategoryName = "海外の税";
      }
    }
    fs.writeFileSync(path.join(cwd, "j.json"), JSON.stringify(json));
    const target = await startedPeriod(run, "2027");

    const asked = await run("entries", "import", target, "j.json");
    const askedAsJson = await run(
      "entries",
      "import",
      target,
      "j.json",
      "--json",
    );
    const taken = await run("entries", "import", target, "j.json", "--yes");

    expect(asked.code).toBe(0);
    expect(asked.stdout).toContain(
      "未知の税区分があります。カスタム値(海外の税)として取り込みます。",
    );
    expect(JSON.parse(askedAsJson.stdout)).toMatchObject({
      applied: false,
      added: 1,
      unknownTaxCategories: ["海外の税"],
    });
    expect(taken.stdout).toContain("取り込みました (1 件)");

    const again = await run("entries", "import", target, "j.json");
    expect(again.stdout).not.toContain("未知の税区分");
    expect(again.stdout).toContain(
      "取り込みました (0 件。同じ仕訳 1 件は飛ばしました)",
    );
  });

  it("rejects malformed entry input before writing", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    const add = (...extra: string[]) =>
      run(
        "entries",
        "add",
        id,
        "--date",
        "2026-04-01",
        "--debit",
        "消耗品費",
        "--credit",
        "普通預金",
        "--description",
        "テスト",
        ...extra,
      );

    expect((await add("--amount", "0")).code).toBe(2);
    expect(
      (
        await run(
          "entries",
          "add",
          id,
          "--date",
          "2026-04-01",
          "--debit",
          "消耗品費",
          "--credit",
          "普通預金",
          "--amount",
          "100",
        )
      ).code,
    ).toBe(2);
    expect((await add("--amount", "1.5")).code).toBe(2);
    const tooLarge = await add("--amount", "9007199254740993");
    expect(tooLarge.code).toBe(1);
    expect(tooLarge.stderr).toBe(
      "エラー: 金額や合計が大きすぎます。9,007 兆円以下にしてください。\n",
    );
    expect((await add("--amount", "100", "--business-rate", "120")).code).toBe(
      2,
    );
    expect(
      (
        await run(
          "entries",
          "add",
          id,
          "--date",
          "2026-04-01",
          "--debit",
          "存在しない科目",
          "--credit",
          "普通預金",
          "--amount",
          "100",
          "--description",
          "テスト",
        )
      ).stderr,
    ).toContain("存在しない科目");
    const partial = await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-04-01",
      "--debit",
      "保険",
      "--credit",
      "預金",
      "--amount",
      "100",
      "--description",
      "部分一致",
    );
    expect(partial.code).toBe(1);
    expect(partial.stderr).toBe("エラー: 勘定科目「保険」が見つかりません\n");
    expect((await run("entries", "list", id)).stdout).toContain(
      "仕訳はまだありません",
    );
  });

  it("writes provisional reports that include generated closing entries", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-03-15",
      "--debit",
      "普通預金",
      "--credit",
      "売上",
      "--amount",
      "300000",
      "--description",
      "春の案件",
    );
    const book = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    await book.backend.fixedAssets.create(id, {
      name: "ノートパソコン",
      acquisitionDate: "2026-01-10",
      acquisitionCost: 240000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    book.close();

    const journal = await run("report", id, "journal");
    const written = await run("report", id, "fs", "--out", "fs.html");
    const fsHtml = fs.readFileSync(path.join(cwd, "fs.html"), "utf8");

    expect(journal.code).toBe(0);
    expect(journal.stdout).toMatch(/^<!doctype html>/i);
    expect(journal.stdout).toContain("春の案件");
    expect(journal.stdout).toContain("減価償却費");
    expect(journal.stdout).toContain("ノートパソコン");
    expect(written.stdout).toContain("財務諸表を書き出しました");
    expect(fsHtml).toContain("300,000");
    expect(fsHtml).toContain("減価償却費");
  });

  it("adds a fixed asset bought in the period with its purchase entry, lists it, and books the purchase in the journal", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const added = await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS,
      "--paid-from",
      "owner",
    );

    expect(added.stderr).toBe("");
    expect(added.code).toBe(0);
    const assetId =
      /^追加しました: (\S+)  ノートパソコン\n$/.exec(added.stdout)?.[1] ?? null;
    expect(assetId).not.toBeNull();
    expect((await run("fixed-assets", "list", id)).stdout).toBe(
      `${assetId}  ノートパソコン  工具器具備品  取得 2026-01-10  240,000 円  償却中  帳簿価額 180,000 円  購入の仕訳 個人の口座・財布 (事業主借)\n`,
    );
    const journal = await run("report", id, "journal");
    expect(journal.stdout).toContain("ノートパソコンの購入");
    expect(journal.stdout).toContain("事業主借");
  });

  it("refuses a fixed asset the ledger cannot take, and asks before a purchase entry that a saved entry already books", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    const add = (...extra: string[]) =>
      run("fixed-assets", "add", id, ...LAPTOP_OPTIONS, ...extra);

    const boughtBefore = await run(
      "fixed-assets",
      "add",
      id,
      "--name",
      "古いパソコン",
      "--account",
      "工具器具備品",
      "--date",
      "2025-03-01",
      "--cost",
      "240000",
      "--life",
      "4",
      "--opening-book-value",
      "190000",
      "--paid-from",
      "bank",
    );
    const noOpeningValue = await run(
      "fixed-assets",
      "add",
      id,
      "--name",
      "古いパソコン",
      "--account",
      "工具器具備品",
      "--date",
      "2025-03-01",
      "--cost",
      "240000",
      "--life",
      "4",
    );
    const land = await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS.map((option) =>
        option === "工具器具備品" ? "土地" : option,
      ),
    );

    expect(boughtBefore.stderr).toBe(
      "エラー: 期首より前に取得した資産には購入の仕訳を作れません。--paid-from を外してください (直すときは --paid-from none)。\n",
    );
    expect(noOpeningValue.stderr).toBe(
      "エラー: 期首より前に取得した資産は --opening-book-value で期首の未償却残高を指定してください\n",
    );
    expect(land.stderr).toContain(
      "エラー: 「土地」は減価償却する固定資産の科目ではありません。",
    );
    expect((await run("fixed-assets", "list", id)).stdout).toBe(
      "固定資産はまだありません\n",
    );

    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-01-12",
      "--debit",
      "工具器具備品",
      "--credit",
      "普通預金",
      "--amount",
      "240000",
      "--description",
      "パソコン",
    );
    const asked = await add("--paid-from", "bank");
    const withoutPurchase = await add();

    expect(asked.code).not.toBe(0);
    expect(asked.stderr).toBe(
      "エラー: 科目と金額が同じ仕訳がすでに存在します。保存すると重複する可能性があります。このまま保存するときは --yes を付けてください。\n  2026-01-12「パソコン」\n",
    );
    expect(withoutPurchase.code).toBe(0);
    expect((await add("--paid-from", "bank", "--yes")).code).toBe(0);
  });

  it("records the sale of an asset from an earlier year, takes it back, and deletes it only with --yes", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "fixed-assets",
      "add",
      id,
      "--name",
      "古いパソコン",
      "--account",
      "工具器具備品",
      "--date",
      "2025-01-01",
      "--cost",
      "240000",
      "--life",
      "4",
      "--opening-book-value",
      "180000",
    );
    const assetId = (await run("fixed-assets", "list", id)).stdout.split(
      "  ",
    )[0]!;

    const noPlace = await run(
      "fixed-assets",
      "sell",
      id,
      assetId,
      "--date",
      "2026-06-30",
      "--price",
      "100000",
    );
    const sold = await run(
      "fixed-assets",
      "sell",
      id,
      assetId,
      "--date",
      "2026-06-30",
      "--price",
      "100000",
      "--proceeds-to",
      "bank",
    );
    const soldAgain = await run(
      "fixed-assets",
      "scrap",
      id,
      assetId,
      "--date",
      "2026-07-01",
    );

    expect(noPlace.stderr).toContain(
      "--proceeds-to で代金の入った先 (bank / cash / owner / receivable) を指定してください",
    );
    expect(sold.stderr).toBe("");
    expect(sold.stdout).toContain(
      `売却を記録しました: ${assetId}  古いパソコン\n本締めで入る仕訳:\n`,
    );
    expect(sold.stdout).toContain(
      "  2026-06-30  借 普通預金 100,000 / 貸 工具器具備品 100,000  古いパソコンの売却\n",
    );
    expect(soldAgain.stderr).toBe(
      "エラー: 「古いパソコン」はもう売却済みです。記録を取り消すときは fixed-assets cancel-disposal を使ってください。\n",
    );

    const cancelled = await run("fixed-assets", "cancel-disposal", id, assetId);
    const unconfirmed = await run("fixed-assets", "delete", id, assetId);

    expect(cancelled.stdout).toBe(
      `売却・廃棄を取り消しました (償却中): ${assetId}  古いパソコン\n`,
    );
    expect(unconfirmed.stderr).toBe(
      "エラー: 「古いパソコン」は前の年からの資産です。売った・捨てたときは、消さずに fixed-assets sell か scrap で記録してください。消すときは --yes を付けてください。\n",
    );
    expect(
      (await run("fixed-assets", "delete", id, assetId, "--yes")).stdout,
    ).toBe(`消しました: ${assetId}  古いパソコン\n`);
    expect((await run("fixed-assets", "list", id)).stdout).toBe(
      "固定資産はまだありません\n",
    );
  });

  it("refuses changes to fixed assets by the phase of the period, saying what to do", async () => {
    const { run } = workspace();
    await run("init");
    const created = await run(
      "periods",
      "create",
      "--name",
      "2026年分",
      "--start",
      "2026-01-01",
      "--end",
      "2026-12-31",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;

    const addedBeforeStart = await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS,
      "--json",
    );
    const assetId = (JSON.parse(addedBeforeStart.stdout) as { id: string }).id;
    const changedBeforeStart = await run(
      "fixed-assets",
      "update",
      id,
      assetId,
      "--name",
      "パソコン",
    );
    await run("periods", "start", id);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run("closing", "pre", id, "--yes");
    const addedWhilePreClosed = await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS,
    );
    await run("closing", "final", id, "--yes");
    const deletedAfterClosing = await run(
      "fixed-assets",
      "delete",
      id,
      assetId,
      "--yes",
    );

    expect(addedBeforeStart.code).toBe(0);
    expect(changedBeforeStart.stderr).toBe(
      "エラー: 始める前の期間では、固定資産は足すことだけができます。直す・消す・売却や廃棄の記録は、periods start で始めてからにしてください。\n",
    );
    expect(addedWhilePreClosed.stderr).toBe(
      "エラー: 仮締めした期間の固定資産は変えられません。直すときは closing cancel で仮締めを取り消してください。\n",
    );
    expect(deletedAfterClosing.stderr).toBe(
      "エラー: 本締めした期間の固定資産は変えられません。\n",
    );
  });

  it("refuses a business rate of a fixed asset that is not a percent, before it opens the book", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    for (const rate of ["", "80%", "１００"]) {
      const result = await run(
        "fixed-assets",
        "add",
        id,
        ...LAPTOP_OPTIONS,
        "--business-rate",
        rate,
      );
      expect(result.code).toBe(2);
      expect(result.stderr).toMatch(
        /^--business-rate は 0〜100 \(小数は 2 桁まで\) で指定してください\n/,
      );
    }
  });

  it("does not point an asset outside the ledger to sell or scrap, which it cannot record", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const book = await openBookFile(path.join(cwd, DEFAULT_CLI_FILE), null);
    const land = await book.db.fixedAssets.create(
      PORTABLE_BOOK_OWNER_USER_ID,
      id,
      {
        name: "事務所の土地",
        acquisitionDate: "2020-04-01",
        acquisitionCost: 5_000_000,
        acquisitionPaidFrom: null,
        usefulLife: 2,
        depreciationMethod: "straight_line",
        depreciationRate: 0.5,
        openingBookValue: 5_000_000,
        businessRate: 1,
        bookAccountId: "acct_land",
      },
    );
    book.close();

    const sold = await run(
      "fixed-assets",
      "sell",
      id,
      land.id,
      "--date",
      "2026-06-30",
      "--price",
      "6000000",
      "--proceeds-to",
      "bank",
    );
    const unconfirmed = await run("fixed-assets", "delete", id, land.id);

    expect(sold.stderr).toContain(
      "「土地」は減価償却しない科目なので、売却・廃棄の仕訳は自動で入らず",
    );
    expect(unconfirmed.stderr).toBe(
      "エラー: 「事務所の土地」を消すと戻せません。消すときは --yes を付けてください。\n",
    );
  });

  it("tells after pre-closing when the fixed assets bought in the period do not match the debits of their accounts, and keeps quiet when the ledger books the purchase", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    const added = await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS,
      "--json",
    );
    const assetId = (JSON.parse(added.stdout) as { id: string }).id;

    const preClosed = await run("closing", "pre", id, "--yes");

    expect(preClosed.stderr).toBe("");
    expect(preClosed.code).toBe(0);
    expect(preClosed.stdout).toContain(
      "fixed-assets で今期に買った資産 (工具器具備品) は 240,000 円、仕訳では 0 円です。購入の記録が不足していないか確認してください。\n",
    );

    await run("closing", "cancel", id);
    await run("fixed-assets", "update", id, assetId, "--paid-from", "bank");

    const quiet = await run("closing", "pre", id, "--yes");

    expect(quiet.stderr).toBe("");
    expect(quiet.code).toBe(0);
    expect(quiet.stdout).not.toContain("固定資産の台帳");
  });

  it("tells after pre-closing the first day the cash goes negative, counting a purchase paid from cash", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run(
      "fixed-assets",
      "add",
      id,
      ...LAPTOP_OPTIONS,
      "--paid-from",
      "cash",
    );

    const preClosed = await run("closing", "pre", id, "--yes");

    expect(preClosed.stderr).toBe("");
    expect(preClosed.code).toBe(0);
    expect(preClosed.stdout).toContain(
      "現金の残高が 2026-01-10 に △140,000 円になります。入金の記録の不足や、支払いの重複がないか確認してください。\n",
    );
  });

  it("rejects an unknown report kind", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const result = await run("report", id, "balance");

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("journal / ledger / fs / details");
  });

  it("exports one fiscal period into a book file of its own", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-07-01",
      "--debit",
      "旅費交通費",
      "--credit",
      "現金",
      "--amount",
      "1,980",
      "--description",
      "電車代",
    );
    const otherId = await startedPeriod(run, "2027");
    await run(
      "entries",
      "add",
      otherId,
      "--date",
      "2027-02-01",
      "--debit",
      "旅費交通費",
      "--credit",
      "現金",
      "--amount",
      "500",
      "--description",
      "ほかの年の秘密の摘要",
    );

    const exported = await run("periods", "export", id);
    const listed = await run(
      "--file",
      "2026年分.openkk",
      "periods",
      "list",
      "--json",
    );
    const bookPeriods = JSON.parse(listed.stdout) as Array<{
      id: string;
      name: string;
      phase: string;
    }>;
    const bookEntries = await run(
      "--file",
      "2026年分.openkk",
      "entries",
      "list",
      bookPeriods[0]?.id ?? "",
    );
    const overwrite = await run("periods", "export", id);
    const sourcePeriods = JSON.parse(
      (await run("periods", "list", "--json")).stdout,
    ) as unknown[];

    expect(exported.code).toBe(0);
    expect(exported.stdout).toContain(path.join(cwd, "2026年分.openkk"));
    expect(bookPeriods.map((period) => [period.name, period.phase])).toEqual([
      ["2026年分", "journalizing"],
    ]);
    expect(bookPeriods[0]?.id).toBe(id);
    expect(
      fs.readdirSync(cwd).filter((name) => name.startsWith("2026年分")),
    ).toEqual(["2026年分.openkk"]);
    expect(
      fs
        .readFileSync(path.join(cwd, "2026年分.openkk"))
        .includes(Buffer.from("ほかの年の秘密の摘要")),
    ).toBe(false);
    expect(bookEntries.stdout).toContain("電車代");
    expect(overwrite.code).toBe(1);
    expect(overwrite.stderr).toContain("すでにファイルがあります");
    expect(sourcePeriods).toHaveLength(2);
  });

  it("does not write an export over a file that is already there", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const bookBytes = fs.readFileSync(path.join(cwd, DEFAULT_CLI_FILE));

    const journal = await run(
      "entries",
      "export",
      id,
      "--out",
      DEFAULT_CLI_FILE,
    );
    const report = await run(
      "report",
      id,
      "journal",
      "--out",
      DEFAULT_CLI_FILE,
    );

    expect([journal.code, report.code]).toEqual([1, 1]);
    expect(journal.stderr).toContain("すでにファイルがあります");
    expect(
      fs.readFileSync(path.join(cwd, DEFAULT_CLI_FILE)).equals(bookBytes),
    ).toBe(true);
  });

  it("leaves no book file behind when the next period cannot be made", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);

    const failed = await run(
      "periods",
      "next",
      id,
      "--out",
      "next.openkk",
      "--start",
      "2027-06-01",
      "--end",
      "2027-05-01",
    );

    expect(failed.code).not.toBe(0);
    expect(fs.existsSync(path.join(cwd, "next.openkk"))).toBe(false);
  });

  it("imports an archive zip from an earlier version as a new fiscal period", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-07-01",
      "--debit",
      "旅費交通費",
      "--credit",
      "現金",
      "--amount",
      "1,980",
      "--description",
      "電車代",
    );

    const book = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    const [period] = await book.backend.fiscalPeriods.getAll();
    fs.writeFileSync(
      path.join(cwd, "2026.zip"),
      createLegacyArchiveZip(
        await loadFiscalPeriodArchivePayload(
          book.backend,
          period!,
          new Date("2026-12-31T12:00:00"),
        ),
      ),
    );
    book.close();
    const removedExport = await run("archive", "export", id);
    const missingBook = await run(
      "--file",
      "missing.sqlite3",
      "archive",
      "import",
      "2026.zip",
    );
    await run("--file", "other.sqlite3", "init");
    const restored = await run(
      "--file",
      "other.sqlite3",
      "archive",
      "import",
      "2026.zip",
      "--json",
    );
    const restoredId = (JSON.parse(restored.stdout) as { id: string }).id;
    const listed = await run(
      "--file",
      "other.sqlite3",
      "entries",
      "list",
      restoredId,
    );

    expect(removedExport.code).toBe(2);
    expect(missingBook.code).toBe(1);
    expect(JSON.parse(restored.stdout)).toMatchObject({
      name: "2026年分",
      phase: "journalizing",
      archiveStatus: "active",
    });
    expect(listed.stdout).toContain(
      "借 旅費交通費 1,980 / 貸 現金 1,980  電車代",
    );
  });

  it("starts the next year in a file of its own and carries over once the year is closed", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-06-30",
      "--debit",
      "普通預金",
      "--credit",
      "売上",
      "--amount",
      "500000",
      "--description",
      "上期の報酬",
    );

    const early = await run(
      "periods",
      "next",
      id,
      "--out",
      "2027.openkk",
      "--json",
    );
    const earlyResult = JSON.parse(early.stdout) as {
      file: string;
      carriedOver: boolean;
      fiscalPeriod: { id: string; name: string };
    };
    const nextId = earlyResult.fiscalPeriod.id;
    const note = await run("periods", "next", id, "--out", "2027-note.openkk");
    const emptyOpening = await run(
      "--file",
      "2027.openkk",
      "opening",
      "show",
      nextId,
    );
    const tooEarly = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      nextId,
      "--from",
      DEFAULT_CLI_FILE,
    );

    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);

    const carried = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      nextId,
      "--from",
      DEFAULT_CLI_FILE,
    );
    const carriedOpening = await run(
      "--file",
      "2027.openkk",
      "opening",
      "show",
      nextId,
    );
    const closedNext = await run(
      "periods",
      "next",
      id,
      "--out",
      "2027-closed.openkk",
      "--json",
    );
    const closedResult = JSON.parse(closedNext.stdout) as {
      carriedOver: boolean;
      fiscalPeriod: { openingBalancesCompleted: boolean };
    };
    const missingSource = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      nextId,
    );

    expect(earlyResult).toMatchObject({
      file: path.join(cwd, "2027.openkk"),
      carriedOver: false,
      fiscalPeriod: { name: "2027年分" },
    });
    expect(note.stdout).toContain("引き継いでいません");
    expect(note.stdout).toContain("opening carry");
    expect(emptyOpening.stdout).toContain("まだ入力されていません");
    expect(tooEarly.code).toBe(1);
    expect(tooEarly.stderr).toContain("本締めと書類の受け取り");
    expect(carried.code).toBe(0);
    expect(carried.stdout).toContain("引き継ぎました: 2026年分 → 2027年分");
    expect(carriedOpening.stdout).toContain("現金  100,000");
    expect(carriedOpening.stdout).toContain("その他の預金  500,000");
    expect(closedResult).toMatchObject({
      carriedOver: true,
      fiscalPeriod: { openingBalancesCompleted: true },
    });
    expect(missingSource.code).toBe(1);
    expect(missingSource.stderr).toBe(
      "エラー: この帳簿に 2027年分 のすぐ前の期間 (2027-01-01 の前の日に終わる期間) がありません。別の帳簿ファイルから引き継ぐときは --from を付けてください。\n",
    );
  });

  it("says a pre-closing in the middle of a period is usually done in February only for a period that ends with the year", async () => {
    const calendar = workspace();
    const calendarYear = await startedPeriod(calendar.run);
    const fromMidApril = workspace();
    await fromMidApril.run("init");
    const created = await fromMidApril.run(
      "periods",
      "create",
      "--name",
      "2026年度",
      "--start",
      "2026-04-15",
      "--end",
      "2027-04-14",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;
    await fromMidApril.run("periods", "start", id);

    const endsWithTheYear = await calendar.run("closing", "pre", calendarYear);
    const endsInApril = await fromMidApril.run("closing", "pre", id);

    expect(endsWithTheYear.code).toBe(1);
    expect(endsWithTheYear.stderr).toContain("ふつうは翌2月ごろに行います");
    expect(endsInApril.code).toBe(1);
    expect(endsInApril.stderr).toContain(
      "ふつうは期間が終わったあとに行います",
    );
  });

  it("runs a whole year from opening balances to the next period", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const unbalanced = await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "元入金=90000",
    );
    const opening = await run(
      "opening",
      "set",
      id,
      "現金=100,000",
      "元入金=100000",
    );
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-06-30",
      "--debit",
      "普通預金",
      "--credit",
      "売上",
      "--amount",
      "500000",
      "--description",
      "上期の報酬",
    );
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-08-20",
      "--debit",
      "通信費",
      "--credit",
      "普通預金",
      "--amount",
      "8800",
      "--description",
      "回線",
      "--business-rate",
      "50",
    );
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-12-31",
      "--debit",
      "前払費用",
      "--credit",
      "地代家賃",
      "--amount",
      "30000",
      "--description",
      "翌年 1 月分の家賃",
    );
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-07-15",
      "--debit",
      "消耗品費",
      "--credit",
      "未払金",
      "--amount",
      "4400",
      "--description",
      "カードで買ったインク",
    );
    const book = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    await book.backend.fixedAssets.create(id, {
      name: "カメラ",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 5,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 0.8,
      bookAccountId: "acct_equipment",
    });
    book.close();

    const provisional = await run("report", id, "fs");
    const provisionalDetails = await run("report", id, "details");
    const midPeriod = await run("closing", "pre", id);
    const preClosed = await run("closing", "pre", id, "--yes");
    const unconfirmedFinal = await run("closing", "final", id);
    const finalized = await run("closing", "final", id, "--yes");
    const final = await run("report", id, "fs");
    await run("periods", "receive", id);
    const next = await run("periods", "next", id, "--json");
    const nextResult = JSON.parse(next.stdout) as {
      file: string | null;
      carriedOver: boolean;
      reversalCandidates: number;
      fiscalPeriod: {
        id: string;
        name: string;
        startDate: string;
        openingBalancesCompleted: boolean;
      };
    };
    const nextPeriod = nextResult.fiscalPeriod;
    const nextOpening = await run("opening", "show", nextPeriod.id);
    const nextBook = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "read",
      () => {},
    );
    const carriedAssets = await nextBook.backend.fixedAssets.getAll(
      nextPeriod.id,
    );
    nextBook.close();

    expect(unbalanced.code).toBe(1);
    expect(unbalanced.stderr).toMatch(/^エラー: 資産合計[^\n]*\n$/);
    expect(opening.stdout).toContain("資産合計 100,000");
    expect(midPeriod.code).toBe(1);
    expect(midPeriod.stderr).toMatch(
      /^エラー: この期間はまだ終わっていません[^\n]*\n$/,
    );
    expect(preClosed.stdout).toContain("仮締め済み");
    expect(unconfirmedFinal.code).toBe(1);
    expect(unconfirmedFinal.stderr).not.toContain("使い方");
    expect(finalized.code).toBe(0);
    expect(finalized.stdout).toContain("本締め済み");
    expect(provisional.stdout).toContain(">決算前<");
    expect(provisionalDetails.code).toBe(0);
    expect(provisionalDetails.stdout).toContain(
      "○月別売上（収入）金額及び仕入金額",
    );
    expect(provisionalDetails.stdout).toContain("カメラ");
    expect(final.stdout).not.toContain("決算前");
    expect(final.stdout).toBe(
      provisional.stdout.replace(/<span[^>]*>決算前<\/span>/g, ""),
    );
    expect(nextResult).toMatchObject({
      file: null,
      carriedOver: true,
      reversalCandidates: 1,
    });
    expect(nextPeriod).toMatchObject({
      name: "2027年分",
      startDate: "2027-01-01",
      openingBalancesCompleted: true,
    });
    expect(nextOpening.stdout).toContain("工具器具備品");
    expect(carriedAssets).toMatchObject([
      {
        name: "カメラ",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        businessRate: 0.8,
        openingBookValue: 153000,
      },
    ]);
  });

  it("lists the reversal candidates by entry number when it makes the next period, and makes the chosen ones with --reversals", async () => {
    const { run } = workspace();
    const { id, accrualNumber } = await closedPeriodWithAccrual(run);

    const unknown = await run(
      "periods",
      "next",
      id,
      "--reversals",
      "no-such-number",
    );
    const listed = await run("periods", "next", id, "--out", "listed.openkk");
    const chosen = await run(
      "periods",
      "next",
      id,
      "--reversals",
      accrualNumber,
    );
    const nextPeriod = (
      JSON.parse((await run("periods", "list", "--json")).stdout) as Array<{
        name: string;
        opening: { journals: Array<{ date: string; description: string }> };
      }>
    ).find((period) => period.name === "2027年分")!;

    expect(unknown.stderr).toBe(
      `エラー: 仕訳番号「no-such-number」は再振替の候補にありません。候補は ${accrualNumber} です。\n`,
    );
    expect(listed.stdout).toContain(
      `再振替の候補の仕訳が 1 件あります:\n  ${accrualNumber}  2026-12-31  借 通信費 5,000 / 貸 未払金 5,000  12月分の通信費\n`,
    );
    expect(chosen.stderr).toBe("");
    expect(chosen.stdout).toContain("再振替を 1 件作りました\n");
    expect(nextPeriod.opening.journals).toMatchObject([
      { date: "2027-01-01", description: "再振替: 12月分の通信費" },
    ]);
  });

  it("gives a command that makes the reversals when the entry numbers are added to its end", async () => {
    const { run } = workspace();
    const { id, accrualNumber } = await closedPeriodWithAccrual(run);
    const runShownCommand = (shown: { stdout: string }) => {
      const command = /^ {2}openkk (.* --reversals)$/m.exec(shown.stdout)?.[1];
      expect(command).toBeDefined();
      return run(...shellWords(command!), accrualNumber);
    };

    const inSameBook = await run("periods", "next", id);
    const carriedInSameBook = await runShownCommand(inSameBook);
    const inNewBook = await run("periods", "next", id, "--out", "2027.openkk");
    const carriedToNewBook = await runShownCommand(inNewBook);
    const again = await run(
      "--file",
      "2027.openkk",
      "opening",
      "carry",
      (
        JSON.parse(
          (await run("--file", "2027.openkk", "periods", "list", "--json"))
            .stdout,
        ) as Array<{ id: string }>
      )[0]!.id,
      "--from",
      DEFAULT_CLI_FILE,
      "--from-period",
      id,
      "--yes",
    );
    const replacedAgain = await runShownCommand(again);

    for (const carried of [carriedInSameBook, carriedToNewBook]) {
      expect(carried.stderr).toBe("");
      expect(carried.stdout).toContain("再振替を 1 件作りました\n");
    }
    expect(replacedAgain.stderr).toBe(
      "エラー: 引き継ぐと今の再振替 1 件を消して、引き継ぎ元の内容に入れ替えます。入れ替えるときは --yes を付けてください。\n",
    );
  });

  it("makes the chosen reversals in the new book of periods next --out", async () => {
    const { run } = workspace();
    const { id } = await closedPeriodWithAccrual(run);

    const made = await run(
      "periods",
      "next",
      id,
      "--out",
      "next.openkk",
      "--reversals",
      "all",
    );
    const periodsOfNextBook = async () =>
      JSON.parse(
        (await run("--file", "next.openkk", "periods", "list", "--json"))
          .stdout,
      ) as Array<{
        id: string;
        opening: { journals: Array<{ description: string }> };
      }>;
    const [nextPeriod] = await periodsOfNextBook();
    const cleared = await run(
      "--file",
      "next.openkk",
      "opening",
      "carry",
      nextPeriod!.id,
      "--from",
      DEFAULT_CLI_FILE,
      "--items",
      "reversals",
      "--reversals",
      "none",
      "--yes",
    );
    const [clearedPeriod] = await periodsOfNextBook();

    expect(made.stderr).toBe("");
    expect(made.stdout).toContain("再振替を 1 件作りました\n");
    expect(nextPeriod!.opening.journals).toMatchObject([
      { description: "再振替: 12月分の通信費" },
    ]);
    expect(cleared.stderr).toBe("");
    expect(cleared.stdout).toBe(
      "引き継ぎました: 2026年分 → 2027年分 (再振替)\n再振替を消しました (1 件)\n",
    );
    expect(clearedPeriod!.opening.journals).toEqual([]);
  });

  it("carries only the reversals from the period just before in the same book, and replaces them only with --yes", async () => {
    const { run } = workspace();
    const { id } = await closedPeriodWithAccrual(run);
    const next = (
      JSON.parse((await run("periods", "next", id, "--json")).stdout) as {
        fiscalPeriod: { id: string };
      }
    ).fiscalPeriod.id;

    const noChoice = await run(
      "opening",
      "carry",
      next,
      "--items",
      "reversals",
    );
    const noPeriodBefore = await run(
      "opening",
      "carry",
      id,
      "--items",
      "reversals",
      "--reversals",
      "all",
    );
    const carried = await run(
      "opening",
      "carry",
      next,
      "--items",
      "reversals",
      "--reversals",
      "all",
    );
    const unconfirmed = await run(
      "opening",
      "carry",
      next,
      "--items",
      "reversals",
      "--reversals",
      "none",
    );
    const cleared = await run(
      "opening",
      "carry",
      next,
      "--items",
      "reversals",
      "--reversals",
      "none",
      "--yes",
    );
    const shown = JSON.parse(
      (await run("periods", "show", next, "--json")).stdout,
    ) as { opening: { journals: unknown[] } };

    expect(noChoice.code).toBe(2);
    expect(noChoice.stderr).toContain(
      "--items に reversals を入れるときは、--reversals で仕訳番号を指定してください (全部なら all、消すなら none)",
    );
    expect(noPeriodBefore.stderr).toBe(
      "エラー: この帳簿に 2026年分 のすぐ前の期間 (2026-01-01 の前の日に終わる期間) がありません。別の帳簿ファイルから引き継ぐときは --from を付けてください。\n",
    );
    expect(carried.stderr).toBe("");
    expect(carried.stdout).toBe(
      "引き継ぎました: 2026年分 → 2027年分 (再振替)\n再振替を 1 件作りました\n",
    );
    expect(unconfirmed.stderr).toBe(
      "エラー: 引き継ぐと今の再振替 1 件を消して、引き継ぎ元の内容に入れ替えます。入れ替えるときは --yes を付けてください。\n",
    );
    expect(cleared.stdout).toBe(
      "引き継ぎました: 2026年分 → 2027年分 (再振替)\n再振替を消しました (1 件)\n",
    );
    expect(shown.opening.journals).toEqual([]);
  });

  it("carries fixed assets by default only when none would be replaced, and replaces the ones that are there only when told to and confirmed", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    const next = await run(
      "periods",
      "next",
      id,
      "--out",
      "2027.openkk",
      "--json",
    );
    const nextId = (JSON.parse(next.stdout) as { fiscalPeriod: { id: string } })
      .fiscalPeriod.id;
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);
    const nextBook = await openCliBook(
      path.join(cwd, "2027.openkk"),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    await nextBook.backend.fixedAssets.create(nextId, {
      name: "2027年に買ったPC",
      acquisitionDate: "2027-02-01",
      acquisitionCost: 200000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    await nextBook.backend.fixedAssets.create(nextId, {
      name: "前の年に買って手で入れた机",
      acquisitionDate: "2026-06-01",
      acquisitionCost: 150000,
      acquisitionPaidFrom: null,
      usefulLife: 8,
      depreciationMethod: "straight_line",
      openingBookValue: 139_063,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    nextBook.close();
    const carry = (...extra: string[]) =>
      run(
        "--file",
        "2027.openkk",
        "opening",
        "carry",
        nextId,
        "--from",
        DEFAULT_CLI_FILE,
        ...extra,
      );
    const fixedAssetNames = async () => {
      const book = await openCliBook(
        path.join(cwd, "2027.openkk"),
        PORTABLE_BOOK_OWNER_USER_ID,
        "write",
        () => {},
      );
      const names = (await book.backend.fixedAssets.getAll(nextId)).map(
        (asset) => asset.name,
      );
      book.close();
      return names;
    };

    const BOTH_ASSETS = ["2027年に買ったPC", "前の年に買って手で入れた机"];
    const firstAsJson = await carry("--json");
    const first = await carry("--yes");
    const afterFirst = await fixedAssetNames();
    const again = await carry();
    const confirmedDefault = await carry("--yes");
    const afterConfirmedDefault = await fixedAssetNames();
    const withReversals = await carry("--reversals", "all", "--yes");
    const explicit = await carry("--items", "bs,fixed-assets");
    const afterExplicit = await fixedAssetNames();
    const confirmedExplicit = await carry(
      "--items",
      "bs,fixed-assets",
      "--yes",
    );
    const unknownItem = await carry("--items", "reversals");

    expect(firstAsJson.code).toBe(0);
    expect(JSON.parse(firstAsJson.stdout)).toMatchObject({
      fiscalPeriod: { id: nextId },
      carriedBalances: true,
      carriedFixedAssets: false,
      fixedAssetsLeftInPlace: 1,
    });
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("(期首のBS)");
    expect(first.stdout).toMatch(
      /固定資産は引き継いでいません[^\n]*1 件[^\n]*--items bs,fixed-assets/,
    );
    expect(afterFirst).toEqual(BOTH_ASSETS);
    expect(again.code).toBe(1);
    expect(again.stderr).toMatch(
      /^エラー: [^\n]*期首のBS 2 行[^\n]*--yes[^\n]*\n$/,
    );
    expect(again.stderr).not.toContain("固定資産");
    expect(confirmedDefault.code).toBe(0);
    expect(afterConfirmedDefault).toEqual(BOTH_ASSETS);
    expect(withReversals.stdout).toContain(
      "入れ替えるときは --items bs,reversals,fixed-assets --reversals all を付けてください。",
    );
    expect(explicit.code).toBe(1);
    expect(explicit.stderr).toMatch(
      /^エラー: [^\n]*固定資産 1 件[^\n]*--yes[^\n]*\n$/,
    );
    expect(afterExplicit).toEqual(BOTH_ASSETS);
    expect(confirmedExplicit.code).toBe(0);
    expect(confirmedExplicit.stdout).toContain("(期首のBS・固定資産)");
    expect(await fixedAssetNames()).toEqual(["2027年に買ったPC"]);
    expect(unknownItem.code).toBe(2);
  });

  it("saves an empty opening when no row is given, and asks before it replaces the opening there is", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const empty = await run("opening", "set", id);
    const shownEmpty = await run("opening", "show", id);
    const completed = JSON.parse(
      (await run("periods", "show", id, "--json")).stdout,
    );
    const filled = await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "元入金=100000",
    );
    const emptyAgain = await run("opening", "set", id);
    const emptyConfirmed = await run("opening", "set", id, "--yes");

    expect(empty.code).toBe(0);
    expect(empty.stdout).toBe("期首のBSを空で保存しました\n");
    expect(shownEmpty.stdout).toMatch(
      /^期首のBSは空で保存されています\n入れられる行/,
    );
    expect(completed.openingBalancesCompleted).toBe(true);
    expect(filled.code).toBe(0);
    expect(emptyAgain.code).toBe(1);
    expect(emptyAgain.stderr).toBe(
      "エラー: 今の期首のBS (2 行) を、空の期首のBSで置き換えます。置き換えるときは --yes を付けてください。\n",
    );
    expect(emptyConfirmed.code).toBe(0);
    expect((await run("opening", "show", id, "--json")).stdout).toBe("[]\n");
  });

  it("takes the rows of the opening by the names the screen shows, with 貸倒引当金 on the credit side", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const withAllowance = await run(
      "opening",
      "set",
      id,
      "売掛金=100000",
      "貸倒引当金=5000",
      "元入金=95000",
      "--json",
    );
    const shown = await run("opening", "show", id);
    const accountOfARow = await run(
      "opening",
      "set",
      id,
      "小口現金=1000",
      "元入金=1000",
      "--yes",
    );
    const noSuchRow = await run(
      "opening",
      "set",
      id,
      "仮払金=1000",
      "元入金=1000",
      "--yes",
    );
    const twice = await run("opening", "set", id, "現金=1", "現金=2", "--yes");
    const tooLarge = await run(
      "opening",
      "set",
      id,
      "現金=9007199254740993",
      "元入金=9007199254740993",
      "--yes",
    );
    const tooLargeTotal = await run(
      "opening",
      "set",
      id,
      "現金=5,000,000,000,000,000",
      "売掛金=5,000,000,000,000,000",
      "--yes",
    );
    const wrongSide = await run(
      "opening",
      "set",
      id,
      "負債・純資産:現金=100",
      "元入金=100",
      "--yes",
    );

    expect(withAllowance.code).toBe(0);
    expect(JSON.parse(withAllowance.stdout)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "l:貸倒引当金", amount: 5000 }),
      ]),
    );
    expect(shown.stdout).toBe(
      "資産  売掛金  100,000\n負債・純資産  貸倒引当金  5,000\n負債・純資産  元入金  95,000\n",
    );
    expect(accountOfARow.code).toBe(1);
    expect(accountOfARow.stderr).toBe(
      "エラー: 「小口現金」は「現金」の行に入ります。行の名前で指定してください。\n",
    );
    expect(noSuchRow.code).toBe(1);
    expect(noSuchRow.stderr).toContain(
      "期首のBSに「仮払金」の行はありません。行は 現金・当座預金・",
    );
    expect(wrongSide.code).toBe(1);
    expect(wrongSide.stderr).toBe(
      "エラー: 負債・純資産の側に「現金」の行はありません。資産:現金=金額 と書いてください。\n",
    );
    expect(twice.code).toBe(2);
    expect(twice.stderr).toContain("同じ行が 2 回指定されています: 現金");
    for (const refused of [tooLarge, tooLargeTotal]) {
      expect(refused.code).toBe(1);
      expect(refused.stderr).toBe(
        "エラー: 金額や合計が大きすぎます。9,007 兆円以下にしてください。\n",
      );
    }
  });

  it("takes a row on both sides with its side, a custom row by the name the screen shows, and only amounts of one or more with commas in place", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const line = (accountId: string, amount: number) => ({
      id: accountId,
      accountId,
      amount,
    });
    const book = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    await book.backend.fiscalPeriods.patch(id, {
      openingBalancesCompleted: true,
      openingBalanceLines: [
        line("a:現金", 100),
        line("a:工具器具備品", 300),
        line("a:XYZ", 50),
        line("l:工具器具備品", 120),
        line("l:元入金", 330),
      ],
    });
    book.close();

    const shown = await run("opening", "show", id);
    const withoutSide = await run(
      "opening",
      "set",
      id,
      "現金=150",
      "工具器具備品=300",
      "元入金=450",
      "--yes",
    );
    const withSides = await run(
      "opening",
      "set",
      id,
      "現金=150",
      "資産:工具器具備品=300",
      "負債・純資産:工具器具備品=120",
      "カスタム値(XYZ)=50",
      "元入金=380",
      "--yes",
      "--json",
    );
    const commasOutOfPlace = await run(
      "opening",
      "set",
      id,
      "現金=1,0,0",
      "元入金=100",
      "--yes",
    );

    expect(shown.stdout).toContain("負債・純資産  工具器具備品  120");
    expect(shown.stdout).toContain("資産  カスタム値(XYZ)  50");
    expect(withoutSide.code).toBe(1);
    expect(withoutSide.stderr).toContain(
      "資産:工具器具備品=金額 か 負債・純資産:工具器具備品=金額",
    );
    expect(withSides.code).toBe(0);
    expect(
      (
        JSON.parse(withSides.stdout) as Array<{
          accountId: string;
          amount: number;
        }>
      )
        .map(({ accountId, amount }) => `${accountId} ${amount}`)
        .sort(),
    ).toEqual(
      [
        "a:現金 150",
        "a:工具器具備品 300",
        "a:XYZ 50",
        "l:工具器具備品 120",
        "l:元入金 380",
      ].sort(),
    );
    expect(commasOutOfPlace.code).toBe(2);
    expect(commasOutOfPlace.stderr).toContain(
      "金額は 1 以上の整数 (元入金はマイナスも書けます) で指定してください: 現金=1,0,0",
    );
  });

  it("keeps the start of a carried period not started, which holds the opening of that start, and still moves its end", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-12-31",
      "--debit",
      "地代家賃",
      "--credit",
      "未払費用",
      "--amount",
      "30000",
      "--description",
      "12月分の家賃 (翌月払い)",
    );
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);
    const book = await openCliBook(
      path.join(cwd, DEFAULT_CLI_FILE),
      PORTABLE_BOOK_OWNER_USER_ID,
      "write",
      () => {},
    );
    const accrual = (await book.backend.entries.getAll(id)).find(
      (entry) => entry.description === "12月分の家賃 (翌月払い)",
    );
    const next = await book.backend.fiscalPeriods.createNext({
      sourceFiscalPeriodId: id,
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      carryBalances: true,
      reversalEntryIds: [accrual!.id],
      carryFixedAssets: true,
    });
    book.close();
    const reversalsOf = async () =>
      (
        JSON.parse(
          (await run("periods", "show", next.id, "--json")).stdout,
        ) as {
          opening: { journals: unknown[] };
        }
      ).opening.journals.length;

    const later = await run(
      "periods",
      "update",
      next.id,
      "--start",
      "2027-01-02",
    );
    const renamed = await run("periods", "update", next.id, "--name", "翌年");
    const movedEnd = await run(
      "periods",
      "update",
      next.id,
      "--end",
      "2027-11-30",
    );

    expect(next.opening.journals).toHaveLength(1);
    expect(later.code).toBe(1);
    expect(later.stderr).toContain(
      `期首の残高があるため、開始日は変えられません (今の開始日の時点の値です)。終了日は変えられます。別の開始日にするときは、opening set ${next.id} --yes で期首のBSを空にしてから開始日を変え、新しい開始日の時点の残高を入れ直してください。`,
    );
    expect(later.stderr).not.toContain("再振替");
    expect(renamed.code).toBe(0);
    expect(movedEnd.code).toBe(0);
    expect(movedEnd.stdout).toContain("2027-01-01..2027-11-30");
    expect(await reversalsOf()).toBe(1);

    await run("opening", "set", next.id, "--yes");
    const movedAfterEmptying = await run(
      "periods",
      "update",
      next.id,
      "--start",
      "2027-01-02",
      "--yes",
    );
    expect(movedAfterEmptying.code).toBe(0);
    expect(movedAfterEmptying.stdout).toContain("2027-01-02..2027-11-30");
  });

  it("keeps the start of a period carried into another file, so it cannot reach back into the period it came from", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");
    await run("periods", "receive", id);
    await run("periods", "next", id, "--out", "2027.openkk");
    const periodsOfTheNextFile = async () =>
      JSON.parse(
        (await run("--file", "2027.openkk", "periods", "list", "--json"))
          .stdout,
      ) as Array<{ id: string; startDate: string; endDate: string }>;
    const nextId = (await periodsOfTheNextFile())[0]!.id;

    const earlier = await run(
      "--file",
      "2027.openkk",
      "periods",
      "update",
      nextId,
      "--start",
      "2026-10-01",
      "--end",
      "2027-09-30",
      "--yes",
    );

    expect(earlier.code).toBe(1);
    expect(earlier.stderr).toContain(
      "期首の残高があるため、開始日は変えられません",
    );
    expect(await periodsOfTheNextFile()).toMatchObject([
      { id: nextId, startDate: "2027-01-01", endDate: "2027-12-31" },
    ]);
  });

  it("makes the next period in another file without carrying over while the documents of a closed period are not received", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    await run("opening", "set", id, "現金=100000", "元入金=100000");
    await run("closing", "pre", id, "--yes");
    await run("closing", "final", id, "--yes");

    const made = await run("periods", "next", id, "--out", "2027.openkk");
    const opening = await run(
      "--file",
      "2027.openkk",
      "opening",
      "show",
      (
        JSON.parse(
          (await run("--file", "2027.openkk", "periods", "list", "--json"))
            .stdout,
        ) as Array<{ id: string }>
      )[0]!.id,
    );

    expect(made.code).toBe(0);
    expect(made.stdout).toContain(
      "2026年分 はまだ本締めと書類の受け取りを終えていないので、引き継いでいません。",
    );
    expect(fs.existsSync(path.join(cwd, "2027.openkk"))).toBe(true);
    expect(opening.stdout).toMatch(/^期首のBSはまだ入力されていません\n/);
  });

  it("names the rows an empty opening takes, so that opening set can be written from them", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const empty = await run("opening", "show", id);
    await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "その他の預金=500000",
      "元入金=600000",
    );
    const saved = await run("opening", "show", id);

    expect(empty.stdout).toMatch(
      /^期首のBSはまだ入力されていません\n入れられる行 \(opening set <期間id> 行=金額 \.\.\.\):\n  資産: 現金・[^\n]*その他の預金・[^\n]*\n  負債・純資産: [^\n]*元入金[^\n]*\n$/,
    );
    expect(saved.stdout).toBe(
      "資産  現金  100,000\n資産  その他の預金  500,000\n負債・純資産  元入金  600,000\n",
    );
  });

  it("refuses to move a period not started onto the dates of another", async () => {
    const { run } = workspace();
    await startedPeriod(run);
    const created = await run(
      "periods",
      "create",
      "--name",
      "2027年分",
      "--start",
      "2027-01-01",
      "--end",
      "2027-12-31",
      "--json",
    );
    const id = (JSON.parse(created.stdout) as { id: string }).id;

    const overlapping = await run(
      "periods",
      "update",
      id,
      "--start",
      "2026-06-01",
      "--end",
      "2027-05-31",
    );

    expect(overlapping.code).toBe(1);
    expect(overlapping.stderr).toContain(
      "ほかの会計期間と日付が重なっています",
    );
  });

  it("takes a negative capital only for 元入金 and shows it with △", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);

    const negative = await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "借入金=300000",
      "元入金=-200000",
      "--json",
    );
    const shown = await run("opening", "show", id);
    const withoutConfirmation = await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "借入金=300000",
      "元入金=△200000",
    );
    const triangle = await run(
      "opening",
      "set",
      id,
      "現金=100000",
      "借入金=300000",
      "元入金=△200000",
      "--yes",
    );
    const otherAccount = await run(
      "opening",
      "set",
      id,
      "現金=-100000",
      "元入金=-100000",
    );

    expect(negative.code).toBe(0);
    expect(JSON.parse(negative.stdout)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountId: "a:元入金", amount: 200000 }),
      ]),
    );
    expect(shown.stdout).toContain("負債・純資産  元入金  △200,000");
    expect(withoutConfirmation.code).toBe(1);
    expect(withoutConfirmation.stderr).toContain("--yes");
    expect(triangle.code).toBe(0);
    expect(triangle.stdout).toContain("資産合計 100,000");
    expect(otherAccount.code).toBe(2);
    expect(otherAccount.stderr).toContain("元入金だけ");
  });

  it(
    "tells a missing period, a busy or foreign file in one line without the usage text",
    async () => {
      const { cwd, run } = workspace();
      await run("init");
      fs.writeFileSync(path.join(cwd, "notes.txt"), "not a book".repeat(100));

      const missingPeriod = await run("periods", "show", "fp-none");
      const busy = await whileAnotherProgramWrites(
        path.join(cwd, DEFAULT_CLI_FILE),
        () => run("periods", "list"),
      );
      const foreign = await run("--file", "notes.txt", "periods", "list");

      expect(missingPeriod.code).toBe(1);
      expect(missingPeriod.stderr).toBe(
        "エラー: 会計期間 fp-none はありません\n",
      );
      expect(busy.code).toBe(1);
      expect(busy.stderr).toBe(
        "エラー: 帳簿ファイルをほかのプログラムが使っています。少し待ってからやり直してください。\n",
      );
      expect(foreign.code).toBe(1);
      expect(foreign.stderr).toBe(
        "エラー: このファイルはオープン会計の帳簿ではありません\n",
      );
    },
    TIMEOUT_WAITING_FOR_A_BUSY_BOOK_MS,
  );

  it("names the file problem instead of a generic or server failure", async () => {
    const { cwd, run } = workspace();
    const id = await startedPeriod(run);
    const internalFailure = {
      messageForDeveloper:
        "fiscalPeriodsGetAll returned HTTP 500 without OpenkkApiErrorResponse",
      messageForUser: "サーバー処理でエラーが発生しました",
      originalMessage: "null",
      statusCode: 500,
      code: null,
    };
    let stderr = "";

    const missingCsv = await run("entries", "import", id, "nothing.csv");
    fs.chmodSync(path.join(cwd, DEFAULT_CLI_FILE), 0o444);
    const readOnly = await run(
      "periods",
      "create",
      "--name",
      "x",
      "--start",
      "2027-01-01",
      "--end",
      "2027-12-31",
    );
    fs.chmodSync(path.join(cwd, DEFAULT_CLI_FILE), 0o644);
    const code = await runTerminalClient(
      ["periods", "list"],
      {
        stdout: () => {},
        stdoutIsTerminal: false,
        stderr: (text) => {
          stderr += text;
        },
        cwd,
        env: () => null,
        now: () => new Date("2026-12-31T12:00:00"),
      },
      {
        title: "test",
        version: "0",
        defaultBookFile: DEFAULT_CLI_FILE,
        bookFileEnv: CLI_FILE_ENV,
        defaultUserId: PORTABLE_BOOK_OWNER_USER_ID,
        openBook: async () => ({
          backend: {
            fiscalPeriods: {
              getAll: async () => {
                throw internalFailure;
              },
            },
          } as unknown as OpenkkBackendPort,
          copyFiscalPeriodInto: async () => {},
          readAtOneMoment: (read) => read(),
          close: () => {},
        }),
      },
    );

    expect(missingCsv.code).toBe(1);
    expect(missingCsv.stderr).toBe(
      `エラー: ファイルがありません: ${path.join(cwd, "nothing.csv")}\n`,
    );
    expect(readOnly.code).toBe(1);
    expect(readOnly.stderr).toContain("書き込めません");
    expect(code).toBe(1);
    expect(stderr).not.toContain("サーバー");
    expect(stderr).toMatch(/^エラー: 帳簿の処理中に/);
  });

  it("tells the cause of an unexpected backend failure in its one error line and writes nothing else", async () => {
    const { cwd } = workspace();
    fs.writeFileSync(path.join(cwd, DEFAULT_CLI_FILE), "");
    let stdout = "";
    let stderr = "";
    const failingBackendApi = new Proxy(
      {},
      {
        get: () =>
          new Proxy(
            {},
            {
              get: () => async () => {
                throw new Error("disk I/O error\u001b[2J\nsecond line");
              },
            },
          ),
      },
    ) as OpenkkBackendApi;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const code = await runTerminalClient(
      ["periods", "list"],
      {
        stdout: (text) => {
          stdout += text;
        },
        stdoutIsTerminal: true,
        stderr: (text) => {
          stderr += text;
        },
        cwd,
        env: () => null,
        now: () => new Date("2026-12-31T12:00:00"),
      },
      {
        title: "test",
        version: "0",
        defaultBookFile: DEFAULT_CLI_FILE,
        bookFileEnv: CLI_FILE_ENV,
        defaultUserId: PORTABLE_BOOK_OWNER_USER_ID,
        openBook: async (
          _filePath,
          _userId,
          _access,
          reportUnexpectedFailure,
        ) => ({
          backend: createOpenkkEmbeddedBackendAdapter(
            failingBackendApi,
            reportUnexpectedFailure,
          ),
          copyFiscalPeriodInto: async () => {},
          readAtOneMoment: (read) => read(),
          close: () => {},
        }),
      },
    );
    const consoleWasUsed = logged.mock.calls.length > 0;
    logged.mockRestore();

    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe(
      "エラー: 帳簿の処理中に思わぬエラーが起きました (disk I/O error\\u001b[2J\\u000asecond line)。帳簿ファイルのコピーを取ってから、もう一度試してください。\n",
    );
    expect(consoleWasUsed).toBe(false);
  });

  it("words a refusal for the command line instead of asking to reload a screen", async () => {
    const { cwd } = workspace();
    fs.writeFileSync(path.join(cwd, DEFAULT_CLI_FILE), "");
    let stderr = "";
    const changedMeanwhile = {
      messageForDeveloper: "the period changed",
      messageForUser:
        "会計期間の状態が変わったため、この操作はできません。画面を読み込み直してください。",
      originalMessage: "null",
      statusCode: 409,
      code: null,
    };

    const code = await runTerminalClient(
      ["periods", "list"],
      {
        stdout: () => {},
        stdoutIsTerminal: false,
        stderr: (text) => {
          stderr += text;
        },
        cwd,
        env: () => null,
        now: () => new Date("2026-12-31T12:00:00"),
      },
      {
        title: "test",
        version: "0",
        defaultBookFile: DEFAULT_CLI_FILE,
        bookFileEnv: CLI_FILE_ENV,
        defaultUserId: PORTABLE_BOOK_OWNER_USER_ID,
        openBook: async () => ({
          backend: {
            fiscalPeriods: {
              getAll: async () => {
                throw changedMeanwhile;
              },
            },
          } as unknown as OpenkkBackendPort,
          copyFiscalPeriodInto: async () => {},
          readAtOneMoment: (read) => read(),
          close: () => {},
        }),
      },
    );

    expect(code).toBe(1);
    expect(stderr).toBe(
      "エラー: この会計期間の今の段階では、この操作はできません。periods show で段階を確かめてください。\n",
    );
  });

  it("accepts a business rate with up to two decimals and only well-grouped amounts", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    const add = (amount: string, rate: string) =>
      run(
        "entries",
        "add",
        id,
        "--date",
        "2026-04-01",
        "--debit",
        "通信費",
        "--credit",
        "普通預金",
        "--amount",
        amount,
        "--description",
        "回線",
        "--business-rate",
        rate,
        "--json",
      );

    const twoDecimals = await add("1,000", "33.33");
    const rejected = await Promise.all([
      add("1000", "0x10"),
      add("1000", "1e1"),
      add("1000", "33.333"),
      add("1000", " 50"),
      add("1,000000", "50"),
      add("10,00", "50"),
    ]);
    const extraArgument = await run("periods", "list", "extra");

    expect(twoDecimals.code).toBe(0);
    expect(JSON.parse(twoDecimals.stdout)).toMatchObject({
      businessRate: 0.3333,
    });
    expect(rejected.map((result) => result.code)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(extraArgument.code).toBe(2);
    expect(extraArgument.stderr).toContain("extra");
    expect((await run("entries", "list", id)).stdout.split("\n")).toHaveLength(
      2,
    );
  });

  it("refuses repeated options, a dash value without =, and --json where it does nothing, in Japanese", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    const entry = (...extra: string[]) =>
      run(
        "entries",
        "add",
        id,
        "--date",
        "2026-04-01",
        "--debit",
        "通信費",
        "--credit",
        "普通預金",
        "--amount",
        "1000",
        ...extra,
      );

    const repeated = await entry("--description", "回線", "--amount", "2000");
    const dashValue = await entry("--description", "-割引");
    const withEquals = await entry("--description=-割引");
    const jsonOnClosing = await run("closing", "pre", id, "--json");
    const unknown = await run("periods", "list", "--bogus");

    expect(repeated.code).toBe(2);
    expect(repeated.stderr).toContain("--amount が 2 回あります");
    expect(dashValue.code).toBe(2);
    expect(dashValue.stderr).toContain(
      "--description の値が - で始まるときは --description=-割引",
    );
    expect(withEquals.code).toBe(0);
    expect(jsonOnClosing.code).toBe(2);
    expect(jsonOnClosing.stderr).toContain(
      "--json は closing pre では使えません",
    );
    expect(unknown.stderr).toContain("--bogus というオプションはありません");
  });

  it("shows control characters from the book as escapes and warns before writing as another user", async () => {
    const { run } = workspace();
    const id = await startedPeriod(run);
    await run(
      "entries",
      "add",
      id,
      "--date",
      "2026-04-01",
      "--debit",
      "通信費",
      "--credit",
      "普通預金",
      "--amount",
      "1000",
      "--description",
      "回線\u001b[2Jおわり",
    );
    const listed = await run("entries", "list", id);
    const otherUser = await run(
      "--user",
      "someone",
      "periods",
      "create",
      "--name",
      "別の人の期間",
      "--start",
      "2030-01-01",
      "--end",
      "2030-12-31",
    );
    const otherUserList = await run("--user", "someone", "periods", "list");

    expect(listed.stdout).not.toContain("\u001b");
    expect(listed.stdout).toContain("回線\\u001b[2Jおわり");
    expect(otherUser.code).toBe(0);
    expect(otherUser.stderr).toContain("注意: --user someone で書いた期間は");
    expect(otherUserList.stderr).toBe("");
  });

  it("leaves only the book file behind after writing, without a rollback journal", async () => {
    const { cwd, run } = workspace();
    await startedPeriod(run);

    expect(fs.readdirSync(cwd).sort()).toEqual([DEFAULT_CLI_FILE]);
  });

  it("rejects unknown commands and options as usage errors", async () => {
    const { run } = workspace();
    await run("init");

    expect((await run("constructor")).code).toBe(2);
    expect((await run("entries")).code).toBe(2);
    expect((await run("--bogus")).code).toBe(2);
    expect((await run("--help")).stdout).toContain("使い方");
  });

  it("shows the commands and the flow of a year in the help, and the usage of one command with help <command>", async () => {
    const { run } = workspace();

    const overview = await run("--help");
    const ofFixedAssets = await run("help", "fixed-assets");
    const throughOption = await run("fixed-assets", "--help");
    const unknown = await run("help", "ledger");
    const misused = await run("closing", "pre");

    expect(overview.stdout).toMatch(/^オープン会計 CLI\n/);
    expect(overview.stdout).toContain(
      "  fixed-assets   固定資産 (登録・購入の仕訳・売却・廃棄)\n",
    );
    expect(overview.stdout).toContain("1 年の流れ");
    expect(overview.stdout).toContain(
      "コマンドごとの使い方は openkk help <コマンド> で出ます (例: openkk help entries)。",
    );
    expect(overview.stdout).not.toContain("fixed-assets sell");
    expect(ofFixedAssets.stdout).toContain(
      "openkk fixed-assets: 固定資産 (登録・購入の仕訳・売却・廃棄)\n",
    );
    expect(ofFixedAssets.stdout).toContain(
      "  fixed-assets sell <期間id> <資産id>",
    );
    expect(ofFixedAssets.stdout).toContain("固定資産を登録する。");
    expect(ofFixedAssets.stdout).not.toContain("台帳");
    expect(ofFixedAssets.stdout).not.toContain("periods create");
    expect(throughOption.stdout).toBe(ofFixedAssets.stdout);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toMatch(
      /^ledger というコマンドはありません\n\nオープン会計 CLI\n\n使い方:/,
    );
    expect(misused.code).toBe(2);
    expect(misused.stderr).toContain(
      "会計期間の ID を指定してください\n\nオープン会計 CLI\n\nopenkk closing: 仮締め・本締め\n",
    );
    expect(misused.stderr).not.toContain("entries add");
  });
});
