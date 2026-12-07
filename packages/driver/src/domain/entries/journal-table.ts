import { AppError } from "../shared/app-error.js";
import {
  firstCsvLine,
  formatCsv,
  isBlankCsvRow,
  parseCsv,
  protectSpreadsheetFormula,
  stripByteOrderMark,
  unprotectSpreadsheetFormula,
} from "../shared/csv.js";
import {
  halfWidthDigits,
  formatAmount,
  formatBusinessRatePercent,
  normalizeBusinessRateInput,
  parseAmount,
  parseIsoLocalDate,
  weekdayJa,
} from "../shared/parse-utils.js";
import { MAX_TEXT_FIELD_LENGTH } from "../shared/text-limits.js";
import {
  categoryTextValue,
  customCategoryLabel,
  findCategoryByName,
  isCustomCategoryLabel,
} from "./category-resolution.js";
import {
  buildBookAccountLabels,
  type SectionedBookAccount,
} from "./book-account.js";
import {
  assertEntryImportCsvRowCount,
  assertEntryImportLineCount,
  assertEntryImportSize,
  MAX_ENTRY_IMPORT_ITEMS,
  MAX_ENTRY_LINES,
} from "./entry-limits.js";
import {
  entryRecordToImportPayload,
  type EntryInputRecord,
  type EntryLineMaster,
} from "./entry-input-mapping.js";
import {
  entrySharedLineValues,
  entryToVisualPairs,
  OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  OUT_OF_SCOPE_TAX_CATEGORY_ID,
  type EntryLine,
  type EntryRecord,
} from "./entry-record.js";
import { isMaterializedVirtualEntry } from "./virtual-entries.js";

export type JournalTableRow = {
  entryNumber: string;
  date: string;
  debitAccount: string;
  debitAmount: string;
  creditAccount: string;
  creditAmount: string;
  description: string;
  partner: string;
  taxCategory: string;
  businessCategory: string;
  businessRate: string;
};

export type JournalTableFileRow = JournalTableRow & { rowNumber: number };

export type JournalTableMaster = {
  accounts: ReadonlyArray<SectionedBookAccount>;
  otherAccounts: ReadonlyArray<SectionedBookAccount>;
  taxCategories: ReadonlyArray<{ id: string; name: string }>;
  businessCategories: ReadonlyArray<{ id: string; name: string }>;
};

export type JournalTableProblem = { rowNumber: number; message: string };

export type JournalTableReadResult =
  | { ok: true; entries: EntryRecord[] }
  | { ok: false; problems: JournalTableProblem[]; problemCount: number };

export type JournalTableChanges = {
  added: EntryRecord[];
  changed: Array<{ current: EntryRecord; next: EntryRecord }>;
  removed: EntryRecord[];
  unchangedCount: number;
};

export type JournalTableOperations = {
  removeIds: string[];
  updates: Array<{ id: string; input: EntryInputRecord }>;
  creates: EntryInputRecord[];
};

export const JOURNAL_TABLE_FIELDS = [
  "date",
  "debitAccount",
  "debitAmount",
  "creditAccount",
  "creditAmount",
  "description",
  "partner",
  "taxCategory",
  "businessCategory",
  "businessRate",
  "entryNumber",
] as const satisfies ReadonlyArray<keyof JournalTableRow>;

export const JOURNAL_TABLE_HEADERS: Record<keyof JournalTableRow, string> = {
  entryNumber: "仕訳番号",
  date: "日付",
  debitAccount: "借方科目",
  debitAmount: "借方金額",
  creditAccount: "貸方科目",
  creditAmount: "貸方金額",
  description: "摘要",
  partner: "取引先",
  taxCategory: "税区分",
  businessCategory: "事業区分",
  businessRate: "事業割合",
};

const REQUIRED_FIELDS: ReadonlyArray<keyof JournalTableRow> = [
  "date",
  "debitAccount",
  "debitAmount",
  "creditAccount",
  "creditAmount",
  "description",
];
const COMPARED_FIELDS = JOURNAL_TABLE_FIELDS.filter(
  (field) => field !== "entryNumber",
);
const MAX_REPORTED_PROBLEMS = 100;
export const MAX_ENTRY_NUMBER_LENGTH = 100;
const NUL_CHARACTER = "\u0000";

