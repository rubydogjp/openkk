import {
  fixedAssetStatusRequiresDisposal,
  type FixedAsset,
  type FixedAssetAcquisitionPaidFrom,
  type FixedAssetDisposalProceedsTo,
} from "../assist/fixed-asset-data.js";
import {
  computeFixedAssetPeriodDepreciation,
  depreciationTermsOf,
  isDepreciatedByTheLedger,
} from "../assist/fixed-asset-depreciation.js";
import type { OpeningCarryoverRecord } from "../assist/opening-carryover.js";
import type { FiscalPeriodPhase } from "../shared/models.js";
import type { EntryPreviewRow } from "./entries-types.js";
import {
  BUSINESS_RATE_TRANSFER_LOCAL_ID,
  buildBusinessRateTransferEntry,
  excludeBusinessRateTransfer,
  OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
  OUT_OF_SCOPE_TAX_CATEGORY_ID,
  recordToPreviewRows,
  VIRTUAL_ENTRY_LOCAL_ID_PREFIX,
  virtualEntryLocalId,
  type EntryRecord,
} from "./entry-record.js";
import {
  masterSetNamesOf,
  type MasterSetNames,
  type NamedBookAccount,
} from "./master-set-names.js";
import { formatAmount, parseIsoLocalDate } from "../shared/parse-utils.js";
import { MAX_TEXT_FIELD_LENGTH, truncateText } from "../shared/text-limits.js";

const BUSINESS_RATE_TRANSFER_ROW_ID = "business-rate-transfer";
const OWNER_WITHDRAWAL_ACCOUNT_ID = "acct_proprietor_withdrawal";
const OWNER_LOAN_ACCOUNT_ID = "acct_proprietor_loan";
const DEPRECIATION_ACCOUNT_ID = "acct_depreciation";
const RETIREMENT_LOSS_ACCOUNT_ID = "acct_expense_固定資産除却損";
const DISPOSAL_PROCEEDS_ACCOUNT_IDS: Record<
  FixedAssetDisposalProceedsTo,
  string
> = {
  bank: "acct_bank",
  cash: "acct_cash",
  owner: OWNER_WITHDRAWAL_ACCOUNT_ID,
  receivable: "acct_accrued_revenue",
};
const ACQUISITION_PAYMENT_ACCOUNT_IDS: Record<
  FixedAssetAcquisitionPaidFrom,
  string
> = {
  bank: "acct_bank",
  cash: "acct_cash",
  payable: "acct_accrued_expense",
  owner: OWNER_LOAN_ACCOUNT_ID,
};
const TAXABLE_SALE_TAX_CATEGORY_ID = "tax_10";
const TAXABLE_PURCHASE_TAX_CATEGORY_ID = "tax_10";

export function isMaterializedVirtualEntry(entry: {
  localId: string | null;
}): boolean {
  return (
    entry.localId != null &&
    entry.localId.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX)
  );
}

export function buildVirtualOpeningCarryoverEntries(input: {
  fiscalPeriodId: string;
  records: OpeningCarryoverRecord[];
}): EntryRecord[] {
  return input.records
    .filter((record) => record.fiscalPeriodId === input.fiscalPeriodId)
    .map(openingCarryoverEntry);
}

function openingCarryoverEntry(record: OpeningCarryoverRecord): EntryRecord {
  const id = `virtual-opening-carryover-${record.id}`;
  return {
    id,
    fiscalPeriodId: record.fiscalPeriodId,
    date: record.date,
    weekday: "",
    lines: record.lines.map((line) => ({ ...line, id: null })),
    description: record.description,
    businessRate: record.businessRate,
    localId: virtualEntryLocalId(id),
  };
}

export function buildVirtualOpeningCarryoverRows(input: {
  fiscalPeriodId: string;
  records: OpeningCarryoverRecord[];
  yearMonth: string;
}): EntryPreviewRow[] {
  return input.records
    .filter(
      (record) =>
        record.fiscalPeriodId === input.fiscalPeriodId &&
        record.date.startsWith(input.yearMonth),
    )
    .flatMap((record) =>
      recordToPreviewRows(openingCarryoverEntry(record)).map((row) => ({
        ...row,
        virtual: {
          id: `opening-carryover-${record.id}`,
          kind: "opening_carryover" as const,
          sourceId: record.id,
          label: "再振替",
          assistHref: null,
        },
      })),
    );
}

