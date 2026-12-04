import { describe, expect, it } from "vitest";

import {
  buildOpeningAssetLabels,
  buildOpeningRowAmounts,
  buildOpeningLiabilityLabels,
  fixedAssetOpeningGaps,
  formatOpeningRowAmount,
  hiddenOpeningLines,
  openingAmountsAreValid,
  openingAmountsAreWhole,
  openingAmountsDiffer,
  openingLinesToSave,
  openingRowDisplayLabel,
  padOpeningRowLabels,
  parseOpeningAmount,
  sumOpeningSection,
} from "./opening-rows.js";
import { balanceSheetLayoutOf } from "../shared/balance-sheet-layout.js";

const BS = balanceSheetLayoutOf("jp-2026");

type Line = { accountId: string; amount: number };

function line(accountId: string, amount: number): Line {
  return { accountId, amount };
}

function screenOf(stored: Line[]) {
  const assetLabels = buildOpeningAssetLabels(BS, stored, []);
  const liabilityLabels = buildOpeningLiabilityLabels(BS, stored);
  const shown = buildOpeningRowAmounts(BS, stored);
  const hidden = hiddenOpeningLines(BS, stored, assetLabels, liabilityLabels);
  return {
    assetLabels,
    liabilityLabels,
    shown,
    hidden,
    totals: (amounts: Record<string, string>) => [
      sumOpeningSection("asset", assetLabels, amounts, hidden),
      sumOpeningSection("liability", liabilityLabels, amounts, hidden),
    ],
    savedWith: (changes: Record<string, string>) =>
      openingLinesToSave(
        BS,
        assetLabels,
        liabilityLabels,
        { ...shown, ...changes },
        stored,
      ).map((saved) => [saved.accountId, saved.amount]),
  };
}

function pairs(lines: Line[]) {
  return lines.map(({ accountId, amount }) => [accountId, amount]);
}

describe("row labels", () => {
  it("shows non-standard opening liabilities in otherwise blank rows", () => {
    const labels = buildOpeningLiabilityLabels(BS, [
      line("l:未払費用", 1),
      line("l:前受収益", 1),
      line("l:借入金", 1),
      line("a:敷金", 1),
    ]);

    expect(labels).toEqual(expect.arrayContaining(["未払費用", "前受収益"]));
    expect(labels.filter((label) => label === "借入金")).toHaveLength(1);
    expect(labels).not.toContain("敷金");
  });

  it("puts the lines that have no blank row left on rows added below the blank rows, so the totals are the rows shown", () => {
    const stored = [
      ...Array.from({ length: 15 }, (_, index) =>
        line(`l:任意負債${index + 1}`, 1),
      ),
      line("a:現金", 15),
    ];
    const screen = screenOf(stored);
    const lastBlankRow = BS.rows
      .map((row) => row.liability.kind)
      .lastIndexOf("extra");

    expect(
      screen.liabilityLabels.filter((label) => label.startsWith("任意負債")),
    ).toHaveLength(15);
    expect(screen.liabilityLabels.slice(lastBlankRow + 1)).toEqual([
      "任意負債14",
      "任意負債15",
      "事業主借",
      "元入金",
      "",
    ]);
    expect(screen.hidden).toEqual([]);
    expect(screen.totals(screen.shown)).toEqual([15, 15]);
    expect(screen.savedWith({})).toEqual(expect.arrayContaining(pairs(stored)));
    expect(screen.savedWith({})).toHaveLength(stored.length);
  });

  it("adds a row above 事業主貸 for the seventh asset that has no row, and lines the other side up to it", () => {
    const names = [
      "未収入金",
      "仮払金",
      "立替金",
      "開業費",
      "ソフトウエア",
      "差入保証金",
      "長期前払費用",
    ];
    const screen = screenOf([
      ...names.map((name, index) => line(`a:${name}`, (index + 1) * 10_000)),
      line("l:元入金", 280_000),
    ]);
    const rowCount = Math.max(
      screen.assetLabels.length,
      screen.liabilityLabels.length,
    );

    expect(screen.assetLabels.slice(-8)).toEqual([...names, "事業主貸"]);
    expect(screen.hidden).toEqual([]);
    expect(screen.totals(screen.shown)).toEqual([280_000, 280_000]);
    expect(rowCount).toBe(BS.rows.length + 1);
    expect(padOpeningRowLabels(screen.liabilityLabels, rowCount)).toEqual([
      ...screen.liabilityLabels,
      "",
    ]);
    expect(padOpeningRowLabels(screen.assetLabels, rowCount)).toEqual(
      screen.assetLabels,
    );
  });

  it("gives no blank row to a name whose stored amount is zero", () => {
    const screen = screenOf([
      line("a:現金", 100),
      line("a:ソフトウエア", 0),
      line("l:元入金", 100),
    ]);

    expect(screen.assetLabels).not.toContain("ソフトウエア");
  });

  it("shows a name that is not an account of the master set as a custom one", () => {
    expect(openingRowDisplayLabel(BS, "その他の預金")).toBe("その他の預金");
    expect(openingRowDisplayLabel(BS, "ソフトウエア")).toBe("ソフトウエア");
    expect(openingRowDisplayLabel(BS, "敷金")).toBe("カスタム値(敷金)");
    expect(openingRowDisplayLabel(BS, "")).toBe("");
  });

  it("gives a row to the account of a fixed asset that has no row of its own", () => {
    const labels = buildOpeningAssetLabels(
      BS,
      [],
      ["工具器具備品", "ソフトウエア"],
    );

    expect(labels.filter((label) => label === "工具器具備品")).toHaveLength(1);
    expect(labels).toContain("ソフトウエア");
    expect(
      openingLinesToSave(BS, labels, [], { "a:ソフトウエア": "90" }, []),
    ).toEqual([
      { id: "a:ソフトウエア", accountId: "a:ソフトウエア", amount: 90 },
    ]);
  });
});

