import { formatSignedAmountText } from "../shared/balance-sheet-layout.js";
import {
  buildLandscapePage,
  LANDSCAPE_PAGE_BODY_HEIGHT,
  LANDSCAPE_PAGE_BODY_WIDTH,
} from "./landscape-page.js";
import type { PrintHeading } from "./print-heading.js";
import { buildPrintDocument, escapeHtml } from "./print-shell.js";
import {
  PARTNERS_LISTED_ON_THE_FORM,
  type StatementDetails,
  type StatementDetailsDepreciationOutsideTheLedger,
  type StatementDetailsDepreciationRow,
  type StatementDetailsDepreciationTotals,
  type StatementDetailsPartners,
} from "./statement-details-data.js";

export const STATEMENT_DETAILS_TITLE = "決算書の内訳";
const PAGE_TWO_TITLE = `${STATEMENT_DETAILS_TITLE} (2 ページの表)`;
const PAGE_THREE_TITLE = `${STATEMENT_DETAILS_TITLE} (3 ページの表)`;
const DEPRECIATION_SHEET_TITLE = "減価償却費の計算 (別紙明細)";
const SEE_THE_DEPRECIATION_SHEET = "別紙明細のとおり";
const DEPRECIATION_OUTSIDE_THE_LEDGER_NAME =
  "台帳の外の資産 (仕訳の減価償却費)";
const DEPRECIATION_OUTSIDE_THE_LEDGER_NOTE = "仕訳で入れた分";

const BLUE = "#1D4ED8";
const BLUE_LIGHT = "#EEF5FF";
const TEXT_DARK = "#334155";
const SECTION_TITLE_FONT_SIZE = 10;
const SECTION_TITLE_HEIGHT = 15;
const HEADER_FONT_SIZE = 7.5;
const CELL_FONT_SIZE = 9;
const COLUMN_GAP = 16;
const SECTION_GAP = 12;
const ROW_HEIGHT = 20;
const TALL_ROW_HEIGHT = 26;
const HEADER_HEIGHT = 30;
const DEPRECIATION_HEADER_HEIGHT = 44;
const MONTHLY_COLUMN_WIDTH = 400;
const PARTNER_TABLE_WIDTH = 340;
const BOTTOM_TABLE_WIDTH = (LANDSCAPE_PAGE_BODY_WIDTH - COLUMN_GAP) / 2;
const RIGHT_COLUMN_WIDTH =
  LANDSCAPE_PAGE_BODY_WIDTH - MONTHLY_COLUMN_WIDTH - COLUMN_GAP;
const SPECIAL_CIRCUMSTANCES_WIDTH =
  LANDSCAPE_PAGE_BODY_WIDTH - 2 * PARTNER_TABLE_WIDTH - 2 * COLUMN_GAP;
const DEPRECIATION_ROWS_ON_THE_FORM = 7;
const DEPRECIATION_ROWS_PER_SHEET = Math.floor(
  (LANDSCAPE_PAGE_BODY_HEIGHT -
    SECTION_TITLE_HEIGHT -
    DEPRECIATION_HEADER_HEIGHT -
    ROW_HEIGHT) /
    ROW_HEIGHT,
);
const EMPLOYEE_ROWS = 4;
const RENT_ROWS = 2;
const INTEREST_ROWS = 2;
const PROFESSIONAL_FEE_ROWS = 2;

type Cell = {
  html: string;
  align: "left" | "center" | "right";
  hatched: boolean;
  span: number;
  rowSpan: number;
  wraps: boolean;
};

const PLAIN_CELL = {
  html: "",
  align: "left",
  hatched: false,
  span: 1,
  rowSpan: 1,
  wraps: false,
} as const satisfies Cell;
const BLANK: Cell = PLAIN_CELL;
const HATCHED: Cell = { ...PLAIN_CELL, hatched: true };
const WRAPPED_TEXT_FONT_SIZE = 8;
const WRAPPED_TEXT_LINE_HEIGHT = 1.1;

