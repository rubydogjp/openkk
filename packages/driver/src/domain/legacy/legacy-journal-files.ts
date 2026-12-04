import { withLegacyProprietorLoanAsEquity } from "./legacy-proprietor-loan.js";
import {
  entryToVisualPairs,
  resolveEntryPairMetadata,
  withSharedLineValues,
  type EntryLine,
  type EntryRecord,
} from "../entries/entry-record.js";
import type { BookAccountType } from "../entries/book-account.js";
import { AppError } from "../shared/app-error.js";
import {
  firstCsvLine,
  isBlankCsvRow,
  parseCsv,
  stripByteOrderMark,
} from "../shared/csv.js";
import {
  businessRateOnTheUnit,
  formatAmount,
  formatBusinessRatePercent,
  parseAmount,
  parseIsoLocalDate,
  weekdayJa,
} from "../shared/parse-utils.js";
import {
  assertEntryImportCsvRowCount,
  assertEntryLineCount,
  assertEntryImportItemCount,
  assertEntryImportLineCount,
  assertEntryImportSize,
} from "../entries/entry-limits.js";

export const OPENKK_JOURNAL_SCHEMA = "openkk-journal-v1";

export function exportEntriesAsLegacyJson(entries: EntryRecord[]) {
  return JSON.stringify(
    {
      schema: OPENKK_JOURNAL_SCHEMA,
      entries: entries.map((entry) => {
        const fields = journalFields(entry);
        return {
          localId: entry.localId ?? entry.id,
          date: entry.date,
          weekday: entry.weekday,
          ...fields,
          description: entry.description,
          businessRate: formatBusinessRatePercent(entry.businessRate),
          businessRateRatio: entry.businessRate,
          lines: entry.lines.map((line) => ({ ...line })),
        };
      }),
    },
    null,
    2,
  );
}

export function importEntriesFromLegacyJson(input: {
  text: string;
  fiscalPeriodId: string;
}): EntryRecord[] {
  assertEntryImportSize(input.text.length);
  const parsed = parseEntriesJson(input.text);
  if (
    parsed.schema != null &&
    parsed.schema !== "" &&
    parsed.schema !== OPENKK_JOURNAL_SCHEMA
  ) {
    throw importFileFormatError(
      `unsupported journal schema: ${String(parsed.schema)}`,
    );
  }
  if (!Array.isArray(parsed.entries)) {
    throw importFileFormatError("entries array not found");
  }
  assertEntryImportItemCount(parsed.entries.length);
  const seenLocalIds = new Set<string>();
  let importLineCount = 0;
  return parsed.entries.map((entry, index) => {
    const rowNumber = index + 1;
    if (!isRecord(entry)) {
      throw importFileRowError(rowNumber, "entry must be an object");
    }
    const localId = validateRequiredLocalId(
      typeof entry.localId === "string" ? entry.localId : "",
      rowNumber,
      seenLocalIds,
    );
    const normalized = normalizeEntry({
      fiscalPeriodId: input.fiscalPeriodId,
      id: `entry-${input.fiscalPeriodId}-json-${index + 1}`,
      rowNumber,
      localId,
      date: stringValue(entry.date),
      debit: stringValue(entry.debit),
      debitType: stringValue(entry.debitType),
      debitAmount: stringValue(entry.debitAmount),
      credit: stringValue(entry.credit),
      creditType: stringValue(entry.creditType),
      creditAmount: stringValue(entry.creditAmount),
      description: stringValue(entry.description),
      partner: stringValue(entry.partner),
      businessRate: stringValue(entry.businessRate),
      businessRateRatio: entry.businessRateRatio ?? null,
      taxCategory: stringValue(entry.taxCategory),
      businessCategory: stringValue(entry.businessCategory),
      lines: validateJsonLines(entry.lines, rowNumber),
    });
    importLineCount += normalized.lines.length;
    assertEntryImportLineCount(importLineCount);
    return normalized;
  });
}

const journalCsvDataHeaders = [
  "localId",
  "date",
  "weekday",
  "debit",
  "debitType",
  "debitAmount",
  "credit",
  "creditType",
  "creditAmount",
  "description",
  "partner",
  "businessRate",
  "businessRateRatio",
  "taxCategory",
  "businessCategory",
  "lines",
] as const;

const csvHeaders = [
  ...journalCsvDataHeaders,
  "openkkSchema",
  "openkkEscapedFields",
] as const;

const OPENKK_JOURNAL_CSV_SCHEMA = "openkk-journal-csv-v1";

export function isLegacyJournalCsv(text: string): boolean {
  const [header = []] = parseCsv(
    firstCsvLine(text),
    assertEntryImportCsvRowCount,
  );
  return header.some((name) => name.trim() === "localId");
}

