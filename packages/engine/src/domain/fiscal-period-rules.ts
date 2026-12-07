import { engineConflictError, engineValidationError } from "./app-error.js";
import type { FiscalPeriodArchiveStatus, FiscalPeriodPhase } from "./models.js";
import { assertOpeningMatchesRules } from "./opening-rules.js";
import { requireObject } from "./validation.js";

export const FISCAL_PERIOD_PATCH_KEYS = [
  "name",
  "startDate",
  "endDate",
  "openingBalancesCompleted",
  "documentsReceivedCompleted",
  "masterSetId",
  "openingBalanceLines",
] as const;

const FISCAL_PERIOD_PATCH_KEY_SET: ReadonlySet<string> = new Set(
  FISCAL_PERIOD_PATCH_KEYS,
);

const DOCUMENTS_RECEIVED_KEY = "documentsReceivedCompleted";

const PATCHABLE_KEYS_BY_PHASE: Record<
  FiscalPeriodPhase,
  ReadonlySet<string>
> = {
  pre_opening: new Set([
    "name",
    "startDate",
    "endDate",
    "openingBalancesCompleted",
    "masterSetId",
    "openingBalanceLines",
  ]),
  journalizing: new Set([
    "openingBalancesCompleted",
    "masterSetId",
    "openingBalanceLines",
  ]),
  pre_closing: new Set(),
  post_closing: new Set([DOCUMENTS_RECEIVED_KEY]),
};

export function assertFiscalPeriodPatchMatchesPhase(
  fiscalPeriod: { id: string; phase: FiscalPeriodPhase },
  patch: unknown,
): void {
  const changes = requireObject(patch, "Fiscal period patch");
  const unknownKey = Object.keys(changes).find(
    (key) => !FISCAL_PERIOD_PATCH_KEY_SET.has(key),
  );
  if (unknownKey != null) {
    throw engineValidationError(
      `Fiscal period patch has an unknown key: ${unknownKey}`,
      null,
    );
  }
  if (fiscalPeriod.phase === "pre_closing") {
    throw engineConflictError(
      `Fiscal period ${fiscalPeriod.id} cannot be updated from phase pre_closing`,
      "仮締め中の会計期間は変更できません",
    );
  }
  const changedKeys = Object.entries(changes)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  if (
    fiscalPeriod.phase === "post_closing" &&
    (changedKeys.length !== 1 || changes.documentsReceivedCompleted !== true)
  ) {
    throw engineConflictError(
      `Fiscal period ${fiscalPeriod.id} only allows document receipt completion after closing`,
      "本締め後は書類の受け取り以外を変更できません",
    );
  }
  const lockedKey = changedKeys.find(
    (key) => !PATCHABLE_KEYS_BY_PHASE[fiscalPeriod.phase].has(key),
  );
  if (lockedKey != null) {
    throw engineConflictError(
      `Fiscal period ${fiscalPeriod.id} cannot update ${lockedKey} from phase ${fiscalPeriod.phase}`,
      lockedKey === DOCUMENTS_RECEIVED_KEY
        ? "書類の受け取りは本締めのあとに記録してください"
        : "開始後は会計期間の設定を変更できません",
    );
  }
}

export function assertFiscalPeriodLifecycleFlags(
  state: {
    phase: FiscalPeriodPhase;
    openingBalancesCompleted: boolean;
    documentsReceivedCompleted: boolean;
  },
  label: string,
): void {
  if (
    (state.phase === "pre_closing" || state.phase === "post_closing") &&
    !state.openingBalancesCompleted
  ) {
    throw engineValidationError(
      `${label} ${state.phase} phase requires completed opening balances`,
      null,
    );
  }
  if (state.documentsReceivedCompleted && state.phase !== "post_closing") {
    throw engineValidationError(
      `${label} documentsReceivedCompleted requires post_closing phase`,
      null,
    );
  }
}

export function assertFiscalPeriodClosingRecords(
  phase: FiscalPeriodPhase,
  records: { hasPreClosing: boolean; hasClosing: boolean },
  label: string,
): void {
  if (phase === "post_closing") {
    if (records.hasPreClosing && records.hasClosing) return;
    throw engineValidationError(
      `${label} post_closing phase requires pre-closing and closing records`,
      null,
    );
  }
  if (phase === "pre_closing") {
    if (records.hasPreClosing && !records.hasClosing) return;
    throw engineValidationError(
      `${label} pre_closing phase requires only a pre-closing record`,
      null,
    );
  }
  if (records.hasPreClosing || records.hasClosing) {
    throw engineValidationError(
      `${label} ${phase} phase must not contain closing records`,
      null,
    );
  }
}

export const PURGED_FISCAL_PERIOD_MESSAGE =
  "この会計期間のデータは、ここには残っていません";

export function findOverlappingActiveFiscalPeriod<
  Period extends {
    archiveStatus: FiscalPeriodArchiveStatus;
    startDate: string;
    endDate: string;
  },
>(
  range: { startDate: string; endDate: string },
  periods: ReadonlyArray<Period>,
): Period | null {
  return (
    periods.find(
      (period) =>
        period.archiveStatus === "active" &&
        range.startDate <= period.endDate &&
        range.endDate >= period.startDate,
    ) ?? null
  );
}

