import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OUTPUT_DIR = path.join(__dirname, "..", "v26.1.12");
const SQLITE_WASM_DIR = path.resolve(
  process.env.FIXTURE_RELEASE_DIR!,
  "node_modules/@sqlite.org/sqlite-wasm",
);
const ENTRIES_2025_FILE = path.join(__dirname, "entries-2025.json");
const ENTRIES_2026_FILE = path.join(__dirname, "entries-2026.json");
const CLOSED_2025_ZIP = "archive-2025-closed.zip";
const CARRIED_2026_ZIP = "archive-2026-carried.zip";
const READER_PATH = "/__fixture-reader/";
const READER_WORKER = `
import sqlite3InitModule from "${READER_PATH}sqlite-wasm/index.mjs";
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

async function waitUntilSettled(page: Page) {
  await page.waitForSelector('html[data-openkk-busy="0"]', { timeout: 60_000 });
}

async function clickButton(page: Page, name: string) {
  await waitUntilSettled(page);
  const dialog = page.locator(".bk-dialog-card");
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.getByRole("button", { name }).click();
    return;
  }
  await page.getByRole("button", { name }).last().click();
}

async function expectStep(page: Page, title: string) {
  await expect(page.getByRole("heading", { name: title })).toBeVisible({
    timeout: 15_000,
  });
}

async function openFiscalPeriodList(page: Page) {
  await page
    .getByRole("button", { name: /年分|期間 未選択/ })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "リストを開く" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
}

async function openFixedAssets(page: Page) {
  await page.getByRole("link", { name: "補助" }).click();
  await page
    .getByRole("button", { name: /固定資産 数年かけて費用になる資産/ })
    .click();
}

async function addFixedAsset(
  page: Page,
  input: {
    name: string;
    acquisitionDate: string;
    acquisitionCost: string;
    usefulLife: string;
  },
) {
  await page.getByRole("button", { name: "追加" }).click();
  const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel("名称").fill(input.name);
  await drawer.getByLabel("取得日").fill(input.acquisitionDate);
  await drawer.getByLabel("取得価額").fill(input.acquisitionCost);
  await drawer.getByLabel("耐用年数 (年)").fill(input.usefulLife);
  await clickButton(page, "保存");
  await expect(drawer).not.toBeVisible({ timeout: 5_000 });
  await expect(page.getByText(input.name)).toBeVisible();
}

async function disposeFixedAsset(
  page: Page,
  name: string,
  input: {
    status: "売却済" | "廃棄済";
    disposalDate: string;
    price: string | null;
  },
) {
  await page.getByText(name).click();
  const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel("状態").selectOption(input.status);
  await drawer.getByLabel("処分日").fill(input.disposalDate);
  if (input.price != null) await drawer.getByLabel("売却額").fill(input.price);
  await clickButton(page, "保存");
  await expect(drawer).not.toBeVisible({ timeout: 5_000 });
}

async function closeAndOpenTheNextPeriod(page: Page) {
  await page.getByRole("link", { name: "手順" }).click();
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  const confirmedBeforeTheEnd = page
    .locator(".bk-dialog-card")
    .getByRole("button", { name: "実行する" });
  if (
    await confirmedBeforeTheEnd
      .waitFor({ state: "visible", timeout: 3_000 })
      .then(
        () => true,
        () => false,
      )
  ) {
    await confirmedBeforeTheEnd.click();
  }
  await expect(page.getByText("記録終了")).toBeVisible();
  await page.getByRole("button", { name: "次の手順へ" }).click({ force: true });
  await expectStep(page, "本締め");
  await clickButton(page, "本締めを実行");
  await clickButton(page, "実行する");
  await expect(page.getByText("財務諸表の概要")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("link", { name: "手順" }).click();
  await expectStep(page, "書類を受け取る");
  await clickButton(page, "全て受け取りました");
  await expectStep(page, "次の期間へ");
  await clickButton(page, "次期を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "日々の仕訳");
}

async function archivePeriod(page: Page, name: RegExp, zipName: string) {
  await openFiscalPeriodList(page);
  await page.getByRole("button", { name }).first().click();
  await expectStep(page, "次の期間へ");
  const download = page.waitForEvent("download");
  await clickButton(page, "圧縮保存");
  const zipPath = await (await download).path();
  await expect(page.getByText("圧縮保存済み").first()).toBeVisible();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.copyFileSync(zipPath, path.join(OUTPUT_DIR, zipName));
}

async function importEntries(page: Page, file: string) {
  await page.getByRole("link", { name: "仕訳" }).click();
  await page.getByRole("button", { name: "ファイル" }).click();
  await page.locator('input[type="file"][accept*=".json"]').setInputFiles(file);
  await expect(page.getByText(/取り込みました/)).toBeVisible();
}

async function readDatabase(page: Page): Promise<Buffer> {
  await page.context().route(`**${READER_PATH}**`, async (route) => {
    const relative = new URL(route.request().url()).pathname.slice(
      READER_PATH.length,
    );
    if (relative === "") {
      await route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>fixture reader</title>",
      });
      return;
    }
    if (relative === "worker.mjs") {
      await route.fulfill({
        contentType: "text/javascript",
        body: READER_WORKER,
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
  await page.goto("about:blank");
  const reader = await page.context().newPage();
  await reader.goto(READER_PATH);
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
  }, `${READER_PATH}worker.mjs`);
  await reader.close();
  expect(read.names).toEqual(["/openkk.sqlite3"]);
  return Buffer.from(read.bytes!);
}

test("writes the books of archived, restored, carried, journalizing and pre-opening periods with v26.1.12", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.clock.install({ time: new Date("2025-12-31T10:00:00+09:00") });
  await page.addInitScript(() => {
    window.print = () => {};
  });

  await page.goto("/fiscal-periods");
  await expect(page.getByText("期間がありません")).toBeVisible();
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await clickButton(page, "作成する");
  await expect(page).toHaveURL(/\/steps/);

  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await clickButton(page, "保存して次へ");
  await expectStep(page, "日々の仕訳");
  await importEntries(page, ENTRIES_2025_FILE);

  await openFixedAssets(page);
  await addFixedAsset(page, {
    name: "ノートパソコン",
    acquisitionDate: "2025-02-15",
    acquisitionCost: "240000",
    usefulLife: "4",
  });
  await addFixedAsset(page, {
    name: "カメラ",
    acquisitionDate: "2025-01-05",
    acquisitionCost: "300000",
    usefulLife: "5",
  });
  await addFixedAsset(page, {
    name: "デスク",
    acquisitionDate: "2025-01-20",
    acquisitionCost: "150000",
    usefulLife: "8",
  });
  await disposeFixedAsset(page, "カメラ", {
    status: "売却済",
    disposalDate: "2025-11-30",
    price: "200000",
  });
  await disposeFixedAsset(page, "デスク", {
    status: "廃棄済",
    disposalDate: "2025-10-31",
    price: null,
  });

  await closeAndOpenTheNextPeriod(page);
  await importEntries(page, ENTRIES_2026_FILE);
  await page.getByRole("link", { name: "補助" }).click();
  await page
    .getByRole("button", { name: /再振替 一時的な調整に使う特別な仕訳データ/ })
    .click();
  await page.getByRole("button", { name: "追加" }).click();
  const reversal = page.getByRole("dialog", { name: "仕訳の編集" });
  await expect(reversal).toBeVisible();
  await reversal.getByLabel("摘要").fill("前払いの家賃の再振替");
  await reversal.locator(".bk-amount-input").first().fill("30000");
  await reversal.locator(".bk-amount-input").last().fill("30000");
  await clickButton(page, "保存");
  await expect(reversal).not.toBeVisible({ timeout: 5_000 });

  await page.clock.setSystemTime(new Date("2027-01-15T10:00:00+09:00"));
  await page.goto("/steps");
  await closeAndOpenTheNextPeriod(page);

  await archivePeriod(page, /^2025年分/, CLOSED_2025_ZIP);
  await openFiscalPeriodList(page);
  await page.getByRole("button", { name: "ファイル" }).click();
  await page.getByRole("button", { name: "圧縮済みのファイルを選択" }).click();
  await page
    .locator('input[type="file"][accept*=".zip"]')
    .setInputFiles(path.join(OUTPUT_DIR, CLOSED_2025_ZIP));
  await expectStep(page, "次の期間へ");
  await archivePeriod(page, /^2026年分/, CARRIED_2026_ZIP);

  await page.clock.setSystemTime(new Date("2028-06-01T10:00:00+09:00"));
  await page.goto("/fiscal-periods");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");
  await waitUntilSettled(page);

  fs.writeFileSync(
    path.join(OUTPUT_DIR, "openkk.sqlite3"),
    await readDatabase(page),
  );
});