export function journalEntryNumber(entry: {
  id: string;
  localId: string | null;
}): string {
  return entry.localId ?? entry.id;
}

export type JournalTableEntryRow = {
  entryId: string;
  row: JournalTableRow;
};

export function buildJournalTableEntryRows(
  entries: ReadonlyArray<EntryRecord>,
  master: JournalTableMaster,
): JournalTableEntryRow[] {
  const labels = journalTableAccountLabels(master);
  return entries
    .filter((entry) => !isMaterializedVirtualEntry(entry))
    .flatMap((entry) =>
      entryRows(entry, labels).map((row) => ({ entryId: entry.id, row })),
    );
}

export function buildJournalTableRowsOfEntry(
  entry: EntryRecord,
  master: JournalTableMaster,
): JournalTableRow[] {
  return entryRows(entry, journalTableAccountLabels(master));
}

export function buildJournalTableRows(
  entries: ReadonlyArray<EntryRecord>,
  master: JournalTableMaster,
): JournalTableRow[] {
  return buildJournalTableEntryRows(entries, master).map(({ row }) => row);
}

export function findDuplicatedEntryNumber(
  entries: ReadonlyArray<EntryRecord>,
): string | null {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (isMaterializedVirtualEntry(entry)) continue;
    const entryNumber = journalEntryNumber(entry);
    if (seen.has(entryNumber)) return entryNumber;
    seen.add(entryNumber);
  }
  return null;
}

function amountTextAsStored(amount: string): string {
  const stored = Number(amount.replaceAll(",", ""));
  return String(Number.isFinite(stored) ? stored : 0);
}

function entryRows(
  entry: EntryRecord,
  labels: ReadonlyMap<string, string>,
): JournalTableRow[] {
  const accountLabel = (line: EntryLine | null) =>
    line == null
      ? ""
      : (labels.get(line.bookAccountId ?? "") ?? line.accountName);
  const amount = (line: EntryLine | null) =>
    line == null ? "" : amountTextAsStored(line.amount);
  const shared = entrySharedLineValues(entry);
  return entryToVisualPairs(entry).map((pair) => ({
    date: entry.date,
    debitAccount: accountLabel(pair.debit),
    debitAmount: amount(pair.debit),
    creditAccount: accountLabel(pair.credit),
    creditAmount: amount(pair.credit),
    description: entry.description,
    partner: shared.partnerName ?? "",
    taxCategory: shared.taxCategoryName ?? "",
    businessCategory: shared.businessCategoryName ?? "",
    businessRate: formatBusinessRatePercent(entry.businessRate),
    entryNumber: journalEntryNumber(entry),
  }));
}

export function formatJournalTableCsv(
  rows: ReadonlyArray<JournalTableRow>,
): string {
  return formatCsv([
    JOURNAL_TABLE_FIELDS.map((field) => JOURNAL_TABLE_HEADERS[field]),
    ...rows.map((row) =>
      JOURNAL_TABLE_FIELDS.map((field) =>
        protectSpreadsheetFormula(row[field]),
      ),
    ),
  ]);
}

export function hasJournalTableEntryNumberColumn(text: string): boolean {
  const [header = []] = parseCsv(
    firstCsvLine(text),
    assertEntryImportCsvRowCount,
  );
  return header
    .map((name) => name.trim())
    .includes(JOURNAL_TABLE_HEADERS.entryNumber);
}

