import { engineConflictError, engineValidationError } from "./app-error.js";
import { VIRTUAL_ENTRY_LOCAL_ID_PREFIX } from "./closing-entries.js";
import {
  bookAccountsOfMasterSet,
  MASTER_SETS,
  type DefaultBookAccount,
} from "./master-data.js";
import {
  balanceSheetRowNamesByAccountName,
  carryoverAccountsOf,
} from "./master-set-lookup.js";
import type {
  Entry,
  EntryLine,
  EntryLineRecord,
  EntryRecord,
  FiscalPeriodArchiveStatus,
  FiscalPeriodPhase,
  OpeningBalanceLine,
  OpeningJournal,
} from "./models.js";
import { PURGED_FISCAL_PERIOD_MESSAGE } from "./fiscal-period-rules.js";
import { isDepreciatedByTheLedger } from "./fixed-asset-depreciation.js";
import {
  assertEntryLinesBalanced,
  MAX_TEXT_FIELD_LENGTH,
  parseIsoDate,
} from "./validation.js";

const REVERSAL_DESCRIPTION_PREFIX = "再振替: ";

function reversalDescription(sourceDescription: string): string {
  const description = `${REVERSAL_DESCRIPTION_PREFIX}${sourceDescription}`;
  return description.length <= MAX_TEXT_FIELD_LENGTH
    ? description
    : description
        .slice(0, MAX_TEXT_FIELD_LENGTH)
        .replace(/[\uD800-\uDBFF]$/, "");
}

const CAPITAL_ROW_NAME = "元入金";
const PROFIT_ROW_NAME = "青色申告特別控除前の所得金額";
const PROFIT_LOSS_TYPES = new Set(["revenue", "expense", "cost_of_sales"]);

export function isCarriedUnderItsOwnName(
  masterSetId: string,
  accountName: string,
): boolean {
  return carryoverAccountsOf(masterSetId).namesReversedAtOpening.has(
    accountName,
  );
}

export function assertFiscalPeriodCanCarryOver(
  source: {
    endDate: string;
    phase: FiscalPeriodPhase;
    documentsReceivedCompleted: boolean;
    archiveStatus: FiscalPeriodArchiveStatus;
  },
  nextStartDate: string,
): void {
  if (source.phase !== "post_closing" || !source.documentsReceivedCompleted) {
    throw engineConflictError(
      "Carryover requires closing and document receipt completion",
      "本締めと書類の受け取りを済ませてから引き継いでください",
    );
  }
  if (source.archiveStatus === "purged") {
    throw engineConflictError(
      "Cannot carry over a fiscal period whose data was purged",
      PURGED_FISCAL_PERIOD_MESSAGE,
    );
  }
  if (nextStartDate !== dayAfterIsoDate(source.endDate)) {
    throw engineValidationError(
      "Carryover target must start the day after the source period ends",
      "引き継げるのは、すぐ前の期間からだけです。引き継ぎ先は、引き継ぎ元の終了日の翌日から始めてください。",
    );
  }
}

function dayAfterIsoDate(isoDate: string): string | null {
  const date = parseIsoDate(isoDate);
  if (date == null) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export const CARRIED_FIXED_ASSET_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "retired",
]);

export function keepsFixedAssetOnCarryover(
  asset: { acquisitionDate: string; bookAccountId: string },
  target: { startDate: string },
): boolean {
  return (
    asset.acquisitionDate >= target.startDate ||
    !isDepreciatedByTheLedger(asset)
  );
}

export const FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE =
  "この期間で売却・廃棄を記録した固定資産があるため、固定資産データは引き継げません。その記録を取り消すか、固定資産データを引き継ぐ項目から外してください。";

export function assertFixedAssetsReplaceableByCarryover(
  assets: ReadonlyArray<{
    acquisitionDate: string;
    bookAccountId: string;
    status: string;
  }>,
  target: { startDate: string },
): void {
  if (
    assets.some(
      (asset) =>
        !keepsFixedAssetOnCarryover(asset, target) &&
        !CARRIED_FIXED_ASSET_STATUSES.has(asset.status),
    )
  ) {
    throw engineConflictError(
      "Carryover would replace fixed assets whose disposal is recorded in the target period",
      FIXED_ASSET_DISPOSAL_BLOCKS_CARRYOVER_MESSAGE,
    );
  }
}

