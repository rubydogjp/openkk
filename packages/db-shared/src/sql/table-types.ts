import type {
  FiscalPeriodDbArchiveStatus,
  FiscalPeriodDbPhase,
  FixedAssetDbAcquisitionPaidFrom,
  FixedAssetDbDisposalProceedsTo,
  FixedAssetDbStatus,
} from "@rubydogjp/openkk-engine";

export type FiscalPeriodDbData = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  phase: FiscalPeriodDbPhase;
  archiveStatus: FiscalPeriodDbArchiveStatus;
  archivedAt: string | null;
  openingBalancesCompleted: boolean;
  documentsReceivedCompleted: boolean;
  masterSetId: string;
};

export type FixedAssetDbData = {
  id: string;
  fiscalPeriodId: string;
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetDbAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationMethod: "straight_line";
  depreciationRate: number | null;
  openingBookValue: number | null;
  businessRate: number;
  status: FixedAssetDbStatus;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetDbDisposalProceedsTo | null;
  bookAccountId: string;
};