export function parseJournalTableCsv(text: string): JournalTableFileRow[] {
  assertEntryImportSize(text.length);
  const [header = [], ...body] = parseCsv(
    stripByteOrderMark(text),
    assertEntryImportCsvRowCount,
  );
  const names = header.map((name) => name.trim());
  if (names.includes("localId")) {
    throw journalTableFileError(
      "journal CSV uses the previous format; read it with importEntriesFromLegacyCsv",
      "以前の形式のCSVです",
    );
  }
  const duplicatedHeader =
    JOURNAL_TABLE_FIELDS.map((field) => JOURNAL_TABLE_HEADERS[field]).find(
      (headerName) => names.filter((name) => name === headerName).length > 1,
    ) ?? null;
  if (duplicatedHeader != null) {
    throw journalTableFileError(
      `journal CSV has the column ${duplicatedHeader} twice`,
      `「${duplicatedHeader}」の列が 2 つあります`,
    );
  }
  const columns = JOURNAL_TABLE_FIELDS.map((field) =>
    names.indexOf(JOURNAL_TABLE_HEADERS[field]),
  );
  const overwrites = names.includes(JOURNAL_TABLE_HEADERS.entryNumber);
  const missing = (overwrites ? JOURNAL_TABLE_FIELDS : REQUIRED_FIELDS).filter(
    (field) => columns[JOURNAL_TABLE_FIELDS.indexOf(field)] === -1,
  );
  if (missing.length > 0) {
    const headers = missing.map((field) => JOURNAL_TABLE_HEADERS[field]);
    throw journalTableFileError(
      `journal CSV is missing columns: ${headers.join(", ")}`,
      `「${headers.join("」「")}」の列がありません`,
    );
  }
  const rows: JournalTableFileRow[] = [];
  body.forEach((cells, index) => {
    if (isBlankCsvRow(cells)) return;
    if (cells.slice(names.length).some((extra) => extra.trim() !== "")) {
      throw journalTableFileError(
        `journal CSV row ${index + 2} has more cells than the header`,
        `${index + 2} 行目のセルが見出しより多くなっています。摘要などにカンマを入れるときは、そのセルを "…" で囲んでください`,
      );
    }
    const cell = (field: keyof JournalTableRow) => {
      const column = columns[JOURNAL_TABLE_FIELDS.indexOf(field)] ?? -1;
      return column === -1
        ? ""
        : unprotectSpreadsheetFormula(cells[column] ?? "");
    };
    rows.push({
      rowNumber: index + 2,
      entryNumber: cell("entryNumber"),
      date: cell("date"),
      debitAccount: cell("debitAccount"),
      debitAmount: cell("debitAmount"),
      creditAccount: cell("creditAccount"),
      creditAmount: cell("creditAmount"),
      description: cell("description"),
      partner: cell("partner"),
      taxCategory: cell("taxCategory"),
      businessCategory: cell("businessCategory"),
      businessRate: cell("businessRate"),
    });
  });
  assertEntryImportLineCount(rows.length);
  return rows;
}

export type StoredEntryTexts = {
  description: string;
  partnerNames: ReadonlySet<string>;
  taxCategoryIds: ReadonlySet<string>;
  businessCategoryIds: ReadonlySet<string>;
};

export function storedEntryTextsOf(
  entries: ReadonlyArray<{
    id: string;
    localId: string | null;
    description: string;
    lines: ReadonlyArray<{
      partnerName: string | null;
      taxCategoryId: string | null;
      businessCategoryId: string | null;
    }>;
  }>,
): Map<string, StoredEntryTexts> {
  return new Map(
    entries.map(
      (entry) =>
        [
          journalEntryNumber(entry),
          {
            description: entry.description,
            partnerNames: new Set(
              entry.lines.map((line) => line.partnerName ?? ""),
            ),
            taxCategoryIds: new Set(
              entry.lines.map((line) => line.taxCategoryId ?? ""),
            ),
            businessCategoryIds: new Set(
              entry.lines.map((line) => line.businessCategoryId ?? ""),
            ),
          },
        ] as const,
    ),
  );
}

