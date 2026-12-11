export type OpenkkApiErrorResponse = {
  messageForDeveloper: string;
  messageForUser: string;
  originalMessage: string | null;
  statusCode: number | null;
  code: string | null;
};

export const MAINTENANCE_MODE_ERROR_CODE = "maintenance_mode_enabled";
export const INVALID_REQUEST_ERROR_CODE = "invalid_request";

export type OpenkkHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type OpenkkHttpSuccessStatus = 200 | 201 | 204;
export type OpenkkEmptyRequest = Record<string, never>;
export type OpenkkNoContentResponse = null;

export type PostAuthSessionStartRequest = { redirectUrl: string };
export type PostAuthSessionStartResponse = { authUrl: string };
export type PostAuthSessionCompleteRequest = { state: string; code: string };
export type PostAuthSessionCompleteResponse = { completionCode: string };
export type PostAuthTokenRequest = { completionCode: string };
export type PostAuthTokenResponse = {
  userId: string;
  displayName: string | null;
  email: string | null;
  iconUrl: string | null;
  authProvider: string | null;
};
export type PostAuthSignOutRequest = OpenkkEmptyRequest;
export type PostAuthSignOutResponse = OpenkkNoContentResponse;

export type EntryApiSide = "debit" | "credit";

export type FiscalPeriodApiPhase =
  "pre_opening" | "journalizing" | "pre_closing" | "post_closing";

export type FiscalPeriodApiArchiveStatus = "active" | "archived" | "purged";

export type FixedAssetApiStatus = "active" | "sold" | "disposed" | "retired";

export type FixedAssetApiDisposalProceedsTo =
  "bank" | "cash" | "owner" | "receivable";

export type FixedAssetApiAcquisitionPaidFrom =
  "bank" | "cash" | "payable" | "owner";

export type MasterBookAccountApiAccountType =
  "asset" | "liability" | "equity" | "revenue" | "cost_of_sales" | "expense";