export function importEntriesFromLegacyCsv(input: {
  text: string;
  fiscalPeriodId: string;
}): EntryRecord[] {
  assertEntryImportSize(input.text.length);
  const rows = parseCsv(
    stripByteOrderMark(input.text),
    assertEntryImportCsvRowCount,
  ).filter((cells) => !isBlankCsvRow(cells));
  const header = rows[0] ?? [];
  const indexMap = Object.fromEntries(
    csvHeaders.map((name) => [name, header.indexOf(name)]),
  ) as Record<(typeof csvHeaders)[number], number>;
  if (
    indexMap.localId < 0 ||
    indexMap.date < 0 ||
    indexMap.debit < 0 ||
    indexMap.credit < 0
  ) {
    throw importFileFormatError(
      "CSV header missing required columns: localId, date, debit, credit",
    );
  }
  if (rows.length < 2) return [];
  assertEntryImportItemCount(rows.length - 1);

  const seenLocalIds = new Set<string>();
  let importLineCount = 0;
  return rows.slice(1).map((cells, index) => {
    const rowNumber = index + 2;
    const escapedFields = parseCsvEscapedFields(cells, indexMap, rowNumber);
    const read = (field: (typeof journalCsvDataHeaders)[number]) =>
      readJournalCsvCell(cells, indexMap[field], escapedFields.has(field));
    const localId = validateRequiredLocalId(
      read("localId"),
      rowNumber,
      seenLocalIds,
    );
    const normalized = normalizeEntry({
      fiscalPeriodId: input.fiscalPeriodId,
      id: `entry-${input.fiscalPeriodId}-csv-${index + 1}`,
      rowNumber,
      localId,
      date: read("date"),
      debit: read("debit"),
      debitType: read("debitType"),
      debitAmount: read("debitAmount"),
      credit: read("credit"),
      creditType: read("creditType"),
      creditAmount: read("creditAmount"),
      description: read("description"),
      partner: read("partner"),
      businessRate: read("businessRate"),
      businessRateRatio: read("businessRateRatio"),
      taxCategory: read("taxCategory"),
      businessCategory: read("businessCategory"),
      lines: parseCsvLinesCell(read("lines"), rowNumber),
    });
    importLineCount += normalized.lines.length;
    assertEntryImportLineCount(importLineCount);
    return normalized;
  });
}

function journalFields(entry: EntryRecord) {
  const pair = entryToVisualPairs(entry)[0] ?? {
    debit: null,
    credit: null,
  };
  return {
    debit: pair.debit?.accountName ?? "",
    debitType: pair.debit?.accountType ?? "asset",
    debitAmount: pair.debit?.amount ?? "",
    credit: pair.credit?.accountName ?? "",
    creditType: pair.credit?.accountType ?? "asset",
    creditAmount: pair.credit?.amount ?? "",
    ...resolveEntryPairMetadata(pair),
  };
}

function parseCsvLinesCell(raw: string, rowNumber: number): unknown[] {
  if (raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw importFileRowError(rowNumber, "invalid lines JSON");
  }
  if (!Array.isArray(parsed)) {
    throw importFileRowError(rowNumber, "lines must be an array");
  }
  return parsed;
}

function normalizeEntry(input: {
  fiscalPeriodId: string;
  id: string;
  rowNumber: number;
  localId: string;
  date: string;
  debit: string;
  debitType: string;
  debitAmount: string;
  credit: string;
  creditType: string;
  creditAmount: string;
  description: string;
  partner: string;
  businessRate: string;
  businessRateRatio: unknown;
  taxCategory: string;
  businessCategory: string;
  lines: unknown[];
}): EntryRecord {
  if (parseIsoLocalDate(input.date) == null) {
    throw importFileRowError(input.rowNumber, `invalid date (${input.date})`);
  }
  const partner = input.partner.trim();
  const taxCategory = input.taxCategory.trim() || "対象外";
  const businessCategory = input.businessCategory.trim() || "対象外";
  const importedLines = withSharedLineValues(
    normalizeLines(input.lines, input.rowNumber, {
      partnerName: partner === "" ? null : partner,
      taxCategoryName: taxCategory,
      businessCategoryName: businessCategory,
    }),
  );
  const lines =
    importedLines.length > 0
      ? importedLines
      : [pairInputToLine("debit", input), pairInputToLine("credit", input)].map(
          (line): EntryLine => ({
            ...line,
            partnerName: partner === "" ? null : partner,
            taxCategoryName: taxCategory,
            businessCategoryName: businessCategory,
          }),
        );
  const result: EntryRecord = {
    id: input.id,
    localId: input.localId,
    fiscalPeriodId: input.fiscalPeriodId,
    date: input.date,
    weekday: weekdayJa(input.date),
    description: input.description,
    businessRate: importedBusinessRate(input),
    lines,
  };
  assertNormalizedEntry(result, input.rowNumber);
  return result;
}