export function readJournalTableEntries(
  rows: ReadonlyArray<JournalTableFileRow>,
  input: {
    fiscalPeriodId: string;
    startDate: string;
    endDate: string;
    master: JournalTableMaster;
    storedEntries: ReadonlyMap<string, StoredEntryTexts>;
    storedBusinessRatePercents: ReadonlySet<string>;
  },
): JournalTableReadResult {
  const readBusinessRate = (text: string) =>
    parseTableBusinessRate(text, input.storedBusinessRatePercents);
  const problems: JournalTableProblem[] = [];
  let problemCount = 0;
  const report = (rowNumber: number, message: string) => {
    problemCount += 1;
    if (problems.length < MAX_REPORTED_PROBLEMS) {
      problems.push({ rowNumber, message });
    }
  };
  const exceedsTextLimit = (text: string, keptAsItIs: boolean) =>
    text.length > MAX_TEXT_FIELD_LENGTH && !keptAsItIs;
  const resolveAccount = createAccountResolver(
    input.master.accounts,
    input.master.otherAccounts,
  );
  const resolveTaxCategory = createCategoryResolver(
    input.master.taxCategories,
    OUT_OF_SCOPE_TAX_CATEGORY_ID,
  );
  const resolveBusinessCategory = createCategoryResolver(
    input.master.businessCategories,
    OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  );

  const groups = new Map<string, JournalTableFileRow[]>();
  for (const row of rows) {
    const entryNumber = row.entryNumber.trim();
    const key =
      entryNumber === "" ? `row:${row.rowNumber}` : `number:${entryNumber}`;
    const group = groups.get(key);
    if (group == null) groups.set(key, [row]);
    else group.push(row);
  }
  const addedCount = [...groups.values()].filter(
    ([first]) => !input.storedEntries.has(first!.entryNumber.trim()),
  ).length;
  if (addedCount > MAX_ENTRY_IMPORT_ITEMS) {
    report(
      rows[0]?.rowNumber ?? 1,
      `足す仕訳は ${MAX_ENTRY_IMPORT_ITEMS} 件までです`,
    );
    return { ok: false, problems, problemCount };
  }

  const entries: EntryRecord[] = [];
  for (const [key, group] of groups) {
    const first = group[0]!;
    const entryNumber = first.entryNumber.trim();
    const stored = input.storedEntries.get(entryNumber) ?? null;
    if (isMaterializedVirtualEntry({ localId: entryNumber })) {
      report(first.rowNumber, `仕訳番号「${entryNumber}」は使えません`);
      continue;
    }
    if (entryNumber.length > MAX_ENTRY_NUMBER_LENGTH && stored == null) {
      report(
        first.rowNumber,
        `仕訳番号は ${MAX_ENTRY_NUMBER_LENGTH} 文字までです`,
      );
      continue;
    }
    const rowWithNul = group.find((row) =>
      Object.values(row).some(
        (value) => typeof value === "string" && value.includes(NUL_CHARACTER),
      ),
    );
    if (rowWithNul != null) {
      report(rowWithNul.rowNumber, "使えない文字 (U+0000) が含まれています");
      continue;
    }
    const date = normalizeTableDate(first.date);
    if (parseIsoLocalDate(date) == null) {
      report(first.rowNumber, `日付「${first.date}」が読めません`);
      continue;
    }
    if (date < input.startDate || date > input.endDate) {
      report(
        first.rowNumber,
        `日付 ${date} が会計期間 (${input.startDate} 〜 ${input.endDate}) の外です`,
      );
      continue;
    }
    const businessRate = readBusinessRate(first.businessRate);
    if (businessRate == null) {
      report(first.rowNumber, `事業割合「${first.businessRate}」が読めません`);
      continue;
    }
    const mismatch = group.find(
      (row) =>
        normalizeTableDate(row.date) !== date ||
        row.description !== first.description ||
        readBusinessRate(row.businessRate) !== businessRate,
    );
    if (mismatch != null) {
      report(
        mismatch.rowNumber,
        incompleteMessage([
          ["日付", normalizeTableDate(mismatch.date) !== date],
          ["摘要", mismatch.description !== first.description],
          [
            "事業割合",
            readBusinessRate(mismatch.businessRate) !== businessRate,
          ],
        ]),
      );
      continue;
    }

    const lines: EntryLine[] = [];
    const sharedValuesOfRows: Array<{
      rowNumber: number;
      values: readonly [string, string, string];
    }> = [];
    let valid = true;
    for (const row of group) {
      const partner = row.partner.trim();
      if (
        exceedsTextLimit(partner, stored?.partnerNames.has(partner) ?? false)
      ) {
        report(row.rowNumber, `取引先は ${MAX_TEXT_FIELD_LENGTH} 文字までです`);
        valid = false;
        continue;
      }
      const taxCategory = resolveTaxCategory(row.taxCategory);
      const businessCategory = resolveBusinessCategory(row.businessCategory);
      if (
        exceedsTextLimit(
          taxCategory.id,
          stored?.taxCategoryIds.has(taxCategory.id) ?? false,
        ) ||
        exceedsTextLimit(
          businessCategory.id,
          stored?.businessCategoryIds.has(businessCategory.id) ?? false,
        )
      ) {
        report(
          row.rowNumber,
          `税区分・事業区分は ${MAX_TEXT_FIELD_LENGTH} 文字までです`,
        );
        valid = false;
        continue;
      }
      sharedValuesOfRows.push({
        rowNumber: row.rowNumber,
        values: [partner, taxCategory.id, businessCategory.id],
      });
      const sides = [
        { side: "debit", account: row.debitAccount, amount: row.debitAmount },
        {
          side: "credit",
          account: row.creditAccount,
          amount: row.creditAmount,
        },
      ] as const;
      let sideCount = 0;
      for (const { side, account, amount } of sides) {
        const sideLabel = side === "debit" ? "借方" : "貸方";
        if (account.trim() === "" && amount.trim() === "") continue;
        sideCount += 1;
        const resolved = resolveAccount(account.trim());
        if (typeof resolved === "string") {
          report(row.rowNumber, `${sideLabel}: ${resolved}`);
          valid = false;
          continue;
        }
        const parsedAmount = parseTableAmount(amount);
        if (parsedAmount == null) {
          report(row.rowNumber, `${sideLabel}金額「${amount}」が読めません`);
          valid = false;
          continue;
        }
        lines.push({
          id: null,
          side,
          accountName: resolved.name,
          accountType: resolved.accountType,
          amount: formatAmount(parsedAmount),
          bookAccountId: resolved.id,
          partnerName: partner === "" ? null : partner,
          taxCategoryId: taxCategory.id,
          taxCategoryName: taxCategory.name,
          businessCategoryId: businessCategory.id,
          businessCategoryName: businessCategory.name,
        });
      }
      if (sideCount === 0) {
        report(row.rowNumber, "科目と金額が不足しています");
        valid = false;
      }
    }
    if (!valid) continue;
    const firstSharedValues = sharedValuesOfRows[0]?.values;
    const differingRow = sharedValuesOfRows.find((row) =>
      row.values.some((value, index) => value !== firstSharedValues?.[index]),
    );
    if (differingRow != null) {
      report(
        differingRow.rowNumber,
        incompleteMessage(
          SHARED_VALUE_NAMES.map((name, index) => [
            name,
            differingRow.values[index] !== firstSharedValues?.[index],
          ]),
        ),
      );
      continue;
    }
    if (lines.length > MAX_ENTRY_LINES) {
      report(
        first.rowNumber,
        `1 つの仕訳の明細は ${MAX_ENTRY_LINES} 行までです`,
      );
      continue;
    }
    const total = (side: EntryLine["side"]) =>
      lines
        .filter((line) => line.side === side)
        .reduce((sum, line) => sum + parseAmount(line.amount), 0);
    const debitTotal = total("debit");
    const creditTotal = total("credit");
    if (debitTotal === 0 || creditTotal === 0) {
      report(
        first.rowNumber,
        `${[
          ...(debitTotal === 0 ? ["借方"] : []),
          ...(creditTotal === 0 ? ["貸方"] : []),
        ].join("と")}が不足しています`,
      );
      continue;
    }
    if (debitTotal !== creditTotal) {
      report(
        first.rowNumber,
        `借方の合計 ${formatAmount(debitTotal)} と貸方の合計 ${formatAmount(creditTotal)} が合いません`,
      );
      continue;
    }
    if (first.description.trim() === "") {
      report(first.rowNumber, "摘要が不足しています");
      continue;
    }
    if (
      exceedsTextLimit(
        first.description,
        stored?.description === first.description,
      )
    ) {
      report(first.rowNumber, `摘要は ${MAX_TEXT_FIELD_LENGTH} 文字までです`);
      continue;
    }
    entries.push({
      id: `journal-table:${key}`,
      localId: entryNumber === "" ? null : entryNumber,
      fiscalPeriodId: input.fiscalPeriodId,
      date,
      weekday: weekdayJa(date),
      description: first.description,
      businessRate,
      lines,
    });
  }
  return problems.length > 0
    ? { ok: false, problems, problemCount }
    : { ok: true, entries };
}