function textCell(text: string): Cell {
  return { ...PLAIN_CELL, html: escapeHtml(text), wraps: true };
}

function centeredCell(text: string): Cell {
  return { ...PLAIN_CELL, html: escapeHtml(text), align: "center" };
}

function amountCell(amount: number | null): Cell {
  return {
    ...PLAIN_CELL,
    html: amount == null ? "" : escapeHtml(formatSignedAmountText(amount)),
    align: "right",
  };
}

function nonZeroAmountCell(amount: number): Cell {
  return amountCell(amount === 0 ? null : amount);
}

function sectionTitleHtml(title: string): string {
  return `<div style="height:${SECTION_TITLE_HEIGHT}px;font-size:${SECTION_TITLE_FONT_SIZE}px;font-weight:700;color:${BLUE};line-height:1;">○${escapeHtml(title)}</div>`;
}

function tableHtml(input: {
  widths: readonly number[];
  headers: readonly string[] | null;
  headerHeight: number;
  rows: ReadonlyArray<ReadonlyArray<Cell>>;
  rowHeight: number;
}): string {
  const width = input.widths.reduce((sum, columnWidth) => sum + columnWidth, 0);
  const headerHtml =
    input.headers == null
      ? ""
      : `<thead><tr>${input.headers
          .map(
            (header) =>
              `<th style="border:0.8px solid ${BLUE};background:${BLUE_LIGHT};color:${BLUE};font-size:${HEADER_FONT_SIZE}px;font-weight:700;line-height:1.15;height:${input.headerHeight}px;padding:1px 2px;text-align:center;vertical-align:middle;">${escapeHtml(header).replaceAll("\n", "<br>")}</th>`,
          )
          .join("")}</tr></thead>`;
  const bodyHtml = input.rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell) =>
              `<td${cell.span > 1 ? ` colspan="${cell.span}"` : ""}${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ""} style="border:0.8px solid ${BLUE};height:${input.rowHeight}px;padding:1px 4px;font-size:${CELL_FONT_SIZE}px;color:${TEXT_DARK};text-align:${cell.align};vertical-align:middle;overflow:hidden;${cell.wraps ? "" : "white-space:nowrap;text-overflow:ellipsis;"}${cell.hatched ? `background:linear-gradient(to top right,transparent calc(50% - 0.4px),${BLUE} 50%,transparent calc(50% + 0.4px));` : ""}">${cell.wraps ? `<div style="max-height:${input.rowHeight * cell.rowSpan - 2}px;overflow:hidden;font-size:${WRAPPED_TEXT_FONT_SIZE}px;line-height:${WRAPPED_TEXT_LINE_HEIGHT};overflow-wrap:anywhere;">${cell.html}</div>` : cell.html}</td>`,
          )
          .join("")}</tr>`,
    )
    .join("");
  return `<table style="border-collapse:collapse;table-layout:fixed;width:${width}px;"><colgroup>${input.widths
    .map((columnWidth) => `<col style="width:${columnWidth}px">`)
    .join("")}</colgroup>${headerHtml}<tbody>${bodyHtml}</tbody></table>`;
}

function spannedLabelCell(text: string, span: number, rowSpan: number): Cell {
  return {
    ...PLAIN_CELL,
    html: `<span style="color:${BLUE};font-size:${HEADER_FONT_SIZE + 0.5}px;">${escapeHtml(text)}</span>`,
    span,
    rowSpan,
    wraps: rowSpan > 1,
  };
}

function labelCell(text: string): Cell {
  return spannedLabelCell(text, 1, 1);
}

function blankRows(count: number, columns: number): Cell[][] {
  return Array.from({ length: count }, () =>
    Array.from({ length: columns }, () => BLANK),
  );
}

function monthlyTableHtml(details: StatementDetails): string {
  const { monthly } = details;
  return (
    sectionTitleHtml("月別売上（収入）金額及び仕入金額") +
    tableHtml({
      widths: [86, 157, 157],
      headers: ["月", "売上（収入）金額", "仕入金額"],
      headerHeight: 22,
      rowHeight: 21,
      rows: [
        ...monthly.months.map((month) => [
          centeredCell(month.label),
          nonZeroAmountCell(month.sales),
          nonZeroAmountCell(month.purchases),
        ]),
        [labelCell("家事消費等"), BLANK, HATCHED],
        [labelCell("雑収入"), nonZeroAmountCell(monthly.otherRevenue), HATCHED],
        [
          labelCell("計"),
          amountCell(monthly.salesTotal),
          amountCell(monthly.purchasesTotal),
        ],
        [
          labelCell("うち軽減税率対象"),
          nonZeroAmountCell(monthly.reducedRateSales),
          nonZeroAmountCell(monthly.reducedRatePurchases),
        ],
      ],
    })
  );
}

function badDebtAllowanceTableHtml(): string {
  return (
    sectionTitleHtml("貸倒引当金繰入額の計算") +
    tableHtml({
      widths: [24, 266, 110],
      headers: null,
      headerHeight: 0,
      rowHeight: 22,
      rows: [
        [centeredCell("①"), labelCell("個別評価による本年分繰入額"), BLANK],
        [
          centeredCell("②"),
          labelCell("年末における一括評価による貸金の合計額"),
          BLANK,
        ],
        [
          centeredCell("③"),
          labelCell("繰入限度額 (②×5.5% (金融業は3.3%))"),
          BLANK,
        ],
        [centeredCell("④"), labelCell("本年分繰入額"), BLANK],
        [
          centeredCell("⑤"),
          labelCell("本年分の貸倒引当金繰入額 (①＋④)"),
          BLANK,
        ],
      ],
    })
  );
}

function salariesTableHtml(): string {
  return (
    sectionTitleHtml("給料賃金の内訳") +
    tableHtml({
      widths: [120, 36, 46, 96, 96, 110, 129],
      headers: [
        "氏名",
        "年齢",
        "従事\n月数",
        "支給額\n給料賃金",
        "支給額\n賞与",
        "支給額\n合計",
        "所得税及び復興特別所得税\nの源泉徴収税額",
      ],
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows: [
        ...blankRows(EMPLOYEE_ROWS, 7),
        [labelCell("その他（　人分）"), ...Array(6).fill(BLANK)],
        [
          spannedLabelCell("計（延べ従事月数　）", 3, 1),
          ...Array(4).fill(BLANK),
        ],
      ],
    })
  );
}

function familyEmployeeSalariesTableHtml(): string {
  return (
    sectionTitleHtml("専従者給与の内訳") +
    tableHtml({
      widths: [110, 40, 36, 46, 90, 90, 100, 121],
      headers: [
        "氏名",
        "続柄",
        "年齢",
        "従事\n月数",
        "支給額\n給料",
        "支給額\n賞与",
        "支給額\n合計",
        "所得税及び復興特別所得税\nの源泉徴収税額",
      ],
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows: [
        ...blankRows(EMPLOYEE_ROWS, 8),
        [
          spannedLabelCell("計（延べ従事月数　）", 4, 1),
          ...Array(4).fill(BLANK),
        ],
      ],
    })
  );
}

function rentTableHtml(): string {
  const rentCell: Cell = {
    ...PLAIN_CELL,
    html: `<span style="color:${BLUE};font-size:${HEADER_FONT_SIZE}px;">権・更</span><br><span style="color:${BLUE};font-size:${HEADER_FONT_SIZE}px;">賃</span>`,
  };
  return (
    sectionTitleHtml("地代家賃の内訳") +
    tableHtml({
      widths: [220, 120, 160, 133],
      headers: [
        "支払先の住所・氏名",
        "賃借物件",
        "本年中の賃借料・権利金等",
        "左の賃借料のうち\n必要経費算入額",
      ],
      headerHeight: HEADER_HEIGHT,
      rowHeight: TALL_ROW_HEIGHT,
      rows: Array.from({ length: RENT_ROWS }, () => [
        BLANK,
        BLANK,
        rentCell,
        BLANK,
      ]),
    })
  );
}

function blueReturnDeductionTableHtml(details: StatementDetails): string {
  const blockCell = (text: string): Cell => spannedLabelCell(text, 1, 2);
  return (
    sectionTitleHtml("青色申告特別控除額の計算") +
    tableHtml({
      widths: [118, 24, 371, 120],
      headers: null,
      headerHeight: 0,
      rowHeight: 22,
      rows: [
        [
          blockCell(""),
          centeredCell("⑥"),
          labelCell("本年分の不動産所得の金額（赤字のときは 0）"),
          BLANK,
        ],
        [
          centeredCell("⑦"),
          labelCell(
            "青色申告特別控除前の所得金額（損益計算書の㊸欄の金額）（赤字のときは 0）",
          ),
          amountCell(details.incomeForTheBlueReturnDeduction),
        ],
        [
          blockCell("65 万円又は 55 万円の控除を受ける場合"),
          centeredCell("⑧"),
          labelCell("65 万円又は 55 万円と⑥のいずれか少ない方の金額"),
          BLANK,
        ],
        [
          centeredCell("⑨"),
          labelCell(
            "青色申告特別控除額（65 万円又は 55 万円−⑧と⑦のいずれか少ない方の金額）",
          ),
          BLANK,
        ],
        [
          blockCell("上記以外の場合"),
          centeredCell("⑧"),
          labelCell("10 万円と⑥のいずれか少ない方の金額"),
          BLANK,
        ],
        [
          centeredCell("⑨"),
          labelCell(
            "青色申告特別控除額（10 万円−⑧と⑦のいずれか少ない方の金額）",
          ),
          BLANK,
        ],
      ],
    })
  );
}

function partnersTableHtml(
  title: string,
  partnerHeader: string,
  othersLabel: string,
  partners: StatementDetailsPartners,
): string {
  const listedRows = Array.from(
    { length: PARTNERS_LISTED_ON_THE_FORM },
    (_, index): Cell[] => {
      const partner = partners.listed[index];
      return partner == null
        ? [BLANK, BLANK, BLANK, BLANK]
        : [textCell(partner.name), BLANK, BLANK, amountCell(partner.amount)];
    },
  );
  return (
    sectionTitleHtml(title) +
    tableHtml({
      widths: [110, 90, 70, 70],
      headers: [partnerHeader, "所在地", "登録番号\n（法人番号）", "金額"],
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows: [
        ...listedRows,
        [
          spannedLabelCell(othersLabel, 3, 1),
          nonZeroAmountCell(partners.others),
        ],
        [spannedLabelCell("計", 3, 1), amountCell(partners.total)],
      ],
    })
  );
}

function specialCircumstancesHtml(): string {
  const height = HEADER_HEIGHT + (PARTNERS_LISTED_ON_THE_FORM + 2) * ROW_HEIGHT;
  return (
    sectionTitleHtml("本年中における特殊事情") +
    `<div style="width:${SPECIAL_CIRCUMSTANCES_WIDTH}px;height:${height}px;border:0.8px solid ${BLUE};"></div>`
  );
}

const DEPRECIATION_WIDTHS = [
  112, 44, 70, 76, 76, 44, 38, 44, 46, 76, 58, 76, 44, 76, 76, 93,
] as const;

const DEPRECIATION_HEADERS = [
  "減価償却資産\nの名称等\n（繰延資産を含む）",
  "面積\n又は\n数量",
  "取得\n年月",
  "㋑\n取得価額\n（償却保証額）",
  "㋺\n償却の基礎\nになる金額",
  "償却\n方法",
  "耐用\n年数",
  "㋩\n償却率又は\n改定償却率",
  "㋥\n本年中の\n償却期間",
  "㋭\n本年分の\n普通償却費\n（㋺×㋩×㋥）",
  "㋬\n割増（特別）\n償却費",
  "㋣\n本年分の\n償却費合計\n（㋭＋㋬）",
  "㋠\n事業専用\n割合",
  "㋷\n本年分の必要\n経費算入額\n（㋣×㋠）",
  "㋦\n未償却残高\n（期末残高）",
  "摘要",
] as const;

function depreciationRowCells(row: StatementDetailsDepreciationRow): Cell[] {
  return [
    textCell(row.name),
    BLANK,
    centeredCell(row.acquiredIn),
    amountCell(row.acquisitionCost),
    amountCell(row.depreciationBase),
    centeredCell(row.method),
    centeredCell(`${row.usefulLife}年`),
    centeredCell(row.rate),
    centeredCell(`${row.monthsUsed}/12`),
    amountCell(row.ordinaryDepreciation),
    BLANK,
    amountCell(row.depreciationTotal),
    centeredCell(`${row.businessRatePercent}%`),
    amountCell(row.expenseAmount),
    amountCell(row.bookValueAtTheEnd),
    textCell(row.note),
  ];
}

function depreciationOutsideTheLedgerCells(
  outside: StatementDetailsDepreciationOutsideTheLedger,
): Cell[] {
  return [
    textCell(DEPRECIATION_OUTSIDE_THE_LEDGER_NAME),
    BLANK,
    BLANK,
    BLANK,
    BLANK,
    BLANK,
    BLANK,
    BLANK,
    BLANK,
    amountCell(outside.depreciationTotal),
    BLANK,
    amountCell(outside.depreciationTotal),
    BLANK,
    amountCell(outside.expenseAmount),
    BLANK,
    textCell(DEPRECIATION_OUTSIDE_THE_LEDGER_NOTE),
  ];
}

function allDepreciationRowCells(details: StatementDetails): Cell[][] {
  return [
    ...details.depreciationRows.map(depreciationRowCells),
    ...(details.depreciationOutsideTheLedger == null
      ? []
      : [
          depreciationOutsideTheLedgerCells(
            details.depreciationOutsideTheLedger,
          ),
        ]),
  ];
}

function depreciationTotalCells(
  totals: StatementDetailsDepreciationTotals,
): Cell[] {
  return [
    labelCell("計"),
    HATCHED,
    HATCHED,
    HATCHED,
    HATCHED,
    HATCHED,
    HATCHED,
    HATCHED,
    HATCHED,
    amountCell(totals.ordinaryDepreciation),
    BLANK,
    amountCell(totals.depreciationTotal),
    HATCHED,
    amountCell(totals.expenseAmount),
    amountCell(totals.bookValueAtTheEnd),
    HATCHED,
  ];
}

function depreciationTableHtml(
  title: string,
  rows: ReadonlyArray<ReadonlyArray<Cell>>,
): string {
  return (
    sectionTitleHtml(title) +
    tableHtml({
      widths: DEPRECIATION_WIDTHS,
      headers: DEPRECIATION_HEADERS,
      headerHeight: DEPRECIATION_HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows,
    })
  );
}

function depreciationOnTheFormRows(details: StatementDetails): Cell[][] {
  const rows = allDepreciationRowCells(details);
  const columns = DEPRECIATION_WIDTHS.length;
  const listed =
    rows.length <= DEPRECIATION_ROWS_ON_THE_FORM
      ? rows
      : [[spannedLabelCell(SEE_THE_DEPRECIATION_SHEET, columns, 1)]];
  return [
    ...listed,
    ...blankRows(DEPRECIATION_ROWS_ON_THE_FORM - listed.length, columns),
    depreciationTotalCells(details.depreciationTotals),
  ];
}

function depreciationSheetPages(
  details: StatementDetails,
  heading: PrintHeading,
  firstPageNumber: number,
): string[] {
  const rows = allDepreciationRowCells(details);
  if (rows.length <= DEPRECIATION_ROWS_ON_THE_FORM) return [];
  const pages: string[] = [];
  for (
    let start = 0;
    start < rows.length;
    start += DEPRECIATION_ROWS_PER_SHEET
  ) {
    const pageRows = rows.slice(start, start + DEPRECIATION_ROWS_PER_SHEET);
    const isLast = start + DEPRECIATION_ROWS_PER_SHEET >= rows.length;
    pages.push(
      buildLandscapePage(
        DEPRECIATION_SHEET_TITLE,
        heading,
        depreciationTableHtml(
          "減価償却費の計算",
          isLast
            ? [...pageRows, depreciationTotalCells(details.depreciationTotals)]
            : pageRows,
        ),
        firstPageNumber + pages.length,
      ),
    );
  }
  return pages;
}

function interestTableHtml(): string {
  return (
    sectionTitleHtml("利子割引料の内訳（金融機関を除く）") +
    tableHtml({
      widths: [BOTTOM_TABLE_WIDTH - 3 * 106, 106, 106, 106],
      headers: [
        "支払先の住所・氏名",
        "期末現在の借入金等の金額",
        "本年中の利子割引料",
        "左のうち必要経費算入額",
      ],
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows: blankRows(INTEREST_ROWS, 4),
    })
  );
}

function professionalFeesTableHtml(): string {
  return (
    sectionTitleHtml("税理士・弁護士等の報酬・料金の内訳") +
    tableHtml({
      widths: [BOTTOM_TABLE_WIDTH - 3 * 106, 106, 106, 106],
      headers: [
        "支払先の住所・氏名",
        "本年中の報酬等の金額",
        "左のうち必要経費算入額",
        "所得税及び復興特別所得税\nの源泉徴収税額",
      ],
      headerHeight: HEADER_HEIGHT,
      rowHeight: ROW_HEIGHT,
      rows: blankRows(PROFESSIONAL_FEE_ROWS, 4),
    })
  );
}

function pageTwoBodyHtml(details: StatementDetails): string {
  return `<div style="display:flex;gap:${COLUMN_GAP}px;">