describe("buildOpeningRowAmounts", () => {
  it("gathers every deposit, stock and loan account into its row", () => {
    expect(
      buildOpeningRowAmounts(BS, [
        line("a:小口現金", 1),
        line("a:現金", 2),
        line("a:普通預金", 100),
        line("a:その他の預金", 20),
        line("a:貯蓄預金", 10),
        line("a:製品", 100),
        line("a:貯蔵品", 200),
        line("a:前払費用", 40),
        line("a:前渡金", 1000),
        line("a:長期貸付金", 2000),
        line("l:短期借入金", 10000),
        line("l:長期借入金", 20000),
        line("a:敷金", 60),
      ]),
    ).toEqual({
      "a:現金": "3",
      "a:その他の預金": "130",
      "a:棚卸資産": "300",
      "a:前払金": "1040",
      "a:貸付金": "2000",
      "l:借入金": "30000",
      "a:敷金": "60",
    });
  });

  it("nets an account that a carry-over left on the other side into its row, like the printed balance sheet", () => {
    const prepaid = screenOf([
      line("a:現金", 100_000),
      line("a:前払金", 50_000),
      line("l:前払費用", 20_000),
      line("l:元入金", 130_000),
    ]);
    expect(prepaid.shown).toEqual({
      "a:現金": "100000",
      "a:前払金": "30000",
      "l:元入金": "130000",
    });
    expect(prepaid.liabilityLabels).not.toContain("前払費用");
    expect(prepaid.totals(prepaid.shown)).toEqual([130_000, 130_000]);

    const loan = screenOf([
      line("a:普通預金", 2_500_000),
      line("l:借入金", 3_000_000),
      line("a:長期借入金", 500_000),
    ]);
    expect(loan.shown).toEqual({
      "a:その他の預金": "2500000",
      "l:借入金": "2500000",
    });
    expect(loan.assetLabels).not.toContain("長期借入金");
  });

  it("shows a row whose accounts are overdrawn together on the other side, under the name of the row", () => {
    const overdrawn = screenOf([
      line("a:その他の預金", 100_000),
      line("l:普通預金", 130_000),
      line("a:元入金", 30_000),
    ]);

    expect(overdrawn.shown).toEqual({
      "l:その他の預金": "30000",
      "l:元入金": "-30000",
    });
    expect(overdrawn.liabilityLabels).toContain("その他の預金");
    expect(overdrawn.totals(overdrawn.shown)).toEqual([0, 0]);
  });
});