const YEAR_FIRST_DATE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/;

const SHARED_VALUE_NAMES = ["取引先", "税区分", "事業区分"] as const;

function incompleteMessage(
  fields: ReadonlyArray<readonly [string, boolean]>,
): string {
  const names = fields.filter(([, differs]) => differs).map(([name]) => name);
  return `${names.join("・")}が不完全です`;
}

function normalizeTableDate(value: string): string {
  const trimmed = halfWidthDigits(value)
    .replace(FULL_WIDTH_DATE_SEPARATORS, (separator) =>
      separator === "／" ? "/" : "-",
    )
    .trim();
  const match = YEAR_FIRST_DATE.exec(trimmed);
  if (match == null) return trimmed;
  const [, year, month, day] = match;
  return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
}

export function diffJournalTableEntries(
  current: ReadonlyArray<EntryRecord>,
  incoming: ReadonlyArray<EntryRecord>,
  master: JournalTableMaster,
): JournalTableChanges {
  const labels = journalTableAccountLabels(master);
  const resolveTaxCategory = createCategoryResolver(
    master.taxCategories,
    OUT_OF_SCOPE_TAX_CATEGORY_ID,
  );
  const resolveBusinessCategory = createCategoryResolver(
    master.businessCategories,
    OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  );
  const asRead = (row: JournalTableRow): JournalTableRow => ({
    ...row,
    partner: row.partner.trim(),
    taxCategory: resolveTaxCategory(row.taxCategory).id,
    businessCategory: resolveBusinessCategory(row.businessCategory).id,
  });
  const tableText = (entry: EntryRecord) =>
    JSON.stringify(
      entryRows(entry, labels).map((row) => {
        const read = asRead(row);
        return COMPARED_FIELDS.map((field) => read[field]);
      }),
    );
  const manual = current.filter((entry) => !isMaterializedVirtualEntry(entry));
  const currentByNumber = new Map(
    manual.map((entry) => [journalEntryNumber(entry), entry]),
  );
  const incomingNumbers = new Set<string>();
  const changes: JournalTableChanges = {
    added: [],
    changed: [],
    removed: [],
    unchangedCount: 0,
  };
  for (const next of incoming) {
    const existing =
      next.localId == null ? null : currentByNumber.get(next.localId);
    if (next.localId != null) incomingNumbers.add(next.localId);
    if (existing == null) {
      changes.added.push(next);
    } else if (tableText(existing) === tableText(next)) {
      changes.unchangedCount += 1;
    } else {
      changes.changed.push({ current: existing, next });
    }
  }
  changes.removed = manual.filter(
    (entry) => !incomingNumbers.has(journalEntryNumber(entry)),
  );
  return changes;
}

