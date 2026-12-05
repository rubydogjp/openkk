import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const SIGNAL_BEFORE_PLACING = `
import fs from "node:fs";
const rename = fs.renameSync;
fs.renameSync = (fromPath, toPath) => {
  if (String(fromPath).endsWith(".unfinished")) {
    process.kill(process.pid, process.env.OPENKK_TEST_SIGNAL);
  }
  rename(fromPath, toPath);
};
`;

const workspaces: string[] = [];

afterEach(() => {
  for (const dir of workspaces.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function workspace(): {
  cwd: string;
  run: (
    args: string[],
    signal: NodeJS.Signals | null,
  ) => ReturnType<typeof spawnSync>;
} {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-signal-"));
  workspaces.push(cwd);
  const preload = path.join(cwd, "signal-before-placing.mjs");
  fs.writeFileSync(preload, SIGNAL_BEFORE_PLACING);
  return {
    cwd,
    run: (args, signal) =>
      spawnSync(
        process.execPath,
        signal == null ? [BIN, ...args] : ["--import", preload, BIN, ...args],
        {
          cwd,
          encoding: "utf8",
          env: { ...process.env, OPENKK_TEST_SIGNAL: signal ?? "" },
        },
      ),
  };
}

describe("a signal that arrives while the command writes a book file", () => {
  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ] as const)(
    "is not lost while the write runs without yielding: %s ends the command with %i once the file is at its name",
    (signal, exitCode) => {
      const { cwd, run } = workspace();
      expect(run(["init"], null).status).toBe(0);
      const created = run(
        [
          "periods",
          "create",
          "--name",
          "2026年分",
          "--start",
          "2026-01-01",
          "--end",
          "2026-12-31",
          "--json",
        ],
        null,
      );
      const id = (JSON.parse(String(created.stdout)) as { id: string }).id;

      const exported = run(
        ["periods", "export", id, "--out", "2026.openkk"],
        signal,
      );

      expect(exported.status).toBe(exitCode);
      expect(fs.existsSync(path.join(cwd, "2026.openkk"))).toBe(true);
      expect(
        fs.readdirSync(cwd).filter((name) => name.includes(".unfinished")),
      ).toEqual([]);
      expect(
        run(["--file", "2026.openkk", "periods", "list"], null).status,
      ).toBe(0);
    },
  );
});