describe("openingLinesToSave", () => {
  describe("a row that holds an account carried under its own name", () => {
    const stored = [
      line("a:現金", 452_000),
      line("a:前払費用", 120_000),
      line("a:前払金", 30_000),
      line("a:貯蔵品", 8_000),
      line("l:元入金", 610_000),
    ];
    const rowLines = (changes: Record<string, string>, row: RegExp) =>
      screenOf(stored)
        .savedWith(changes)
        .filter(([accountId]) => row.test(String(accountId)))
        .sort();

    it("shows the row as one amount", () => {
      expect(screenOf(stored).shown["a:前払金"]).toBe("150000");
    });

    it("keeps that account and puts a raise on the row's own name", () => {
      expect(rowLines({ "a:前払金": "160,000" }, /前払/)).toEqual([
        ["a:前払費用", 120_000],
        ["a:前払金", 40_000],
      ]);
      expect(rowLines({ "a:棚卸資産": "10,000" }, /棚卸資産|貯蔵品/)).toEqual([
        ["a:棚卸資産", 2_000],
        ["a:貯蔵品", 8_000],
      ]);
    });

    it("drops the row's own name when the row comes down to that account", () => {
      expect(rowLines({ "a:前払金": "120,000" }, /前払/)).toEqual([
        ["a:前払費用", 120_000],
      ]);
    });

    it("puts a row lowered below that account on that account, with no line on the other side", () => {
      expect(rowLines({ "a:前払金": "100,000" }, /前払/)).toEqual([
        ["a:前払費用", 100_000],
      ]);
      expect(rowLines({ "a:棚卸資産": "5,000" }, /棚卸資産|貯蔵品/)).toEqual([
        ["a:貯蔵品", 5_000],
      ]);
    });

    it("writes a row that turns to the other side under the row's own name", () => {
      const crossed = [
        line("a:現金", 50_000),
        line("a:前払費用", 10_000),
        line("l:前払金", 30_000),
        line("l:元入金", 30_000),
      ];
      const screen = screenOf(crossed);

      expect(screen.shown["l:前払金"]).toBe("20000");
      expect(
        screen
          .savedWith({ "a:前払金": "5,000" })
          .filter(([accountId]) => /前払/.test(String(accountId))),
      ).toEqual([["l:前払金", 15_000]]);
    });

    it("saves nothing for a row that is cleared", () => {
      expect(rowLines({ "a:前払金": "" }, /前払/)).toEqual([]);
      expect(rowLines({ "a:前払金": "0" }, /前払/)).toEqual([]);
    });
  });

  it("writes a changed inventory row under the row's own name, since 商品 is gathered into it", () => {
    const stored = [
      line("a:現金", 20_000),
      line("a:商品", 80_000),
      line("l:元入金", 100_000),
    ];
    const inventory = (value: string) =>
      screenOf(stored)
        .savedWith({ "a:棚卸資産": value })
        .filter(([accountId]) => /商品|棚卸資産/.test(String(accountId)))
        .sort();

    expect(inventory("80,000")).toEqual([["a:商品", 80_000]]);
    expect(inventory("90,000")).toEqual([["a:棚卸資産", 90_000]]);
    expect(inventory("")).toEqual([]);
  });

  it("saves exactly the stored lines when nothing was edited", () => {
    for (const stored of [
      [
        line("a:普通預金", 100),
        line("a:その他の預金", 20),
        line("l:元入金", 120),
      ],
      [
        line("a:現金", 100_000),
        line("a:前払金", 50_000),
        line("l:前払費用", 20_000),
        line("l:元入金", 130_000),
      ],
      [
        line("a:その他の預金", 100_000),
        line("l:普通預金", 130_000),
        line("a:元入金", 30_000),
      ],
      [line("a:現金", 5), line("l:現金", 2), line("l:未払費用", 3)],
    ]) {
      const saved = screenOf(stored).savedWith({});
      expect(saved).toEqual(expect.arrayContaining(pairs(stored)));
      expect(saved).toHaveLength(stored.length);
    }
  });

  it("stores a typed row under the name of the row", () => {
    const saved = screenOf([]).savedWith({
      "a:現金": "40",
      "a:その他の預金": "500",
      "a:棚卸資産": "60",
      "a:前払金": "70",
      "l:借入金": "80",
      "l:元入金": "590",
    });

    expect(saved).toEqual(
      expect.arrayContaining([
        ["a:現金", 40],
        ["a:その他の預金", 500],
        ["a:棚卸資産", 60],
        ["a:前払金", 70],
        ["l:借入金", 80],
        ["l:元入金", 590],
      ]),
    );
    expect(saved).toHaveLength(6);
  });

  it("stores a row whose amount was changed as that one amount, in place of what the row gathered", () => {
    const screen = screenOf([
      line("a:貯蓄預金", 30),
      line("a:普通預金", 70),
      line("a:納税準備預金", 10),
    ]);

    expect(screen.shown).toEqual({ "a:その他の預金": "110" });
    expect(screen.savedWith({ "a:その他の預金": "150" })).toEqual([
      ["a:その他の預金", 150],
    ]);
    expect(screen.savedWith({ "a:その他の預金": "25" })).toEqual([
      ["a:その他の預金", 25],
    ]);
    expect(screen.savedWith({ "a:その他の預金": "" })).toEqual([]);
  });

  it("stores the changed amount of a row that was netted with an account on the other side", () => {
    const screen = screenOf([
      line("a:普通預金", 500),
      line("l:普通預金", 100),
      line("l:貯蓄預金", 50),
    ]);

    expect(screen.shown).toEqual({ "a:その他の預金": "350" });
    expect(screen.savedWith({ "a:その他の預金": "400" })).toEqual([
      ["a:その他の預金", 400],
    ]);
    expect(screen.savedWith({ "a:その他の預金": "" })).toEqual([]);
  });

  it("stores the edit of an overdrawn row on the side where it is shown", () => {
    const screen = screenOf([
      line("a:その他の預金", 100_000),
      line("l:普通預金", 130_000),
    ]);

    expect(screen.shown).toEqual({ "l:その他の預金": "30000" });
    expect(screen.savedWith({ "l:その他の預金": "10000" })).toEqual([
      ["l:その他の預金", 10_000],
    ]);
    expect(
      screen.savedWith({ "l:その他の預金": "", "a:その他の預金": "5000" }),
    ).toEqual([["a:その他の預金", 5_000]]);
  });

  it("never saves two lines for one account", () => {
    const screen = screenOf([
      line("a:普通預金", 500),
      line("l:普通預金", 100),
      line("a:現金", 10),
      line("l:借入金", 200),
      line("l:元入金", 210),
    ]);
    for (const total of ["", "1", "399", "400", "401", "9999"]) {
      const accountIds = screen
        .savedWith({ "a:その他の預金": total })
        .map(([accountId]) => accountId);
      expect(new Set(accountIds).size).toBe(accountIds.length);
    }
  });
});

