import type { MasterBookAccountType } from "./generated-master-data.js";

export type FiscalPeriodPhase =
  "pre_opening" | "journalizing" | "pre_closing" | "post_closing";

export type FiscalPeriodArchiveStatus = "active" | "purged";

export type EntrySide = "debit" | "credit";

export type EntryLine = {
  side: EntrySide;
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type Entry = {
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: EntryLine[];
};

export type EntryLineRecord = {
  id: string;
  side: EntrySide;
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type EntryRecord = {
  id: string;
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: EntryLineRecord[];
};

export type OpeningBalanceLine = {
  id: string;
  accountId: string;
  amount: number;
};

export type OpeningJournal = {
  id: string;
  date: string;
  description: string;
  businessRate: number;
  lines: EntryLineRecord[];
};

export type FiscalPeriodOpening = {
  balanceLines: OpeningBalanceLine[];
  journals: OpeningJournal[];
};

export type FixedAssetStatus = "active" | "sold" | "disposed" | "retired";

export type FixedAssetDisposalProceedsTo =
  "bank" | "cash" | "owner" | "receivable";

export type FixedAssetAcquisitionPaidFrom =
  "bank" | "cash" | "payable" | "owner";

export type FixedAsset = {
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationMethod: "straight_line";
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  status: FixedAssetStatus;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
  bookAccountId: string;
};

export type FixedAssetRecord = {
  id: string;
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationMethod: "straight_line";
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  status: FixedAssetStatus;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
  bookAccountId: string;
};

export type BookAccount = {
  id: string;
  accountType: MasterBookAccountType;
};