<div style="width:${MONTHLY_COLUMN_WIDTH}px;display:flex;flex-direction:column;gap:${SECTION_GAP}px;">
<div>${monthlyTableHtml(details)}</div>
<div>${badDebtAllowanceTableHtml()}</div>
</div>
<div style="width:${RIGHT_COLUMN_WIDTH}px;display:flex;flex-direction:column;gap:${SECTION_GAP}px;">
<div>${salariesTableHtml()}</div>
<div>${familyEmployeeSalariesTableHtml()}</div>
<div>${rentTableHtml()}</div>
<div>${blueReturnDeductionTableHtml(details)}</div>
</div>
</div>`;
}

function pageThreeBodyHtml(details: StatementDetails): string {
  return `<div style="display:flex;flex-direction:column;gap:${SECTION_GAP}px;">
<div style="display:flex;gap:${COLUMN_GAP}px;">
<div>${partnersTableHtml("売上（収入）金額の明細", "売上先名", "上記以外の売上先の計（雑収入を含む）", details.salesByPartner)}</div>
<div>${partnersTableHtml("仕入金額の明細", "仕入先名", "上記以外の仕入先の計", details.purchasesByPartner)}</div>
<div>${specialCircumstancesHtml()}</div>
</div>
<div>${depreciationTableHtml("減価償却費の計算", depreciationOnTheFormRows(details))}</div>
<div style="display:flex;gap:${COLUMN_GAP}px;">
<div>${interestTableHtml()}</div>
<div>${professionalFeesTableHtml()}</div>
</div>
</div>`;
}

export function buildStatementDetailsBody(
  details: StatementDetails,
  heading: PrintHeading,
): string {
  return [
    buildLandscapePage(PAGE_TWO_TITLE, heading, pageTwoBodyHtml(details), 1),
    buildLandscapePage(
      PAGE_THREE_TITLE,
      heading,
      pageThreeBodyHtml(details),
      2,
    ),
    ...depreciationSheetPages(details, heading, 3),
  ].join("");
}

export function buildStatementDetailsDocument(
  details: StatementDetails,
  heading: PrintHeading,
): string {
  return buildPrintDocument({
    title: STATEMENT_DETAILS_TITLE,
    orientation: "landscape",
    body: buildStatementDetailsBody(details, heading),
  });
}