describe("fixedAssetOpeningGaps", () => {
  const BOOK_VALUES = new Map([
    ["工具器具備品", 337_501],
    ["ソフトウエア", 90_000],
  ]);
  const labels = buildOpeningAssetLabels(BS, [], [...BOOK_VALUES.keys()]);

  it("tells the rows whose amount differs from the fixed asset register", () => {
    expect(
      fixedAssetOpeningGaps(
        BS,
        BOOK_VALUES,
        new Set(),
        labels,
        { "a:工具器具備品": "337,000", "a:ソフトウエア": "90000" },
        [],
      ),
    ).toEqual([{ label: "工具器具備品", bookValue: 337_501 }]);
    expect(
      fixedAssetOpeningGaps(BS, BOOK_VALUES, new Set(), labels, {}, []),
    ).toEqual([
      { label: "工具器具備品", bookValue: 337_501 },
      { label: "ソフトウエア", bookValue: 90_000 },
    ]);
  });

  it("tells nothing when the amounts match, also for a line the screen has no room to show", () => {
    expect(
      fixedAssetOpeningGaps(
        BS,
        BOOK_VALUES,
        new Set(),
        labels.filter((label) => label !== "ソフトウエア"),
        { "a:工具器具備品": "337501" },
        [{ accountId: "a:ソフトウエア", amount: 90_000 }],
      ),
    ).toEqual([]);
    expect(
      fixedAssetOpeningGaps(BS, new Map(), new Set(), labels, {}, []),
    ).toEqual([]);
  });
});

describe("fixedAssetOpeningGaps with an asset of the old straight-line method", () => {
  it("leaves the whole row of its account out of the check, as its book value is kept by journal", () => {
    const bookValues = new Map([
      ["建物", 1_700_000],
      ["工具器具備品", 337_501],
    ]);
    const labels = buildOpeningAssetLabels(BS, [], [...bookValues.keys()]);

    expect(
      fixedAssetOpeningGaps(
        BS,
        bookValues,
        new Set(["建物"]),
        labels,
        { "a:建物": "1,700,000" },
        [],
      ),
    ).toEqual([{ label: "工具器具備品", bookValue: 337_501 }]);
  });
});