export function buildCarryoverOpeningBalances(input: {
  masterSetId: string;
  openingBalanceLines: ReadonlyArray<OpeningBalanceLine>;
  entries: ReadonlyArray<Entry>;
}): OpeningBalanceLine[] {
  const accounts = accountsOfMasterSet(input.masterSetId);
  const rowNames = balanceSheetRowNamesByAccountName(input.masterSetId);
  const carryover = carryoverAccountsOf(input.masterSetId);
  const balances = new Map<string, bigint>();
  const add = (name: string, amount: bigint) => {
    const row =
      carryover.namesCarriedIntoCapital.has(name) || name === PROFIT_ROW_NAME
        ? CAPITAL_ROW_NAME
        : carryover.namesReversedAtOpening.has(name)
          ? name
          : (rowNames.get(name) ?? name);
    balances.set(row, (balances.get(row) ?? 0n) + amount);
  };
  for (const line of input.openingBalanceLines) {
    add(
      line.accountId.slice(2),
      BigInt(line.amount) * (line.accountId.startsWith("a:") ? 1n : -1n),
    );
  }
  for (const entry of input.entries) {
    assertEntryLinesBalanced(entry.lines, "Carryover entry", {
      allowZero: false,
    });
    for (const line of entry.lines) {
      const account = requireAccount(accounts, line.bookAccountId);
      add(
        PROFIT_LOSS_TYPES.has(account.accountType)
          ? CAPITAL_ROW_NAME
          : account.name,
        BigInt(line.amount) * (line.side === "debit" ? 1n : -1n),
      );
    }
  }
  return [...balances].flatMap(([name, balance]) => {
    if (balance === 0n) return [];
    const amount = Number(balance < 0n ? -balance : balance);
    if (!Number.isSafeInteger(amount)) {
      throw engineValidationError(
        "Carryover balance exceeds the safe integer range",
        null,
      );
    }
    const accountId = `${balance > 0n ? "a" : "l"}:${name}`;
    return [{ id: accountId, accountId, amount }];
  });
}

const REVERSAL_ID_PREFIX = "oc-";

type Reversal = {
  entry: EntryRecord;
  balanceLine: EntryLine;
  profitLossLine: EntryLine;
  amount: number;
};

export function buildCarryoverOpeningJournals(input: {
  masterSetId: string;
  entries: ReadonlyArray<EntryRecord>;
  startDate: string;
}): OpeningJournal[] {
  const accounts = accountsOfMasterSet(input.masterSetId);
  const reversedAtOpening = carryoverAccountsOf(
    input.masterSetId,
  ).idsReversedAtOpening;
  return input.entries
    .flatMap((entry) => reversalsOf(entry, accounts, reversedAtOpening))
    .map((reversal, index) => {
      const id = `${REVERSAL_ID_PREFIX}${index + 1}`;
      return {
        id,
        date: input.startDate,
        description: reversalDescription(reversal.entry.description),
        businessRate: reversal.entry.businessRate,
        lines: [
          reverseLine(`${id}-b`, reversal.balanceLine, reversal.amount),
          reverseLine(`${id}-p`, reversal.profitLossLine, reversal.amount),
        ],
      };
    });
}

function reversalsOf(
  entry: EntryRecord,
  accounts: ReadonlyMap<string, DefaultBookAccount>,
  reversedAtOpening: ReadonlySet<string>,
): Reversal[] {
  if (entry.localId?.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX)) {
    throw engineValidationError(
      `Entry ${entry.id} was generated at closing and cannot be reversed again`,
      "本締めで作った仕訳 (期首の再振替や減価償却など) は、再振替に選べません",
    );
  }
  assertEntryLinesBalanced(entry.lines, "Carryover entry", {
    allowZero: false,
  });
  const balances = entry.lines
    .filter((line) => {
      requireAccount(accounts, line.bookAccountId);
      return reversedAtOpening.has(line.bookAccountId);
    })
    .map((line) => ({ line, remaining: line.amount }));
  const profitLoss = entry.lines
    .filter((line) =>
      PROFIT_LOSS_TYPES.has(
        requireAccount(accounts, line.bookAccountId).accountType,
      ),
    )
    .map((line) => ({ line, remaining: line.amount }));
  const reversals: Reversal[] = [];
  for (const balance of balances) {
    for (const counterpart of profitLoss) {
      if (balance.remaining === 0) break;
      if (
        counterpart.remaining === 0 ||
        counterpart.line.side === balance.line.side
      )
        continue;
      const amount = Math.min(balance.remaining, counterpart.remaining);
      reversals.push({
        entry,
        balanceLine: balance.line,
        profitLossLine: counterpart.line,
        amount,
      });
      balance.remaining -= amount;
      counterpart.remaining -= amount;
    }
  }
  if (reversals.length === 0) {
    throw engineValidationError(
      `Entry ${entry.id} has no reversible balance`,
      "選択した仕訳に再振替できる明細がありません",
    );
  }
  return reversals;
}

function reverseLine(
  id: string,
  line: EntryLine,
  amount: number,
): EntryLineRecord {
  return {
    id,
    side: line.side === "debit" ? "credit" : "debit",
    bookAccountId: line.bookAccountId,
    amount,
    partnerName: line.partnerName,
    taxCategoryId: line.taxCategoryId,
    businessCategoryId: line.businessCategoryId,
  };
}

function accountsOfMasterSet(
  masterSetId: string,
): ReadonlyMap<string, DefaultBookAccount> {
  return new Map(
    bookAccountsOfMasterSet(masterSetId, MASTER_SETS).map((account) => [
      account.id,
      account,
    ]),
  );
}

function requireAccount(
  accounts: ReadonlyMap<string, DefaultBookAccount>,
  id: string,
): DefaultBookAccount {
  const account = accounts.get(id);
  if (account == null) {
    throw engineValidationError(`Unknown carryover book account: ${id}`, null);
  }
  return account;
}