export function assertNoOverlappingActiveFiscalPeriod(
  range: { startDate: string; endDate: string },
  periods: ReadonlyArray<{
    id: string;
    archiveStatus: FiscalPeriodArchiveStatus;
    startDate: string;
    endDate: string;
  }>,
): void {
  const overlap = findOverlappingActiveFiscalPeriod(range, periods);
  if (overlap != null) {
    throw engineConflictError(
      `Fiscal period ${range.startDate} to ${range.endDate} overlaps active fiscal period ${overlap.id}`,
      "ほかの会計期間と日付が重なっています",
    );
  }
}

export function assertFiscalPeriodArchiveState(
  state: {
    archiveStatus: FiscalPeriodArchiveStatus;
    archivedAt: string | null;
  },
  label: string,
): void {
  if (state.archiveStatus === "active" && state.archivedAt !== null) {
    throw engineValidationError(
      `${label} active fiscal period must not have archivedAt`,
      null,
    );
  }
}

export function assertFiscalPeriodHoldsItsRecords(
  period: { startDate: string; endDate: string },
  entries: ReadonlyArray<{ id: string; date: string }>,
  fixedAssets: ReadonlyArray<{
    id: string;
    acquisitionDate: string;
    disposalDate: string | null;
    status: string;
    openingBookValue: number | null;
  }>,
): void {
  const entryOutsidePeriod = entries.find(
    (entry) => entry.date < period.startDate || entry.date > period.endDate,
  );
  if (entryOutsidePeriod != null) {
    throw engineValidationError(
      `Entry ${entryOutsidePeriod.id} date ${entryOutsidePeriod.date} ` +
        `must be within fiscal period ${period.startDate} to ${period.endDate}`,
      "保存済みの仕訳を含む範囲に会計期間を設定してください",
    );
  }

  const acquisitionAfterPeriod = fixedAssets.find(
    (asset) => asset.acquisitionDate > period.endDate,
  );
  if (acquisitionAfterPeriod != null) {
    throw engineValidationError(
      `Fixed asset ${acquisitionAfterPeriod.id} acquisition date ` +
        `${acquisitionAfterPeriod.acquisitionDate} must not be after ` +
        `fiscal period end ${period.endDate}`,
      "保存済みの固定資産取得日を含む終了日にしてください",
    );
  }

  const disposalOutsidePeriod = fixedAssets.find(
    (asset) =>
      (asset.status === "sold" || asset.status === "disposed") &&
      asset.disposalDate != null &&
      (asset.disposalDate < period.startDate ||
        asset.disposalDate > period.endDate),
  );
  if (disposalOutsidePeriod != null) {
    throw engineValidationError(
      `Fixed asset ${disposalOutsidePeriod.id} disposal date ` +
        `${disposalOutsidePeriod.disposalDate} must be within fiscal period ` +
        `${period.startDate} to ${period.endDate}`,
      "保存済みの固定資産処分日を含む範囲に会計期間を設定してください",
    );
  }

  const openingBookValueOutOfStep = fixedAssets.find(
    (asset) =>
      asset.acquisitionDate < period.startDate !==
      (asset.openingBookValue !== null),
  );
  if (openingBookValueOutOfStep != null) {
    throw engineValidationError(
      `Fixed asset ${openingBookValueOutOfStep.id} acquired on ` +
        `${openingBookValueOutOfStep.acquisitionDate} would change sides of the fiscal period start ${period.startDate}`,
      "期首より前に取得した固定資産が変わるため、この開始日にはできません。固定資産の取得日を直してから変えてください。",
    );
  }
}

export const FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE =
  "期首の残高や、期首より前に取得した固定資産があるため、開始日は変えられません (どれも今の開始日の時点の値です)。終了日は変えられます。別の開始日にするときは、期首の残高と期首より前に取得した固定資産を消してから変えるか、この期間を削除して作り直してください。";

export function assertFiscalPeriodStartKeepsItsOpening(
  current: {
    id: string;
    startDate: string;
    opening: { balanceLines: ReadonlyArray<{ amount: number }> };
  },
  startDate: string,
  fixedAssets: ReadonlyArray<{ openingBookValue: number | null }>,
): void {
  if (startDate === current.startDate) return;
  const holdsTheOpeningOfItsStart =
    current.opening.balanceLines.some((line) => line.amount !== 0) ||
    fixedAssets.some((asset) => asset.openingBookValue !== null);
  if (holdsTheOpeningOfItsStart) {
    throw engineConflictError(
      `Fiscal period ${current.id} holds the opening of ${current.startDate} and cannot start on ${startDate}`,
      FISCAL_PERIOD_START_HELD_BY_OPENING_MESSAGE,
    );
  }
}

export function assertFiscalPeriodReadyForPreClosing(period: {
  id: string;
  startDate: string;
  endDate: string;
  openingBalancesCompleted: boolean;
  opening: unknown;
}): void {
  if (!period.openingBalancesCompleted) {
    throw engineConflictError(
      `Fiscal period ${period.id} cannot run pre-closing before opening balances are completed`,
      "期首のBSを完了してから仮締めしてください",
    );
  }
  assertOpeningMatchesRules(period.opening, period, "Opening", {
    completed: true,
  });
}
