import { test, expect, type Page } from "@playwright/test";

const BROWSER_STORAGE_NOTICE = "ブラウザが帳簿のデータを消すことがある";

test("explains why and how to add the app where the browser can add it", async ({
  page,
}) => {
  await page.goto("/install");
  await expect(
    page.getByRole("heading", { name: "オープン会計をインストール" }),
  ).toBeVisible();
  await expect(
    page.getByText("インストールせずにブラウザで使うこともできます", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(BROWSER_STORAGE_NOTICE, { exact: false }),
  ).toBeVisible();
  await offerInstall(page, "accepted");
  await expect(page.getByRole("status")).toContainText(
    "下のボタンからホーム画面に追加できます",
  );
  await expect(
    page.getByRole("button", { name: "ブラウザで開く" }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "ホーム画面に追加", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "ホーム画面に追加済みです",
  );
  await expect(
    page.getByRole("button", { name: "アプリを開く" }),
  ).toBeEnabled();
  await expect(
    page.getByText(BROWSER_STORAGE_NOTICE, { exact: false }),
  ).toBeHidden();
});

test("starts in the browser when adding the app is cancelled", async ({
  page,
}) => {
  await page.goto("/install");
  await expect(page.getByRole("status")).toBeVisible();
  await offerInstall(page, "dismissed");
  await page
    .getByRole("button", { name: "ホーム画面に追加", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "追加をキャンセルしました",
  );
  await page.getByRole("button", { name: "ブラウザで開く" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
});

test("points to the browser menu, or to using the browser, where the button cannot add the app", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "install", { value: undefined });
  });
  await page.goto("/install");
  await expect(page.getByRole("status")).toContainText("ブラウザのメニューの");
  await expect(page.getByRole("status")).toContainText("「Dock に追加」");
  await expect(
    page.getByRole("button", { name: "ホーム画面に追加", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "ブラウザで開く" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
});

async function offerInstall(page: Page, outcome: "accepted" | "dismissed") {
  await page.evaluate((outcome) => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome }),
    });
    window.dispatchEvent(event);
  }, outcome);
}