export type EntryLineApiRecord = {
  id: string;
  side: EntryApiSide;
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type EntryLineInput = {
  side: EntryApiSide;
  bookAccountId: string;
  amount: number;
  partnerName: string;
  taxCategoryId: string;
  businessCategoryId: string;
};

export type EntryApiRecord = {
  id: string;
  userId: string;
  fiscalPeriodId: string;
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: EntryLineApiRecord[];
  createdAt: string;
  updatedAt: string;
};

export type EntryUpsertInput = {
  date: string;
  description: string;
  localId: string | null;
  businessRate: number;
  lines: EntryLineInput[];
};

export type OpeningBalanceLineApiRecord = {
  id: string;
  accountId: string;
  amount: number;
};

export type OpeningJournalApiRecord = {
  id: string;
  date: string;
  description: string;
  businessRate: number;
  lines: EntryLineApiRecord[];
};

export type FiscalPeriodOpeningApiRecord = {
  balanceLines: OpeningBalanceLineApiRecord[];
  journals: OpeningJournalApiRecord[];
};

export type FiscalPeriodApiRecord = {
  id: string;
  userId: string;
  name: string;
  startDate: string;
  endDate: string;
  phase: FiscalPeriodApiPhase;
  archiveStatus: FiscalPeriodApiArchiveStatus;
  archivedAt: string | null;
  openingBalancesCompleted: boolean;
  documentsReceivedCompleted: boolean;
  masterSetId: string;
  opening: FiscalPeriodOpeningApiRecord;
  createdAt: string;
  updatedAt: string;
};

export type FiscalPeriodCreateInput = {
  name: string;
  startDate: string;
  endDate: string;
};

export type FiscalPeriodNextCreateInput = {
  sourceFiscalPeriodId: string;
  name: string;
  startDate: string;
  endDate: string;
  carryBalances: boolean;
  reversalEntryIds: string[];
  carryFixedAssets: boolean;
};

export type FiscalPeriodCarryoverApplyInput = {
  sourceFiscalPeriodId: string;
  carryBalances: boolean;
  reversalEntryIds: string[] | null;
  carryFixedAssets: boolean;
};

export type FiscalPeriodCarryoverFromArchiveApplyInput = {
  archive: FiscalPeriodArchiveImportInput;
  carryBalances: boolean;
  reversalEntryIds: string[] | null;
  carryFixedAssets: boolean;
};

export type FiscalPeriodPatchInput = {
  name?: string;
  startDate?: string;
  endDate?: string;
  openingBalancesCompleted?: boolean;
  documentsReceivedCompleted?: boolean;
  masterSetId?: string;
  openingBalanceLines?: OpeningBalanceLineApiRecord[];
};

export type FiscalPeriodArchiveImportInput = {
  manifest: Record<string, unknown>;
  fiscalPeriod: Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
  closings: Array<Record<string, unknown>>;
};

export type FixedAssetApiRecord = {
  id: string;
  userId: string;
  fiscalPeriodId: string;
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetApiAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationMethod: "straight_line";
  depreciationRate: number;
  openingBookValue: number | null;
  businessRate: number;
  status: FixedAssetApiStatus;
  disposalDate: string | null;
  disposalPrice: number | null;
  disposalProceedsTo: FixedAssetApiDisposalProceedsTo | null;
  bookAccountId: string;
  createdAt: string;
  updatedAt: string;
};

export type FixedAssetCreateInput = {
  name: string;
  acquisitionDate: string;
  acquisitionCost: number;
  acquisitionPaidFrom: FixedAssetApiAcquisitionPaidFrom | null;
  usefulLife: number;
  depreciationMethod: "straight_line";
  openingBookValue: number | null;
  businessRate: number;
  bookAccountId: string;
};

export type FixedAssetPatchInput = {
  name?: string;
  acquisitionDate?: string;
  acquisitionCost?: number;
  acquisitionPaidFrom?: FixedAssetApiAcquisitionPaidFrom | null;
  usefulLife?: number;
  depreciationMethod?: "straight_line";
  openingBookValue?: number | null;
  businessRate?: number;
  status?: FixedAssetApiStatus;
  disposalDate?: string | null;
  disposalPrice?: number | null;
  disposalProceedsTo?: FixedAssetApiDisposalProceedsTo | null;
  bookAccountId?: string;
};

export type MasterBookAccountApiNormalBalanceSide = "debit" | "credit";

export type MasterBookAccountApiBalanceSheetSection =
  | "current_asset"
  | "fixed_asset"
  | "deferred_asset"
  | "current_liability"
  | "long_term_liability"
  | "equity"
  | "none";

export type MasterBookAccountApiRecord = {
  id: string;
  name: string;
  description: string;
  kana: string;
  normalBalanceSide: MasterBookAccountApiNormalBalanceSide;
  accountType: MasterBookAccountApiAccountType;
  balanceSheetSection: MasterBookAccountApiBalanceSheetSection;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type MasterTaxCategoryApiRecord = {
  id: string;
  name: string;
  rate: number;
  createdAt: string;
  updatedAt: string;
};

export type MasterBusinessCategoryApiRecord = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type MaintenanceStatus = {
  enabled: boolean;
  title: string;
  message: string;
  updatedAt: string | null;
};

export type GetMaintenanceRequest = OpenkkEmptyRequest;
export type GetMaintenanceResponse = MaintenanceStatus;

export type PutPreClosingRequest = { fiscalPeriodId: string };
export type PutPreClosingResponse = { fiscalPeriod: FiscalPeriodApiRecord };
export type DeletePreClosingRequest = { fiscalPeriodId: string };
export type DeletePreClosingResponse = { fiscalPeriod: FiscalPeriodApiRecord };

export type PutClosingRequest = {
  fiscalPeriodId: string;
  entries: EntryUpsertInput[];
};
export type PutClosingResponse = { fiscalPeriod: FiscalPeriodApiRecord };

export type GetEntriesRequest = { fiscalPeriodId: string };
export type GetEntriesResponse = { entries: EntryApiRecord[] };
export type PostEntryRequest = {
  fiscalPeriodId: string;
  input: EntryUpsertInput;
};
export type PostEntryResponse = { entry: EntryApiRecord };
export type PutEntryRequest = {
  fiscalPeriodId: string;
  id: string;
  input: EntryUpsertInput;
};
export type PutEntryResponse = { entry: EntryApiRecord };
export type DeleteEntryRequest = { fiscalPeriodId: string; id: string };
export type DeleteEntryResponse = OpenkkNoContentResponse;
export type PostEntriesImportRequest = {
  fiscalPeriodId: string;
  entries: EntryUpsertInput[];
};
export type PostEntriesImportResponse = {
  importedCount: number;
  entries: EntryApiRecord[];
};
export type EntryChangesInput = {
  updates: Array<{ id: string; input: EntryUpsertInput }>;
  creates: EntryUpsertInput[];
  removeIds: string[];
};
export type PostEntryChangesRequest = {
  fiscalPeriodId: string;
  changes: EntryChangesInput;
};
export type PostEntryChangesResponse = OpenkkNoContentResponse;

export type GetFiscalPeriodsRequest = OpenkkEmptyRequest;
export type GetFiscalPeriodsResponse = {
  fiscalPeriods: FiscalPeriodApiRecord[];
};
export type PostFiscalPeriodRequest = { input: FiscalPeriodCreateInput };
export type PostFiscalPeriodResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type PostNextFiscalPeriodRequest = {
  input: FiscalPeriodNextCreateInput;
};
export type PostNextFiscalPeriodResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type PostFiscalPeriodCarryoverRequest = {
  id: string;
  input: FiscalPeriodCarryoverApplyInput;
};
export type PostFiscalPeriodCarryoverResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type PostFiscalPeriodCarryoverFromArchiveRequest = {
  id: string;
  input: FiscalPeriodCarryoverFromArchiveApplyInput;
};
export type PostFiscalPeriodCarryoverFromArchiveResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type PostArchivedFiscalPeriodRequest = {
  input: FiscalPeriodArchiveImportInput;
};
export type PostArchivedFiscalPeriodResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type PatchFiscalPeriodRequest = {
  id: string;
  input: FiscalPeriodPatchInput;
};
export type PatchFiscalPeriodResponse = { fiscalPeriod: FiscalPeriodApiRecord };
export type PostFiscalPeriodStartRequest = { id: string };
export type PostFiscalPeriodStartResponse = {
  fiscalPeriod: FiscalPeriodApiRecord;
};
export type DeleteFiscalPeriodRequest = { id: string };
export type DeleteFiscalPeriodResponse = OpenkkNoContentResponse;

export type GetFixedAssetsRequest = { fiscalPeriodId: string };
export type GetFixedAssetsResponse = { fixedAssets: FixedAssetApiRecord[] };
export type PostFixedAssetRequest = {
  fiscalPeriodId: string;
  input: FixedAssetCreateInput;
};
export type PostFixedAssetResponse = { fixedAsset: FixedAssetApiRecord };
export type PatchFixedAssetRequest = {
  fiscalPeriodId: string;
  id: string;
  input: FixedAssetPatchInput;
};
export type PatchFixedAssetResponse = { fixedAsset: FixedAssetApiRecord };
export type DeleteFixedAssetRequest = { fiscalPeriodId: string; id: string };
export type DeleteFixedAssetResponse = OpenkkNoContentResponse;

export type GetMasterBookAccountsRequest = OpenkkEmptyRequest;
export type GetMasterBookAccountsResponse = {
  bookAccounts: MasterBookAccountApiRecord[];
};
export type GetMasterTaxCategoriesRequest = OpenkkEmptyRequest;
export type GetMasterTaxCategoriesResponse = {
  taxCategories: MasterTaxCategoryApiRecord[];
};
export type GetMasterBusinessCategoriesRequest = OpenkkEmptyRequest;
export type GetMasterBusinessCategoriesResponse = {
  businessCategories: MasterBusinessCategoryApiRecord[];
};
export type MasterSetApiRecord = {
  id: string;
  name: string;
  effectiveFrom: string;
  bookAccounts: MasterBookAccountApiRecord[];
  taxCategories: MasterTaxCategoryApiRecord[];
  businessCategories: MasterBusinessCategoryApiRecord[];
};
export type GetMasterSetsRequest = OpenkkEmptyRequest;
export type GetMasterSetsResponse = { masterSets: MasterSetApiRecord[] };

export type OpenkkHttpEndpointSpec<
  Request,
  Response,
  SuccessStatus extends OpenkkHttpSuccessStatus,
> = {
  method: OpenkkHttpMethod;
  path: string;
  successStatus: SuccessStatus;
  request: Request;
  response: Response;
};

export type OpenkkHttpEndpointSpecs = {
  authStartSession: OpenkkHttpEndpointSpec<
    PostAuthSessionStartRequest,
    PostAuthSessionStartResponse,
    200
  >;
  authCompleteSession: OpenkkHttpEndpointSpec<
    PostAuthSessionCompleteRequest,
    PostAuthSessionCompleteResponse,
    200
  >;
  authRedeemCompletionCode: OpenkkHttpEndpointSpec<
    PostAuthTokenRequest,
    PostAuthTokenResponse,
    200
  >;
  authSignOut: OpenkkHttpEndpointSpec<
    PostAuthSignOutRequest,
    PostAuthSignOutResponse,
    204
  >;
  preClosingRun: OpenkkHttpEndpointSpec<
    PutPreClosingRequest,
    PutPreClosingResponse,
    200
  >;
  preClosingCancel: OpenkkHttpEndpointSpec<
    DeletePreClosingRequest,
    DeletePreClosingResponse,
    200
  >;
  closingRun: OpenkkHttpEndpointSpec<
    PutClosingRequest,
    PutClosingResponse,
    200
  >;
  entriesGetAll: OpenkkHttpEndpointSpec<
    GetEntriesRequest,
    GetEntriesResponse,
    200
  >;
  entryCreate: OpenkkHttpEndpointSpec<PostEntryRequest, PostEntryResponse, 201>;
  entryUpdate: OpenkkHttpEndpointSpec<PutEntryRequest, PutEntryResponse, 200>;
  entryRemove: OpenkkHttpEndpointSpec<
    DeleteEntryRequest,
    DeleteEntryResponse,
    204
  >;
  entryImportMany: OpenkkHttpEndpointSpec<
    PostEntriesImportRequest,
    PostEntriesImportResponse,
    200
  >;
  entryApplyChanges: OpenkkHttpEndpointSpec<
    PostEntryChangesRequest,
    PostEntryChangesResponse,
    204
  >;
  fiscalPeriodsGetAll: OpenkkHttpEndpointSpec<
    GetFiscalPeriodsRequest,
    GetFiscalPeriodsResponse,
    200
  >;
  fiscalPeriodCreate: OpenkkHttpEndpointSpec<
    PostFiscalPeriodRequest,
    PostFiscalPeriodResponse,
    201
  >;
  fiscalPeriodNextCreate: OpenkkHttpEndpointSpec<
    PostNextFiscalPeriodRequest,
    PostNextFiscalPeriodResponse,
    201
  >;
  fiscalPeriodCarryoverApply: OpenkkHttpEndpointSpec<
    PostFiscalPeriodCarryoverRequest,
    PostFiscalPeriodCarryoverResponse,
    200
  >;
  fiscalPeriodCarryoverFromArchiveApply: OpenkkHttpEndpointSpec<
    PostFiscalPeriodCarryoverFromArchiveRequest,
    PostFiscalPeriodCarryoverFromArchiveResponse,
    200
  >;
  fiscalPeriodImportArchived: OpenkkHttpEndpointSpec<
    PostArchivedFiscalPeriodRequest,
    PostArchivedFiscalPeriodResponse,
    201
  >;
  fiscalPeriodPatch: OpenkkHttpEndpointSpec<
    PatchFiscalPeriodRequest,
    PatchFiscalPeriodResponse,
    200
  >;
  fiscalPeriodStart: OpenkkHttpEndpointSpec<
    PostFiscalPeriodStartRequest,
    PostFiscalPeriodStartResponse,
    200
  >;
  fiscalPeriodRemove: OpenkkHttpEndpointSpec<
    DeleteFiscalPeriodRequest,
    DeleteFiscalPeriodResponse,
    204
  >;
  fixedAssetsGetAll: OpenkkHttpEndpointSpec<
    GetFixedAssetsRequest,
    GetFixedAssetsResponse,
    200
  >;
  fixedAssetCreate: OpenkkHttpEndpointSpec<
    PostFixedAssetRequest,
    PostFixedAssetResponse,
    201
  >;
  fixedAssetPatch: OpenkkHttpEndpointSpec<
    PatchFixedAssetRequest,
    PatchFixedAssetResponse,
    200
  >;
  fixedAssetRemove: OpenkkHttpEndpointSpec<
    DeleteFixedAssetRequest,
    DeleteFixedAssetResponse,
    204
  >;
  masterBookAccounts: OpenkkHttpEndpointSpec<
    GetMasterBookAccountsRequest,
    GetMasterBookAccountsResponse,
    200
  >;
  masterTaxCategories: OpenkkHttpEndpointSpec<
    GetMasterTaxCategoriesRequest,
    GetMasterTaxCategoriesResponse,
    200
  >;
  masterBusinessCategories: OpenkkHttpEndpointSpec<
    GetMasterBusinessCategoriesRequest,
    GetMasterBusinessCategoriesResponse,
    200
  >;
  masterSets: OpenkkHttpEndpointSpec<
    GetMasterSetsRequest,
    GetMasterSetsResponse,
    200
  >;
  maintenanceGet: OpenkkHttpEndpointSpec<
    GetMaintenanceRequest,
    GetMaintenanceResponse,
    200
  >;
};

export type OpenkkHttpEndpointKey = keyof OpenkkHttpEndpointSpecs;

export const OPENKK_HTTP_ENDPOINTS = {
  authStartSession: {
    method: "POST",
    path: "/auth/session/start",
    successStatus: 200,
  },
  authCompleteSession: {
    method: "POST",
    path: "/auth/session/complete",
    successStatus: 200,
  },
  authRedeemCompletionCode: {
    method: "POST",
    path: "/auth/token",
    successStatus: 200,
  },
  authSignOut: { method: "POST", path: "/auth/sign-out", successStatus: 204 },
  preClosingRun: {
    method: "PUT",
    path: "/fiscal-periods/{fiscalPeriodId}/pre-closing",
    successStatus: 200,
  },
  preClosingCancel: {
    method: "DELETE",
    path: "/fiscal-periods/{fiscalPeriodId}/pre-closing",
    successStatus: 200,
  },
  closingRun: {
    method: "PUT",
    path: "/fiscal-periods/{fiscalPeriodId}/closing",
    successStatus: 200,
  },
  entriesGetAll: {
    method: "GET",
    path: "/fiscal-periods/{fiscalPeriodId}/entries",
    successStatus: 200,
  },
  entryCreate: {
    method: "POST",
    path: "/fiscal-periods/{fiscalPeriodId}/entries",
    successStatus: 201,
  },
  entryUpdate: {
    method: "PUT",
    path: "/fiscal-periods/{fiscalPeriodId}/entries/{id}",
    successStatus: 200,
  },
  entryRemove: {
    method: "DELETE",
    path: "/fiscal-periods/{fiscalPeriodId}/entries/{id}",
    successStatus: 204,
  },
  entryImportMany: {
    method: "POST",
    path: "/fiscal-periods/{fiscalPeriodId}/entries/import",
    successStatus: 200,
  },
  entryApplyChanges: {
    method: "POST",
    path: "/fiscal-periods/{fiscalPeriodId}/entries/changes",
    successStatus: 204,
  },
  fiscalPeriodsGetAll: {
    method: "GET",
    path: "/fiscal-periods",
    successStatus: 200,
  },
  fiscalPeriodCreate: {
    method: "POST",
    path: "/fiscal-periods",
    successStatus: 201,
  },
  fiscalPeriodNextCreate: {
    method: "POST",
    path: "/fiscal-periods/create-next",
    successStatus: 201,
  },
  fiscalPeriodCarryoverApply: {
    method: "POST",
    path: "/fiscal-periods/{id}/apply-carryover",
    successStatus: 200,
  },
  fiscalPeriodCarryoverFromArchiveApply: {
    method: "POST",
    path: "/fiscal-periods/{id}/apply-carryover-from-archive",
    successStatus: 200,
  },
  fiscalPeriodImportArchived: {
    method: "POST",
    path: "/fiscal-periods/import-archived",
    successStatus: 201,
  },
  fiscalPeriodPatch: {
    method: "PATCH",
    path: "/fiscal-periods/{id}",
    successStatus: 200,
  },
  fiscalPeriodStart: {
    method: "POST",
    path: "/fiscal-periods/{id}/start",
    successStatus: 200,
  },
  fiscalPeriodRemove: {
    method: "DELETE",
    path: "/fiscal-periods/{id}",
    successStatus: 204,
  },
  fixedAssetsGetAll: {
    method: "GET",
    path: "/fiscal-periods/{fiscalPeriodId}/fixed-assets",
    successStatus: 200,
  },
  fixedAssetCreate: {
    method: "POST",
    path: "/fiscal-periods/{fiscalPeriodId}/fixed-assets",
    successStatus: 201,
  },
  fixedAssetPatch: {
    method: "PATCH",
    path: "/fiscal-periods/{fiscalPeriodId}/fixed-assets/{id}",
    successStatus: 200,
  },
  fixedAssetRemove: {
    method: "DELETE",
    path: "/fiscal-periods/{fiscalPeriodId}/fixed-assets/{id}",
    successStatus: 204,
  },
  masterBookAccounts: {
    method: "GET",
    path: "/master/book-accounts",
    successStatus: 200,
  },
  masterTaxCategories: {
    method: "GET",
    path: "/master/tax-categories",
    successStatus: 200,
  },
  masterBusinessCategories: {
    method: "GET",
    path: "/master/business-categories",
    successStatus: 200,
  },
  masterSets: {
    method: "GET",
    path: "/master/sets",
    successStatus: 200,
  },
  maintenanceGet: {
    method: "GET",
    path: "/maintenance",
    successStatus: 200,
  },
} as const satisfies {
  [Key in OpenkkHttpEndpointKey]: Pick<
    OpenkkHttpEndpointSpecs[Key],
    "method" | "path" | "successStatus"
  >;
};

export interface AuthApi {
  startSession(redirectUrl: string): Promise<PostAuthSessionStartResponse>;
  completeSession(
    state: string,
    code: string,
  ): Promise<PostAuthSessionCompleteResponse>;
  redeemCompletionCode(completionCode: string): Promise<PostAuthTokenResponse>;
  signOut(): Promise<void>;
}

export interface ClosingsApi {
  run(
    fiscalPeriodId: string,
    entries: EntryUpsertInput[],
  ): Promise<FiscalPeriodApiRecord>;
}

export interface PreClosingsApi {
  run(fiscalPeriodId: string): Promise<FiscalPeriodApiRecord>;
  cancel(fiscalPeriodId: string): Promise<FiscalPeriodApiRecord>;
}

export interface EntriesApi {
  getAll(fiscalPeriodId: string): Promise<EntryApiRecord[]>;
  create(
    fiscalPeriodId: string,
    input: EntryUpsertInput,
  ): Promise<EntryApiRecord>;
  update(
    fiscalPeriodId: string,
    id: string,
    input: EntryUpsertInput,
  ): Promise<EntryApiRecord>;
  remove(fiscalPeriodId: string, id: string): Promise<void>;
  importMany(
    fiscalPeriodId: string,
    entries: EntryUpsertInput[],
  ): Promise<PostEntriesImportResponse>;
  applyChanges(
    fiscalPeriodId: string,
    changes: EntryChangesInput,
  ): Promise<void>;
}

export interface FiscalPeriodsApi {
  getAll(): Promise<FiscalPeriodApiRecord[]>;
  create(input: FiscalPeriodCreateInput): Promise<FiscalPeriodApiRecord>;
  createNext(
    input: FiscalPeriodNextCreateInput,
  ): Promise<FiscalPeriodApiRecord>;
  applyCarryover(
    id: string,
    input: FiscalPeriodCarryoverApplyInput,
  ): Promise<FiscalPeriodApiRecord>;
  applyCarryoverFromArchive(
    id: string,
    input: FiscalPeriodCarryoverFromArchiveApplyInput,
  ): Promise<FiscalPeriodApiRecord>;
  importArchived(
    input: FiscalPeriodArchiveImportInput,
  ): Promise<FiscalPeriodApiRecord>;
  start(id: string): Promise<FiscalPeriodApiRecord>;
  patch(
    id: string,
    input: FiscalPeriodPatchInput,
  ): Promise<FiscalPeriodApiRecord>;
  remove(id: string): Promise<void>;
}

export interface FixedAssetsApi {
  getAll(fiscalPeriodId: string): Promise<FixedAssetApiRecord[]>;
  create(
    fiscalPeriodId: string,
    input: FixedAssetCreateInput,
  ): Promise<FixedAssetApiRecord>;
  patch(
    fiscalPeriodId: string,
    id: string,
    input: FixedAssetPatchInput,
  ): Promise<FixedAssetApiRecord>;
  remove(fiscalPeriodId: string, id: string): Promise<void>;
}

export interface MasterDataApi {
  getBookAccounts(): Promise<MasterBookAccountApiRecord[]>;
  getTaxCategories(): Promise<MasterTaxCategoryApiRecord[]>;
  getBusinessCategories(): Promise<MasterBusinessCategoryApiRecord[]>;
  getMasterSets(): Promise<MasterSetApiRecord[]>;
}

export interface MaintenanceApi {
  get(): Promise<MaintenanceStatus>;
}

export interface OpenkkBackendPort {
  auth: AuthApi;
  preClosings: PreClosingsApi;
  closings: ClosingsApi;
  entries: EntriesApi;
  fiscalPeriods: FiscalPeriodsApi;
  fixedAssets: FixedAssetsApi;
  masterData: MasterDataApi;
  maintenance: MaintenanceApi;
}
