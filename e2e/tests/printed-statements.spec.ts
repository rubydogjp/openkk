import { expect, test } from "@playwright/test";

const ROW_LESS_ASSETS = 6;
const ROW_LESS_LIABILITIES = 13;
const A4_LANDSCAPE_HEIGHT = 794;

function longName(index: number): string {
  return `前の版から引き継いだとても長い名前の科目その${index}`;
}

test("prints every row of the balance sheet with its total when long names make the rows taller than one sheet", async ({
  page,
}) => {
  const {
    balanceSheetLayoutOf,
    buildFinancialStatementsDocument,
    buildPrintHeading,
    computeFsAggregate,
    profitAndLossLayoutOf,
  } = await import("@rubydogjp/openkk-driver");
  const assets = Array.from({ length: ROW_LESS_ASSETS }, (_, index) => ({
    id: `a:${longName(index)}`,
    accountId: `a:${longName(index)}`,
    amount: 1_000,
  }));
  const liabilities = Array.from(
    { length: ROW_LESS_LIABILITIES },
    (_, index) => ({
      id: `l:${longName(index + ROW_LESS_ASSETS)}`,
      accountId: `l:${longName(index + ROW_LESS_ASSETS)}`,
      amount: 100,
    }),
  );
  const capital = ROW_LESS_ASSETS * 1_000 - ROW_LESS_LIABILITIES * 100;
  const aggregate = computeFsAggregate({
    entries: [],
    openingBalanceLines: [
      ...assets,
      ...liabilities,
      { id: "l:元入金", accountId: "l:元入金", amount: capital },
    ],
    balanceSheet: balanceSheetLayoutOf("jp-2026"),
    profitAndLoss: profitAndLossLayoutOf("jp-2026"),
  });
  await page.setContent(
    buildFinancialStatementsDocument(
      aggregate,
      buildPrintHeading({
        fiscalPeriodName: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        preparedOn: new Date(2027, 1, 10),
        provisional: false,
      }),
    ),
  );

  const balanceSheetPage = page.locator(".bk-page").nth(1);
  const rows = balanceSheetPage.locator("tr");
  const total = rows.last();
  await expect(total).toContainText("合計");
  await expect(total).toContainText("6,000");
  await expect(rows.filter({ hasText: "元入金" })).toContainText(
    capital.toLocaleString("en-US"),
  );
  const pageBox = (await balanceSheetPage.boundingBox())!;
  const totalBox = (await total.boundingBox())!;
  const pageNumberBox = (await balanceSheetPage
    .getByText("− 2 −", { exact: true })
    .boundingBox())!;
  expect(totalBox.y + totalBox.height).toBeLessThanOrEqual(pageNumberBox.y);
  expect(pageNumberBox.y + pageNumberBox.height).toBeLessThanOrEqual(
    pageBox.y + pageBox.height,
  );
  expect(
    await balanceSheetPage.evaluate(
      (element) => element.scrollHeight <= element.clientHeight,
    ),
  ).toBe(true);
});

test("keeps each page of an ordinary statement on one sheet", async ({
  page,
}) => {
  const {
    balanceSheetLayoutOf,
    buildFinancialStatementsDocument,
    buildPrintHeading,
    computeFsAggregate,
    profitAndLossLayoutOf,
  } = await import("@rubydogjp/openkk-driver");
  await page.setContent(
    buildFinancialStatementsDocument(
      computeFsAggregate({
        entries: [],
        openingBalanceLines: [
          { id: "a:現金", accountId: "a:現金", amount: 100_000 },
          { id: "a:長期前払費用", accountId: "a:長期前払費用", amount: 20_000 },
          { id: "l:元入金", accountId: "l:元入金", amount: 120_000 },
        ],
        balanceSheet: balanceSheetLayoutOf("jp-2026"),
        profitAndLoss: profitAndLossLayoutOf("jp-2026"),
      }),
      buildPrintHeading({
        fiscalPeriodName: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        preparedOn: new Date(2027, 1, 10),
        provisional: false,
      }),
    ),
  );

  const pages = page.locator(".bk-page");
  await expect(pages).toHaveCount(2);
  for (const index of [0, 1]) {
    expect((await pages.nth(index).boundingBox())!.height).toBe(
      A4_LANDSCAPE_HEIGHT,
    );
  }
});