function pairInputToLine(
  side: "debit" | "credit",
  input: {
    rowNumber: number;
    debit: string;
    debitType: string;
    debitAmount: string;
    credit: string;
    creditType: string;
    creditAmount: string;
  },
): EntryLine {
  const debit = side === "debit";
  const accountName = (debit ? input.debit : input.credit).trim();
  return {
    id: null,
    side,
    accountName,
    accountType: withLegacyProprietorLoanAsEquity(
      accountName,
      normalizeType(
        debit ? input.debitType : input.creditType,
        input.rowNumber,
        `${side} type`,
      ),
    ),
    amount: normalizeAmount(
      debit ? input.debitAmount : input.creditAmount,
      input.rowNumber,
      `${side} amount`,
    ),
    bookAccountId: null,
    partnerName: null,
    taxCategoryId: null,
    taxCategoryName: null,
    businessCategoryId: null,
    businessCategoryName: null,
  };
}

const FULL_BUSINESS_RATE_PERCENT = 100;

function importedBusinessRate(input: {
  businessRate: string;
  businessRateRatio: unknown;
  rowNumber: number;
}): number {
  const ratio = input.businessRateRatio;
  if (ratio == null || ratio === "") {
    const percentText = input.businessRate.trim().replace(/%$/, "").trim();
    if (percentText === "") return 1;
    const percent = Number(percentText);
    if (
      !/^\d+(\.\d+)?$/.test(percentText) ||
      !Number.isFinite(percent) ||
      percent > FULL_BUSINESS_RATE_PERCENT
    ) {
      throw importFileRowError(input.rowNumber, "invalid businessRate");
    }
    return businessRateOnTheUnit(percent / FULL_BUSINESS_RATE_PERCENT);
  }
  const rate =
    typeof ratio === "number"
      ? ratio
      : typeof ratio === "string"
        ? Number(ratio.trim())
        : Number.NaN;
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw importFileRowError(input.rowNumber, "invalid businessRateRatio");
  }
  return businessRateOnTheUnit(rate);
}

type EntryValuesOfTheFirstVersion = {
  partnerName: string | null;
  taxCategoryName: string;
  businessCategoryName: string;
};

const LINE_KEYS_OF_LATER_VERSIONS = [
  "partnerName",
  "taxCategoryId",
  "taxCategoryName",
  "businessCategoryId",
  "businessCategoryName",
];

function normalizeLines(
  lines: unknown[],
  rowNumber: number,
  entryValues: EntryValuesOfTheFirstVersion,
): EntryLine[] {
  assertEntryLineCount(lines.length);
  return lines.map((line, index): EntryLine => {
    if (!isRecord(line)) {
      throw importFileRowError(
        rowNumber,
        `line ${index + 1} must be an object`,
      );
    }
    if (line.side !== "debit" && line.side !== "credit") {
      throw importFileRowError(rowNumber, `line ${index + 1} has invalid side`);
    }
    const accountName = stringValue(line.accountName).trim();
    if (accountName === "") {
      throw importFileRowError(
        rowNumber,
        `line ${index + 1} account is required`,
      );
    }
    const bookAccountId = stringValue(line.bookAccountId).trim();
    const lineValues = LINE_KEYS_OF_LATER_VERSIONS.some((key) =>
      Object.hasOwn(line, key),
    )
      ? null
      : entryValues;
    const partnerName = stringValue(line.partnerName).trim();
    const taxCategoryId = stringValue(line.taxCategoryId).trim();
    const taxCategoryName = stringValue(line.taxCategoryName).trim();
    const businessCategoryId = stringValue(line.businessCategoryId).trim();
    const businessCategoryName = stringValue(line.businessCategoryName).trim();
    return {
      side: line.side,
      accountName,
      accountType: withLegacyProprietorLoanAsEquity(
        accountName,
        normalizeType(
          stringValue(line.accountType),
          rowNumber,
          `line ${index + 1} account type`,
        ),
      ),
      amount: normalizeAmount(
        stringValue(line.amount),
        rowNumber,
        `line ${index + 1} amount`,
      ),
      id: null,
      bookAccountId: bookAccountId === "" ? null : bookAccountId,
      ...(lineValues ?? {
        partnerName: partnerName === "" ? null : partnerName,
        taxCategoryName: taxCategoryName === "" ? null : taxCategoryName,
        businessCategoryName:
          businessCategoryName === "" ? null : businessCategoryName,
      }),
      taxCategoryId: taxCategoryId === "" ? null : taxCategoryId,
      businessCategoryId: businessCategoryId === "" ? null : businessCategoryId,
    };
  });
}