function fixedAssetVirtual(asset: FixedAsset) {
  return {
    id: `fixed-asset-${asset.id}`,
    kind: "fixed_asset" as const,
    sourceId: asset.id,
    label: "固定資産",
    assistHref: `/assist/fixed-assets?asset=${asset.id}`,
  };
}

export function buildVirtualFixedAssetEntries(input: {
  fiscalPeriodId: string;
  masterSetId: string;
  assets: FixedAsset[];
  periodStartDate: string | null;
  periodEndDate: string | null;
}): EntryRecord[] {
  const periodStartDate = validDateText(input.periodStartDate);
  if (periodStartDate == null) return [];
  const names = masterSetNamesOf(input.masterSetId);
  return input.assets
    .filter((asset) => asset.fiscalPeriodId === input.fiscalPeriodId)
    .flatMap((asset) =>
      fixedAssetEntries(asset, periodStartDate, input.periodEndDate, names),
    );
}

export function buildFixedAssetEntriesUntilDisposal(input: {
  asset: FixedAsset;
  periodStartDate: string;
  masterSetId: string;
}): EntryRecord[] {
  const { asset } = input;
  const start = validDateText(input.periodStartDate);
  if (start == null || !fixedAssetStatusRequiresDisposal(asset.status)) {
    return [];
  }
  return fixedAssetEntries(
    asset,
    start,
    null,
    masterSetNamesOf(input.masterSetId),
  ).filter(
    (entry) =>
      entry.id === fixedAssetDepreciationRecordId(asset.id) ||
      entry.id === `virtual-fixed-asset-sale-${asset.id}` ||
      entry.id === `virtual-fixed-asset-sale-difference-${asset.id}` ||
      entry.id === `virtual-fixed-asset-retire-${asset.id}`,
  );
}

export function buildVirtualFixedAssetRows(input: {
  fiscalPeriodId: string;
  masterSetId: string;
  assets: FixedAsset[];
  periodStartDate: string | null;
  periodEndDate: string | null;
  yearMonth: string;
}): EntryPreviewRow[] {
  const periodStartDate = validDateText(input.periodStartDate);
  if (periodStartDate == null) return [];
  const names = masterSetNamesOf(input.masterSetId);
  return input.assets
    .filter((asset) => asset.fiscalPeriodId === input.fiscalPeriodId)
    .flatMap((asset) =>
      fixedAssetEntries(asset, periodStartDate, input.periodEndDate, names)
        .filter((entry) => entry.date.startsWith(input.yearMonth))
        .flatMap((entry) =>
          recordToPreviewRows(entry).map((row) => ({
            ...row,
            virtual: fixedAssetVirtual(asset),
          })),
        ),
    );
}

function validDateText(value: string | null): string | null {
  return value != null && parseIsoLocalDate(value) != null ? value : null;
}

function fixedAssetEntries(
  asset: FixedAsset,
  periodStartDate: string,
  periodEndDate: string | null,
  names: MasterSetNames,
): EntryRecord[] {
  if (!isDepreciatedByTheLedger(asset)) return [];
  const purchase = buildPurchaseEntries({ asset, names });
  const dateText = fixedAssetStatusRequiresDisposal(asset.status)
    ? asset.disposalDate
    : periodEndDate;
  if (dateText == null || parseIsoLocalDate(dateText) == null) return purchase;
  const { depreciation, bookValue } = computeFixedAssetPeriodDepreciation(
    depreciationTermsOf(asset),
    periodStartDate,
    dateText,
  );
  const entries = [
    ...purchase,
    ...buildDepreciationEntries({
      asset,
      depreciation,
      dateText,
      names,
    }),
  ];
  if (fixedAssetStatusRequiresDisposal(asset.status)) {
    entries.push(
      ...(asset.status === "sold"
        ? buildSaleEntries({ asset, disposalDate: dateText, bookValue, names })
        : buildRetirementEntries({
            asset,
            disposalDate: dateText,
            bookValue,
            names,
          })),
    );
  }
  return entries;
}

function fixedAssetDepreciationRecordId(assetId: string): string {
  return `virtual-fixed-asset-${assetId}`;
}

export function fixedAssetDepreciationLocalId(assetId: string): string {
  return virtualEntryLocalId(fixedAssetDepreciationRecordId(assetId));
}

const FIXED_ASSET_DEPRECIATION_LOCAL_ID_PREFIX =
  fixedAssetDepreciationLocalId("");
const FIXED_ASSET_DISPOSAL_RECORD_ID_PREFIXES = [
  "purchase-",
  "sale-",
  "retire-",
];