export function journalTableOperations(
  changes: JournalTableChanges,
  master: EntryLineMaster,
): JournalTableOperations {
  return {
    removeIds: changes.removed.map((entry) => entry.id),
    updates: changes.changed.map(({ current, next }) => ({
      id: current.id,
      input: {
        ...entryRecordToImportPayload(next, master),
        localId: current.localId,
      },
    })),
    creates: changes.added.map((entry) =>
      entryRecordToImportPayload(entry, master),
    ),
  };
}

function journalTableAccountLabels(
  master: Pick<JournalTableMaster, "accounts" | "otherAccounts">,
): Map<string, string> {
  const labels = buildBookAccountLabels(master.accounts);
  for (const account of master.otherAccounts) {
    labels.set(account.id, customCategoryLabel(account.name));
  }
  return labels;
}

function createAccountResolver(
  accounts: ReadonlyArray<SectionedBookAccount>,
  otherAccounts: ReadonlyArray<SectionedBookAccount>,
): (text: string) => SectionedBookAccount | string {
  const resolveInSet = createAccountInSetResolver(accounts);
  return (text) => {
    const inSet = resolveInSet(text);
    if (typeof inSet !== "string") return inSet;
    const value = categoryTextValue(text);
    const other =
      otherAccounts.find((account) => account.name === value) ??
      otherAccounts.find((account) => account.id === value) ??
      null;
    if (other != null) return other;
    if (value !== text) {
      const plain = resolveInSet(value);
      if (typeof plain !== "string") return plain;
    }
    return inSet;
  };
}