describe("opening balance amount safety", () => {
  it("parses empty and safe integer inputs", () => {
    expect(parseOpeningAmount("")).toBe(0);
    expect(parseOpeningAmount("1,234")).toBe(1234);
  });

  it("does not read a decimal or signed amount as a larger whole number", () => {
    expect(parseOpeningAmount("12,345.00")).toBeNull();
    expect(parseOpeningAmount("-500")).toBeNull();
  });

  it("rejects unsafe individual amounts and totals", () => {
    expect(parseOpeningAmount("9007199254740993")).toBeNull();
    expect(
      sumOpeningSection(
        "asset",
        ["現金", "普通預金"],
        { "a:現金": "4503599627370496", "a:普通預金": "4503599627370496" },
        [],
      ),
    ).toBeNull();
  });
});

describe("a negative capital", () => {
  const NEGATIVE_CAPITAL_LINES = [
    line("a:現金", 100_000),
    line("l:借入金", 300_000),
    line("a:元入金", 200_000),
  ];

  it("shows a stored negative capital on the 元入金 row, not as an asset row", () => {
    const screen = screenOf(NEGATIVE_CAPITAL_LINES);

    expect(screen.shown).toEqual({
      "a:現金": "100000",
      "l:借入金": "300000",
      "l:元入金": "-200000",
    });
    expect(screen.assetLabels).not.toContain("元入金");
    expect(screen.hidden).toEqual([]);
    expect(formatOpeningRowAmount("l:元入金", "-200000")).toBe("△200,000");
    expect(formatOpeningRowAmount("a:現金", "100000")).toBe("100,000");
  });

  it("tells a too large amount apart from an amount that is not a whole number", () => {
    const tooLarge = {
      "a:現金": "9,007,199,254,740,993",
      "l:元入金": "△9007199254740993",
    };

    expect(openingAmountsAreWhole(tooLarge)).toBe(true);
    expect(openingAmountsAreValid(tooLarge)).toBe(false);
    expect(openingAmountsAreWhole({ "a:現金": "1.5" })).toBe(false);
    expect(openingAmountsAreWhole({ "l:元入金": "△" })).toBe(true);
    expect(openingAmountsAreValid({ "l:元入金": "△" })).toBe(true);
  });

  it("takes - or △ only on the 元入金 row and balances with it", () => {
    const screen = screenOf(NEGATIVE_CAPITAL_LINES);
    const amounts = { "l:借入金": "300,000", "l:元入金": "△200,000" };

    expect(openingAmountsAreValid(amounts)).toBe(true);
    expect(openingAmountsAreValid({ "l:元入金": "-200000" })).toBe(true);
    for (const sign of ["−", "－", "ー", "‐", "–", "—", "―", "▲"]) {
      expect(
        screen
          .savedWith({ "l:借入金": "300,000", "l:元入金": `${sign}200000` })
          .find(([accountId]) => accountId === "a:元入金"),
      ).toEqual(["a:元入金", 200_000]);
    }
    expect(openingAmountsAreValid({ "a:現金": "-100000" })).toBe(false);
    expect(openingAmountsAreWhole({ "a:現金": "-100000" })).toBe(false);
    expect(
      sumOpeningSection("liability", screen.liabilityLabels, amounts, []),
    ).toBe(100_000);
    expect(screen.savedWith(amounts)).toEqual(
      expect.arrayContaining([
        ["a:元入金", 200_000],
        ["l:借入金", 300_000],
        ["a:現金", 100_000],
      ]),
    );
    expect(screen.savedWith({ "l:元入金": "50000" })).toEqual(
      expect.arrayContaining([["l:元入金", 50_000]]),
    );
    expect(
      screen
        .savedWith({ "l:元入金": "50000" })
        .some(([accountId]) => accountId === "a:元入金"),
    ).toBe(false);
  });
});

describe("openingAmountsDiffer", () => {
  it("calls amounts typed over the saved ones unsaved, but not the same amounts written another way", () => {
    const saved = { "a:現金": "50,000", "l:元入金": "50,000" };

    expect(openingAmountsDiffer({ ...saved }, saved)).toBe(false);
    expect(
      openingAmountsDiffer({ "a:現金": "50000", "l:元入金": "50000" }, saved),
    ).toBe(false);
    expect(openingAmountsDiffer({ ...saved, "a:普通預金": "0" }, saved)).toBe(
      false,
    );
    expect(openingAmountsDiffer({ ...saved, "a:現金": "60,000" }, saved)).toBe(
      true,
    );
    expect(
      openingAmountsDiffer({ ...saved, "a:普通預金": "1,000" }, saved),
    ).toBe(true);
  });
});