function normalizeType(
  value: string,
  rowNumber: number,
  label: string,
): BookAccountType {
  if (
    value === "asset" ||
    value === "liability" ||
    value === "equity" ||
    value === "revenue" ||
    value === "cost_of_sales" ||
    value === "expense"
  ) {
    return value;
  }
  if (value.trim() === "") return "asset";
  throw importFileRowError(rowNumber, `invalid ${label} (${value})`);
}

const LEGACY_AMOUNT_PATTERN = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;

function normalizeAmount(value: string, rowNumber: number, label: string) {
  const text = value.trim();
  const amount = LEGACY_AMOUNT_PATTERN.test(text)
    ? Number(text.replaceAll(",", ""))
    : Number.NaN;
  if (!Number.isSafeInteger(amount)) {
    throw importFileRowError(rowNumber, `invalid ${label} (${value})`);
  }
  return formatAmount(amount);
}

function parseCsvEscapedFields(
  cells: string[],
  indexMap: Record<(typeof csvHeaders)[number], number>,
  rowNumber: number,
): Set<(typeof journalCsvDataHeaders)[number]> {
  if (readCsvCell(cells, indexMap.openkkSchema) !== OPENKK_JOURNAL_CSV_SCHEMA) {
    return new Set();
  }
  const raw = readCsvCell(cells, indexMap.openkkEscapedFields);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw importFileRowError(rowNumber, "invalid escaped fields metadata");
  }
  if (!Array.isArray(parsed) || !parsed.every(isJournalCsvDataHeader)) {
    throw importFileRowError(rowNumber, "invalid escaped fields metadata");
  }
  return new Set(parsed);
}

function isJournalCsvDataHeader(
  value: unknown,
): value is (typeof journalCsvDataHeaders)[number] {
  return (
    typeof value === "string" &&
    (journalCsvDataHeaders as readonly string[]).includes(value)
  );
}

function readJournalCsvCell(
  cells: string[],
  index: number,
  formulaProtected: boolean,
): string {
  const value = readCsvCell(cells, index);
  return formulaProtected && value.startsWith("'") ? value.slice(1) : value;
}

function validateJsonLines(value: unknown, rowNumber: number): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw importFileRowError(rowNumber, "lines must be an array");
  }
  return value;
}

function assertNormalizedEntry(entry: EntryRecord, rowNumber: number): void {
  if (entry.description.trim() === "") {
    throw importFileRowError(rowNumber, "description is required");
  }
  for (const line of entry.lines) {
    if (line.accountName.trim() === "") {
      throw importFileRowError(rowNumber, "account is required");
    }
  }
  let debitTotal = 0;
  let creditTotal = 0;
  for (const line of entry.lines) {
    const amount = parseAmount(line.amount);
    if (line.side === "debit") debitTotal += amount;
    else creditTotal += amount;
    if (
      !Number.isSafeInteger(debitTotal) ||
      !Number.isSafeInteger(creditTotal)
    ) {
      throw importFileRowError(
        rowNumber,
        "entry totals exceed the safe integer range",
      );
    }
  }
  if (debitTotal <= 0 || creditTotal <= 0 || debitTotal !== creditTotal) {
    throw importFileRowError(
      rowNumber,
      "debit and credit totals must be positive and equal",
    );
  }
  const rate = entry.businessRate;
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw importFileRowError(rowNumber, "invalid business rate");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function stringValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

function readCsvCell(cells: string[], index: number) {
  if (index < 0) return "";
  return cells[index] ?? "";
}

function validateRequiredLocalId(
  rawLocalId: string,
  rowNumber: number,
  seen: Set<string>,
) {
  const localId = rawLocalId.trim();
  if (localId.length > 0) {
    if (seen.has(localId)) {
      throw importFileRowError(rowNumber, `duplicate localId (${localId})`);
    }
    seen.add(localId);
    return localId;
  }
  throw importFileRowError(rowNumber, "localId is required");
}

function parseEntriesJson(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(stripByteOrderMark(text));
    if (!isRecord(parsed)) {
      throw new Error("journal JSON root must be an object");
    }
    return parsed;
  } catch (error) {
    throw new AppError({
      messageForDeveloper: "entries import JSON parse failed",
      messageForUser:
        "JSONファイルの内容を確認できませんでした。ファイルの形式を確認してください。",
      originalMessage: error instanceof Error ? error.message : String(error),
      statusCode: null,
      code: null,
    });
  }
}

function importFileFormatError(messageForDeveloper: string): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser:
      "取り込むファイルの形式を確認できませんでした。オープン会計で書き出した CSV または JSON を選んでください。",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}

function importFileRowError(rowNumber: number, problem: string): AppError {
  return new AppError({
    messageForDeveloper: `row ${rowNumber}: ${problem}`,
    messageForUser: `${rowNumber}行目の取引データを確認できませんでした。ファイルの内容を修正してからもう一度取り込んでください。`,
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}