export function depreciatedFixedAssetIdOf(localId: string): string | null {
  if (!localId.startsWith(FIXED_ASSET_DEPRECIATION_LOCAL_ID_PREFIX)) {
    return null;
  }
  const assetId = localId.slice(
    FIXED_ASSET_DEPRECIATION_LOCAL_ID_PREFIX.length,
  );
  return assetId === "" ||
    FIXED_ASSET_DISPOSAL_RECORD_ID_PREFIXES.some((prefix) =>
      assetId.startsWith(prefix),
    )
    ? null
    : assetId;
}

function buildPurchaseEntries(input: {
  asset: FixedAsset;
  names: MasterSetNames;
}): EntryRecord[] {
  const { asset } = input;
  if (asset.acquisitionPaidFrom == null) return [];
  return buildFixedAssetEntriesFromLines({
    recordId: `virtual-fixed-asset-purchase-${asset.id}`,
    date: asset.acquisitionDate,
    description: fixedAssetDescription(asset.name, "の購入"),
    businessRate: asset.businessRate,
    fiscalPeriodId: asset.fiscalPeriodId,
    taxCategoryId: TAXABLE_PURCHASE_TAX_CATEGORY_ID,
    names: input.names,
    debits: [
      {
        accountName: asset.accountName,
        accountType: "asset",
        bookAccountId: asset.bookAccountId,
        amount: asset.acquisitionCost,
      },
    ],
    credits: [
      {
        ...input.names.account(
          ACQUISITION_PAYMENT_ACCOUNT_IDS[asset.acquisitionPaidFrom],
        ),
        amount: asset.acquisitionCost,
      },
    ],
  });
}

function buildDepreciationEntries(input: {
  asset: FixedAsset;
  depreciation: number;
  dateText: string;
  names: MasterSetNames;
}): EntryRecord[] {
  const { depreciation } = input;
  if (depreciation <= 0) return [];
  return buildFixedAssetEntriesFromLines({
    recordId: fixedAssetDepreciationRecordId(input.asset.id),
    date: input.dateText,
    description: fixedAssetDescription(
      input.asset.name,
      FIXED_ASSET_DEPRECIATION_DESCRIPTION_SUFFIX,
    ),
    businessRate: input.asset.businessRate,
    fiscalPeriodId: input.asset.fiscalPeriodId,
    taxCategoryId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
    names: input.names,
    debits: [
      {
        ...input.names.account(DEPRECIATION_ACCOUNT_ID),
        amount: depreciation,
      },
    ],
    credits: [
      {
        accountName: input.asset.accountName,
        accountType: "asset",
        bookAccountId: input.asset.bookAccountId,
        amount: depreciation,
      },
    ],
  });
}

function buildSaleEntries(input: {
  asset: FixedAsset;
  disposalDate: string;
  bookValue: number;
  names: MasterSetNames;
}): EntryRecord[] {
  const disposalPrice = input.asset.disposalPrice;
  if (disposalPrice == null) {
    throw new Error(
      `sold fixed asset has no disposal price: ${input.asset.id}`,
    );
  }
  const gain = Math.max(0, disposalPrice - input.bookValue);
  const loss = Math.max(0, input.bookValue - disposalPrice);
  const soldForMoney = disposalPrice > 0;
  const bookValueSold =
    soldForMoney && loss > 0 ? disposalPrice : input.bookValue;
  const assetLine = (amount: number): FixedAssetEntryLineInput => ({
    accountName: input.asset.accountName,
    accountType: "asset",
    bookAccountId: input.asset.bookAccountId,
    amount,
  });
  const debits: FixedAssetEntryLineInput[] = [];
  const credits: FixedAssetEntryLineInput[] = [];
  const ownerWithdrawal = input.names.account(OWNER_WITHDRAWAL_ACCOUNT_ID);
  if (soldForMoney) {
    debits.push({
      ...input.names.account(
        DISPOSAL_PROCEEDS_ACCOUNT_IDS[input.asset.disposalProceedsTo ?? "bank"],
      ),
      amount: disposalPrice,
    });
  } else if (loss > 0) {
    debits.push({ ...ownerWithdrawal, amount: loss });
  }
  if (bookValueSold > 0) credits.push(assetLine(bookValueSold));
  if (gain > 0) {
    credits.push({
      ...input.names.account(OWNER_LOAN_ACCOUNT_ID),
      amount: gain,
    });
  }
  const sale = buildFixedAssetEntriesFromLines({
    recordId: `virtual-fixed-asset-sale-${input.asset.id}`,
    date: input.disposalDate,
    description: fixedAssetDescription(input.asset.name, "の売却"),
    businessRate: input.asset.businessRate,
    fiscalPeriodId: input.asset.fiscalPeriodId,
    taxCategoryId: soldForMoney
      ? TAXABLE_SALE_TAX_CATEGORY_ID
      : OUT_OF_SCOPE_TAX_CATEGORY_ID,
    names: input.names,
    debits,
    credits,
  });
  if (!soldForMoney || loss === 0) return sale;
  return [
    ...sale,
    ...buildFixedAssetEntriesFromLines({
      recordId: `virtual-fixed-asset-sale-difference-${input.asset.id}`,
      date: input.disposalDate,
      description: fixedAssetDescription(
        input.asset.name,
        "の売却 (帳簿価額との差)",
      ),
      businessRate: input.asset.businessRate,
      fiscalPeriodId: input.asset.fiscalPeriodId,
      taxCategoryId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
      names: input.names,
      debits: [{ ...ownerWithdrawal, amount: loss }],
      credits: [assetLine(loss)],
    }),
  ];
}

