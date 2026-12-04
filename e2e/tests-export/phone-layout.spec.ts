import { expect, test } from "@playwright/test";

import { waitUntilBootPhase, waitUntilMovedFromTheStartPage } from "../helpers";

test("keeps notices from covering the account in the menu at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await waitUntilBootPhase(page, "ready");
  await waitUntilMovedFromTheStartPage(page);
  await expect(
    page.getByText("データはこのブラウザの中だけにあります"),
  ).toBeVisible();

  await page.getByRole("button", { name: "メニューを開く" }).click();
  const menu = page.getByRole("dialog", { name: "ナビゲーションメニュー" });
  await expect(menu).toBeVisible();
  await menu
    .getByRole("button", { name: "アカウントメニュー" })
    .click({ trial: true });
});