function createAccountInSetResolver(
  accounts: ReadonlyArray<SectionedBookAccount>,
): (text: string) => SectionedBookAccount | string {
  const labels = buildBookAccountLabels(accounts);
  const byLabel = new Map(
    accounts.map((account) => [
      labels.get(account.id) ?? account.name,
      account,
    ]),
  );
  return (text) => {
    if (text === "") return "科目が不足しています";
    const labeled = byLabel.get(text);
    if (labeled != null) return labeled;
    const named = accounts.filter((account) => account.name === text);
    if (named.length === 1) return named[0]!;
    if (named.length > 1) {
      const candidates = named.map(
        (account) => `「${labels.get(account.id) ?? account.name}」`,
      );
      return `勘定科目「${text}」が ${named.length} つあります (${candidates.join("")})`;
    }
    return `勘定科目「${text}」が見つかりません`;
  };
}

function createCategoryResolver(
  categories: ReadonlyArray<{ id: string; name: string }>,
  defaultId: string,
): (text: string) => { id: string; name: string } {
  return (text) => {
    const value = categoryTextValue(text);
    const writtenAsCustom = isCustomCategoryLabel(text.trim());
    const found =
      value === ""
        ? categories.find((category) => category.id === defaultId)
        : ((writtenAsCustom ? null : findCategoryByName(categories, value)) ??
          categories.find((category) => category.id === value));
    if (found != null) return { id: found.id, name: found.name };
    return value === ""
      ? { id: defaultId, name: defaultId }
      : { id: value, name: customCategoryLabel(value) };
  };
}

const FULL_WIDTH_DATE_SEPARATORS = /[／－]/g;
const TABLE_AMOUNT_PATTERN = /^(\d{1,3}(,\d{3})+|\d+)$/;
const TABLE_PERCENT_PATTERN = /^\d+(\.\d+)?$/;
const NEW_TABLE_PERCENT_PATTERN = /^\d+(\.\d{1,2})?$/;

function parseTableAmount(text: string): number | null {
  const trimmed = halfWidthDigits(text).trim();
  if (!TABLE_AMOUNT_PATTERN.test(trimmed)) return null;
  const value = Number(trimmed.replaceAll(",", ""));
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseTableBusinessRate(
  text: string,
  storedPercents: ReadonlySet<string>,
): number | null {
  const value = normalizeBusinessRateInput(text);
  if (value === "") return 1;
  if (!TABLE_PERCENT_PATTERN.test(value)) return null;
  const percent = Number(value);
  if (!Number.isFinite(percent) || percent > 100) return null;
  if (storedPercents.has(String(percent))) return percent / 100;
  if (!NEW_TABLE_PERCENT_PATTERN.test(value)) return null;
  if (percent > 0 && percent < 1) return null;
  return percent / 100;
}

function journalTableFileError(
  messageForDeveloper: string,
  messageForUser: string,
): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser,
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}
