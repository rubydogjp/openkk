import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page } from "@playwright/test";

import { tempFilePath } from "./helpers";

export const LEGACY_SEED_PATH = "/__legacy-seed/";
const SQLITE_WASM_DIR = path.resolve(
  "node_modules/@sqlite.org/sqlite-wasm/dist",
);
export const RELEASE_FIXTURE_DIR = path.resolve("test/legacy-fixtures/v26.3.1");
export const UNFINISHED_WRITE_MARK = "書きかけ";
const LAST_SCHEMA_VERSION_OF_PREVIOUS_VERSIONS = 5;
const LEGACY_SEED_WORKER = `
import sqlite3InitModule from "${LEGACY_SEED_PATH}sqlite-wasm/index.mjs";
self.onmessage = async (event) => {
  try {
    const sqlite3 = await sqlite3InitModule();
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "openkk" });
    new pool.OpfsSAHPoolDb("openkk.sqlite3").close();
    const [legacyName] = pool.getFileNames();
    pool.importDb(legacyName, event.data.bytes);
    if (event.data.leavesWriteUnfinished) {
      const db = new pool.OpfsSAHPoolDb("openkk.sqlite3");
      db.exec("PRAGMA cache_size = 4");
      db.exec("BEGIN");
      db.exec("UPDATE entries SET description = description || ' ${UNFINISHED_WRITE_MARK} ' || hex(randomblob(600))");
      db.exec("UPDATE entry_lines SET partner_name = '${UNFINISHED_WRITE_MARK} ' || hex(randomblob(300))");
    } else {
      pool.pauseVfs();
    }
    self.postMessage({ ok: true, names: pool.getFileNames(), error: null });
  } catch (error) {
    self.postMessage({ ok: false, names: [], error: String(error) });
  }
};
`;
const LEGACY_READ_WORKER = `
import sqlite3InitModule from "${LEGACY_SEED_PATH}sqlite-wasm/index.mjs";
self.onmessage = async () => {
  try {
    const sqlite3 = await sqlite3InitModule();
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "openkk" });
    const names = pool.getFileNames();
    const bytes = names.length === 1 ? pool.exportFile(names[0]) : null;
    pool.pauseVfs();
    self.postMessage({ ok: true, names, bytes, error: null });
  } catch (error) {
    self.postMessage({ ok: false, names: [], bytes: null, error: String(error) });
  }
};
`;
const LEGACY_WORKERS: Record<string, string> = {
  "worker.mjs": LEGACY_SEED_WORKER,
  "read-worker.mjs": LEGACY_READ_WORKER,
};

export async function seedLegacyDatabase(page: Page, bytes: Buffer) {
  expectWrittenByAPreviousVersion(bytes);
  await seedLegacyPool(page, bytes, false);
}

export async function seedLegacyDatabaseWithUnfinishedWrite(
  page: Page,
  bytes: Buffer,
): Promise<string[]> {
  return seedLegacyPool(page, bytes, true);
}

async function seedLegacyPool(
  page: Page,
  bytes: Buffer,
  leavesWriteUnfinished: boolean,
): Promise<string[]> {
  await page.context().route(`**${LEGACY_SEED_PATH}**`, async (route) => {
    const relative = new URL(route.request().url()).pathname.slice(
      LEGACY_SEED_PATH.length,
    );
    if (relative === "") {
      await route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>legacy seed</title>",
      });
      return;
    }
    const workerBody = LEGACY_WORKERS[relative];
    if (workerBody != null) {
      await route.fulfill({
        contentType: "text/javascript",
        body: workerBody,
      });
      return;
    }
    const file = path.join(
      SQLITE_WASM_DIR,
      relative.replace(/^sqlite-wasm\//, ""),
    );
    await route.fulfill({
      path: file,
      contentType: file.endsWith(".wasm")
        ? "application/wasm"
        : "text/javascript",
    });
  });
  await page.goto(LEGACY_SEED_PATH);
  return page.evaluate(
    async ({ workerUrl, data, leavesWriteUnfinished }) => {
      const worker = new Worker(workerUrl, { type: "module" });
      const names = await new Promise<string[]>((resolve, reject) => {
        worker.onmessage = (
          event: MessageEvent<{
            ok: boolean;
            names: string[];
            error: string | null;
          }>,
        ) => {
          if (event.data.ok) resolve(event.data.names);
          else reject(new Error(event.data.error ?? "seed failed"));
        };
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage({
          bytes: new Uint8Array(data),
          leavesWriteUnfinished,
        });
      });
      worker.terminate();
      return names;
    },
    {
      workerUrl: `${LEGACY_SEED_PATH}worker.mjs`,
      data: [...bytes],
      leavesWriteUnfinished,
    },
  );
}

export async function readLegacyDatabase(
  page: Page,
): Promise<{ names: string[]; bytes: Uint8Array }> {
  const reader = await page.context().newPage();
  try {
    await reader.goto(LEGACY_SEED_PATH);
    const read = await reader.evaluate(async (workerUrl) => {
      const worker = new Worker(workerUrl, { type: "module" });
      const result = await new Promise<{
        names: string[];
        bytes: number[] | null;
      }>((resolve, reject) => {
        worker.onmessage = (
          event: MessageEvent<{
            ok: boolean;
            names: string[];
            bytes: Uint8Array | null;
            error: string | null;
          }>,
        ) => {
          if (!event.data.ok) {
            reject(new Error(event.data.error ?? "read failed"));
            return;
          }
          resolve({
            names: event.data.names,
            bytes: event.data.bytes == null ? null : [...event.data.bytes],
          });
        };
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage(null);
      });
      worker.terminate();
      return result;
    }, `${LEGACY_SEED_PATH}read-worker.mjs`);
    if (read.bytes == null) {
      throw new Error(`the previous version holds ${read.names.join(", ")}`);
    }
    return { names: read.names, bytes: new Uint8Array(read.bytes) };
  } finally {
    await reader.close();
  }
}

export function schemaVersionOf(bytes: Uint8Array): unknown {
  const filePath = tempFilePath("openkk.sqlite3");
  fs.writeFileSync(filePath, bytes);
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    return database
      .prepare("SELECT value FROM openkk_meta WHERE key = 'schema_version'")
      .get()?.value;
  } finally {
    database.close();
  }
}

function expectWrittenByAPreviousVersion(bytes: Buffer) {
  let schemaVersion: unknown;
  try {
    schemaVersion = schemaVersionOf(bytes);
  } catch {
    return;
  }
  if (schemaVersion == null) return;
  expect(Number(schemaVersion)).toBeLessThanOrEqual(
    LAST_SCHEMA_VERSION_OF_PREVIOUS_VERSIONS,
  );
}