function buildRetirementEntries(input: {
  asset: FixedAsset;
  disposalDate: string;
  bookValue: number;
  names: MasterSetNames;
}): EntryRecord[] {
  if (input.bookValue <= 0) return [];
  return buildFixedAssetEntriesFromLines({
    recordId: `virtual-fixed-asset-retire-${input.asset.id}`,
    date: input.disposalDate,
    description: fixedAssetDescription(input.asset.name, "の除却"),
    businessRate: input.asset.businessRate,
    fiscalPeriodId: input.asset.fiscalPeriodId,
    taxCategoryId: OUT_OF_SCOPE_TAX_CATEGORY_ID,
    names: input.names,
    debits: [
      {
        ...input.names.account(RETIREMENT_LOSS_ACCOUNT_ID),
        amount: input.bookValue,
      },
    ],
    credits: [
      {
        accountName: input.asset.accountName,
        accountType: "asset",
        bookAccountId: input.asset.bookAccountId,
        amount: input.bookValue,
      },
    ],
  });
}

type FixedAssetEntryLineInput = NamedBookAccount & { amount: number };

function buildFixedAssetEntriesFromLines(input: {
  recordId: string;
  fiscalPeriodId: string;
  date: string;
  description: string;
  businessRate: number;
  taxCategoryId: string;
  names: MasterSetNames;
  debits: FixedAssetEntryLineInput[];
  credits: FixedAssetEntryLineInput[];
}): EntryRecord[] {
  if (input.debits.length === 0 && input.credits.length === 0) return [];
  return [
    {
      id: input.recordId,
      fiscalPeriodId: input.fiscalPeriodId,
      date: input.date,
      weekday: "",
      description: input.description,
      businessRate: input.businessRate,
      localId: virtualEntryLocalId(input.recordId),
      lines: [
        ...input.debits.map((line) => ({ ...line, side: "debit" as const })),
        ...input.credits.map((line) => ({ ...line, side: "credit" as const })),
      ].map((line) => ({
        ...line,
        amount: formatAmount(line.amount),
        id: null,
        partnerName: "",
        taxCategoryId: input.taxCategoryId,
        taxCategoryName: input.names.taxCategoryName(input.taxCategoryId),
        businessCategoryId: OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
        businessCategoryName: input.names.businessCategoryName(
          OUT_OF_SCOPE_BUSINESS_CATEGORY_ID,
        ),
      })),
    },
  ];
}

export function buildClosingVirtualEntries(input: {
  fiscalPeriodId: string;
  masterSetId: string;
  periodStartDate: string | null;
  periodEndDate: string | null;
  entries: EntryRecord[];
  assets: FixedAsset[];
  carryovers: OpeningCarryoverRecord[];
}): EntryRecord[] {
  const carryoverEntries = buildVirtualOpeningCarryoverEntries({
    fiscalPeriodId: input.fiscalPeriodId,
    records: input.carryovers,
  });
  const fixedAssetEntries = buildVirtualFixedAssetEntries({
    fiscalPeriodId: input.fiscalPeriodId,
    masterSetId: input.masterSetId,
    assets: input.assets,
    periodStartDate: input.periodStartDate,
    periodEndDate: input.periodEndDate,
  });

  const assistEntries = [...carryoverEntries, ...fixedAssetEntries];

  const transfer =
    input.periodEndDate == null
      ? null
      : buildBusinessRateTransferEntry({
          fiscalPeriodId: input.fiscalPeriodId,
          masterSetId: input.masterSetId,
          entries: [...input.entries, ...assistEntries],
          date: input.periodEndDate,
        });

  return transfer == null ? assistEntries : [...assistEntries, transfer];
}

export type FiscalPeriodEntriesInput = {
  fiscalPeriodId: string;
  masterSetId: string;
  phase: FiscalPeriodPhase;
  periodStartDate: string | null;
  periodEndDate: string | null;
  entries: EntryRecord[];
  assets: FixedAsset[];
  carryovers: OpeningCarryoverRecord[];
};

export function withClosingVirtualEntries(
  input: FiscalPeriodEntriesInput,
): EntryRecord[] {
  if (input.phase === "post_closing") return input.entries;
  const savedLocalIds = localIdsOf(input.entries);
  const realEntries = input.entries.filter(
    (entry) => !isMaterializedVirtualEntry(entry),
  );
  const virtualEntries = buildClosingVirtualEntries({
    fiscalPeriodId: input.fiscalPeriodId,
    masterSetId: input.masterSetId,
    periodStartDate: input.periodStartDate,
    periodEndDate: input.periodEndDate,
    entries: realEntries,
    assets: input.assets,
    carryovers: input.carryovers,
  }).filter(
    (entry) => entry.localId == null || !savedLocalIds.has(entry.localId),
  );
  return [...input.entries, ...virtualEntries];
}

export function buildVirtualEntryRows(
  input: FiscalPeriodEntriesInput & { yearMonth: string },
): EntryPreviewRow[] {
  if (input.phase === "post_closing") return [];
  const savedLocalIds = localIdsOf(input.entries);
  return [
    ...buildVirtualOpeningCarryoverRows({
      fiscalPeriodId: input.fiscalPeriodId,
      records: input.carryovers,
      yearMonth: input.yearMonth,
    }),
    ...buildVirtualFixedAssetRows({
      fiscalPeriodId: input.fiscalPeriodId,
      masterSetId: input.masterSetId,
      assets: input.assets,
      periodStartDate: input.periodStartDate,
      periodEndDate: input.periodEndDate,
      yearMonth: input.yearMonth,
    }),
    ...buildVirtualBusinessRateTransferRows({
      ...input,
      entries: input.entries.filter(
        (entry) => !isMaterializedVirtualEntry(entry),
      ),
    }),
  ].filter((row) => !savedLocalIds.has(virtualEntryLocalId(row.recordId)));
}

function localIdsOf(entries: EntryRecord[]): Set<string> {
  return new Set(
    entries.flatMap((entry) => (entry.localId == null ? [] : [entry.localId])),
  );
}

export function buildAnalyticsEntries(
  input: FiscalPeriodEntriesInput,
): EntryRecord[] {
  return excludeBusinessRateTransfer(withClosingVirtualEntries(input));
}

export function buildVirtualBusinessRateTransferRows(input: {
  fiscalPeriodId: string;
  masterSetId: string;
  periodStartDate: string | null;
  periodEndDate: string | null;
  entries: EntryRecord[];
  assets: FixedAsset[];
  carryovers: OpeningCarryoverRecord[];
  yearMonth: string;
}): EntryPreviewRow[] {
  const transfer = buildClosingVirtualEntries({
    fiscalPeriodId: input.fiscalPeriodId,
    masterSetId: input.masterSetId,
    periodStartDate: input.periodStartDate,
    periodEndDate: input.periodEndDate,
    entries: input.entries,
    assets: input.assets,
    carryovers: input.carryovers,
  }).find((entry) => entry.localId === BUSINESS_RATE_TRANSFER_LOCAL_ID);
  if (transfer == null || !transfer.date.startsWith(input.yearMonth)) return [];
  return recordToPreviewRows(transfer).map((row): EntryPreviewRow => ({
    ...row,
    recordId: BUSINESS_RATE_TRANSFER_ROW_ID,
    virtual: {
      id: BUSINESS_RATE_TRANSFER_ROW_ID,
      kind: "business_rate_transfer",
      sourceId: transfer.id,
      label: "家事按分",
      assistHref: null,
    },
  }));
}

export const FIXED_ASSET_DEPRECIATION_DESCRIPTION_SUFFIX = "の減価償却";

export function fixedAssetDescription(name: string, suffix: string): string {
  return `${truncateText(name, MAX_TEXT_FIELD_LENGTH - suffix.length)}${suffix}`;
}
