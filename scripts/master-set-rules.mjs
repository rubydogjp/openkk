export const LEGACY_RECORDS_MASTER_SET_ID = "jp-2026";
const MAX_USEFUL_LIFE_YEARS = 100;
const BALANCE_ACCOUNT_TYPES = new Set(["asset", "liability", "equity"]);
const PROFIT_AND_LOSS_ACCOUNT_TYPES = new Set([
  "revenue",
  "cost_of_sales",
  "expense",
]);
const FIRST_NAMED_EXPENSE_ROW = 8;
const LAST_NAMED_EXPENSE_ROW = 25;
export const ACCOUNT_TYPE_OF_PROFIT_AND_LOSS_ROW = new Map([
  [1, "revenue"],
  [2, "cost_of_sales"],
  [5, "cost_of_sales"],
  ...Array.from(
    { length: LAST_NAMED_EXPENSE_ROW - FIRST_NAMED_EXPENSE_ROW + 1 },
    (_, index) => [FIRST_NAMED_EXPENSE_ROW + index, "expense"],
  ),
  [31, "expense"],
  [34, "revenue"],
  [38, "expense"],
  [39, "expense"],
]);
export const PROFIT_AND_LOSS_ROWS_EVERY_SET_NEEDS = [1, 2, 5, 31, 34, 38, 39];
export const BOOK_ACCOUNT_IDS_THE_CODE_WRITES = [
  "acct_cash",
  "acct_bank",
  "acct_depreciation",
  "acct_expense_固定資産除却損",
  "acct_proprietor_withdrawal",
  "acct_proprietor_loan",
  "acct_accrued_revenue",
];
export const BOOK_ACCOUNT_IDS_CARRIED_INTO_CAPITAL_THE_CODE_NEEDS = [
  "acct_proprietor_withdrawal",
  "acct_proprietor_loan",
  "acct_capital",
];
const REVERSED_AT_OPENING_ACCOUNT_TYPES = new Set(["asset", "liability"]);
export const TAX_CATEGORY_IDS_THE_CODE_WRITES = ["tax_10", "tax_out_of_scope"];
export const TAX_CATEGORY_IDS_THE_CODE_READS = ["tax_8"];
export const BUSINESS_CATEGORY_IDS_THE_CODE_WRITES = ["biz_none"];
const BOOK_ACCOUNT_FIELDS_KEPT_BY_ID = [
  "name",
  "accountType",
  "balanceSheetSection",
  "normalBalanceSide",
];

function describeKeptFields(account) {
  return BOOK_ACCOUNT_FIELDS_KEPT_BY_ID.map((field) => account[field]).join(
    " / ",
  );
}

export function validateMasterSets(index, readCatalog) {
  if (!Array.isArray(index) || index.length === 0) {
    throw new Error("master sets index must be a non-empty array");
  }
  if (index[0]?.id !== LEGACY_RECORDS_MASTER_SET_ID) {
    throw new Error(
      `the first master set must be ${LEGACY_RECORDS_MASTER_SET_ID}, which records without a master set are read as`,
    );
  }
  const seenSetIds = new Set();
  const kindById = new Map();
  const bookAccountById = new Map();
  const depreciationByAccountName = new Map();
  const carryoverByAccountName = new Map();
  let previousEffectiveFrom = "";
  return index.map((entry) => {
    if (entry == null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("master set entry must be an object");
    }
    requireNonBlankString(entry.id, "master set id");
    requireNonBlankString(entry.name, `master set name (${entry.id})`);
    requireNonBlankString(entry.file, `master set file (${entry.id})`);
    if (!/^[a-z0-9-]+$/.test(entry.id) || seenSetIds.has(entry.id)) {
      throw new Error(`master set id is invalid or repeated: ${entry.id}`);
    }
    seenSetIds.add(entry.id);
    if (
      !isCalendarDate(entry.effectiveFrom) ||
      entry.effectiveFrom <= previousEffectiveFrom
    ) {
      throw new Error(
        `master set effectiveFrom must be a date later than the previous set: ${entry.id}`,
      );
    }
    previousEffectiveFrom = entry.effectiveFrom;
    const catalog = readCatalog(entry.file);
    validateCatalog(catalog);
    for (const [kind, records] of [
      ["taxCategories", catalog.taxCategories],
      ["businessCategories", catalog.businessCategories],
      ["bookAccounts", catalog.bookAccounts],
    ]) {
      for (const record of records) {
        const known = kindById.get(record.id);
        if (known != null && known !== kind) {
          throw new Error(
            `id "${record.id}" is ${known} in one master set and ${kind} in another`,
          );
        }
        kindById.set(record.id, kind);
      }
    }
    for (const account of catalog.bookAccounts) {
      const known = bookAccountById.get(account.id);
      if (
        known != null &&
        BOOK_ACCOUNT_FIELDS_KEPT_BY_ID.some(
          (field) => known[field] !== account[field],
        )
      ) {
        throw new Error(
          `book account ${account.id} must keep its ${BOOK_ACCOUNT_FIELDS_KEPT_BY_ID.join(", ")} in every master set: ${describeKeptFields(known)} and ${describeKeptFields(account)}`,
        );
      }
      bookAccountById.set(account.id, account);
    }
    const memorandumBookValueOfListed = new Map(
      catalog.depreciableFixedAssetAccounts.map((row) => [
        bookAccountById.get(row.accountId).name,
        row.memorandumBookValue,
      ]),
    );
    for (const account of catalog.bookAccounts) {
      const depreciation = memorandumBookValueOfListed.has(account.name)
        ? `depreciated to ${memorandumBookValueOfListed.get(account.name)} yen`
        : "not depreciated";
      const known = depreciationByAccountName.get(account.name);
      if (known != null && known !== depreciation) {
        throw new Error(
          `the account ${account.name} must be depreciated the same way in every master set that has it, as assets are read by their account whatever the version of their period: ${known} and ${depreciation}`,
        );
      }
      depreciationByAccountName.set(account.name, depreciation);
    }
    const capitalIds = new Set(catalog.accountsCarriedIntoCapital);
    const reversalById = new Map(
      catalog.accountsReversedAtOpening.map((row) => [row.accountId, row]),
    );
    for (const account of catalog.bookAccounts) {
      const reversal = reversalById.get(account.id);
      const carryover = capitalIds.has(account.id)
        ? "carried into 元入金"
        : reversal == null
          ? "carried by its row"
          : reversal.accrual
            ? "reversed at opening as an accrual"
            : "reversed at opening";
      const known = carryoverByAccountName.get(account.name);
      if (known != null && known !== carryover) {
        throw new Error(
          `the account ${account.name} must be carried over the same way in every master set that has it: ${known} and ${carryover}`,
        );
      }
      carryoverByAccountName.set(account.name, carryover);
    }
    return {
      id: entry.id,
      name: entry.name,
      effectiveFrom: entry.effectiveFrom,
      catalog,
    };
  });
}

export function validateCatalog(value) {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("master data must be an object");
  }
  const collections = [
    ["taxCategories", value.taxCategories],
    ["businessCategories", value.businessCategories],
    ["bookAccounts", value.bookAccounts],
  ];
  for (const [name, collection] of collections) {
    if (!Array.isArray(collection)) {
      throw new Error(`${name} must be an array`);
    }
  }

  const seenIds = new Map();
  for (const [kind, records] of collections) {
    for (const record of records) {
      if (
        record == null ||
        typeof record !== "object" ||
        Array.isArray(record)
      ) {
        throw new Error(`${kind} record must be an object`);
      }
      requireNonBlankString(record.id, `${kind} id`);
      requireNonBlankString(record.name, `${kind} name`);
      if (seenIds.has(record.id)) {
        throw new Error(
          `duplicate id "${record.id}" in ${seenIds.get(record.id)} and ${kind}`,
        );
      }
      seenIds.set(record.id, kind);
    }
  }

  const accountTypes = new Set([
    "asset",
    "liability",
    "equity",
    "revenue",
    "cost_of_sales",
    "expense",
  ]);
  const balanceSides = new Set(["debit", "credit"]);
  const balanceSheetSections = new Set([
    "current_asset",
    "fixed_asset",
    "deferred_asset",
    "current_liability",
    "long_term_liability",
    "equity",
    "none",
  ]);
  let previousSortOrder = -1;
  for (const account of value.bookAccounts) {
    requireNonBlankString(
      account.description,
      `book account description (${account.id})`,
    );
    if (typeof account.kana !== "string" || account.kana.trim() === "") {
      throw new Error(`book account kana is invalid: ${account.id}`);
    }
    if (!accountTypes.has(account.accountType)) {
      throw new Error(`book account type is invalid: ${account.id}`);
    }
    if (!balanceSides.has(account.normalBalanceSide)) {
      throw new Error(`normal balance side is invalid: ${account.id}`);
    }
    if (
      typeof account.balanceSheetSection !== "string" ||
      !balanceSheetSections.has(account.balanceSheetSection)
    ) {
      throw new Error(`balance sheet section is invalid: ${account.id}`);
    }
    if (
      !Number.isSafeInteger(account.sortOrder) ||
      account.sortOrder <= previousSortOrder
    ) {
      throw new Error(
        `book account sort order must grow in the order of the file: ${account.id}`,
      );
    }
    previousSortOrder = account.sortOrder;
  }
  validateBalanceSheetRows(value.balanceSheetRows, value.bookAccounts);
  validateProfitAndLossRows(value.profitAndLossRows, value.bookAccounts);
  validateDepreciableFixedAssetAccounts(
    value.depreciableFixedAssetAccounts,
    value.bookAccounts,
  );
  validateStraightLineDepreciationRates(value.straightLineDepreciationRates);
  validateAccountsCarriedIntoCapital(
    value.accountsCarriedIntoCapital,
    value.bookAccounts,
  );
  validateAccountsReversedAtOpening(
    value.accountsReversedAtOpening,
    value.bookAccounts,
    value.accountsCarriedIntoCapital,
  );
  for (const [label, records, ids] of [
    ["book account", value.bookAccounts, BOOK_ACCOUNT_IDS_THE_CODE_WRITES],
    ["tax category", value.taxCategories, TAX_CATEGORY_IDS_THE_CODE_WRITES],
    ["tax category", value.taxCategories, TAX_CATEGORY_IDS_THE_CODE_READS],
    [
      "business category",
      value.businessCategories,
      BUSINESS_CATEGORY_IDS_THE_CODE_WRITES,
    ],
  ]) {
    for (const id of ids) {
      if (!records.some((record) => record.id === id)) {
        throw new Error(
          `the ${label} ${id} that the code writes or reads is missing`,
        );
      }
    }
  }
  for (const category of value.taxCategories) {
    if (
      !Number.isSafeInteger(category.rate) ||
      category.rate < 0 ||
      category.rate > 10_000
    ) {
      throw new Error(`tax category rate is invalid: ${category.id}`);
    }
  }
}

function validateBalanceSheetRows(rows, bookAccounts) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("balanceSheetRows must be a non-empty array");
  }
  const accountById = new Map(
    bookAccounts.map((account) => [account.id, account]),
  );
  const rowOfAccountId = new Map();
  const labels = new Set();
  let profitSlotCount = 0;
  for (const side of ["asset", "liability"]) {
    let blankSlotCount = 0;
    for (const row of rows) {
      const slot = row?.[side];
      if (slot == null || typeof slot !== "object" || Array.isArray(slot)) {
        throw new Error(`balance sheet ${side} slot is invalid`);
      }
      if (slot.kind === "blank") {
        blankSlotCount += 1;
        continue;
      }
      if (slot.kind === "profit") {
        if (side !== "liability") {
          throw new Error("the profit slot belongs to the liability side");
        }
        profitSlotCount += 1;
        continue;
      }
      if (slot.kind !== "account") {
        throw new Error(`balance sheet ${side} slot kind is invalid`);
      }
      requireNonBlankString(slot.label, `balance sheet ${side} label`);
      if (labels.has(slot.label)) {
        throw new Error(`balance sheet label is repeated: ${slot.label}`);
      }
      labels.add(slot.label);
      if (!Array.isArray(slot.accountIds) || slot.accountIds.length === 0) {
        throw new Error(`balance sheet row has no accounts: ${slot.label}`);
      }
      for (const accountId of slot.accountIds) {
        const account = accountById.get(accountId);
        if (
          account == null ||
          !BALANCE_ACCOUNT_TYPES.has(account.accountType)
        ) {
          throw new Error(
            `balance sheet row "${slot.label}" gathers an account that is not a balance account: ${accountId}`,
          );
        }
        if (!belongsOnSide(account, side)) {
          throw new Error(
            `balance sheet row "${slot.label}" is on the ${side} side but gathers ${account.name} (${account.accountType}, ${account.normalBalanceSide})`,
          );
        }
        if (rowOfAccountId.has(accountId)) {
          throw new Error(
            `account ${accountId} is gathered by two balance sheet rows: ${rowOfAccountId.get(accountId)} and ${slot.label}`,
          );
        }
        rowOfAccountId.set(accountId, slot.label);
      }
      if (
        !slot.accountIds.some(
          (accountId) => accountById.get(accountId).name === slot.label,
        )
      ) {
        throw new Error(
          `balance sheet row "${slot.label}" must gather an account of its own name`,
        );
      }
    }
    if (blankSlotCount === 0) {
      throw new Error(
        `the ${side} side needs a blank row for the accounts no row gathers`,
      );
    }
  }
  if (profitSlotCount !== 1) {
    throw new Error("balanceSheetRows must have exactly one profit slot");
  }
  const rowOfAccountName = new Map();
  for (const account of bookAccounts) {
    if (!BALANCE_ACCOUNT_TYPES.has(account.accountType)) continue;
    const row = rowOfAccountId.get(account.id) ?? null;
    if (rowOfAccountName.has(account.name)) {
      if (rowOfAccountName.get(account.name) !== row) {
        throw new Error(
          `the balance accounts named ${account.name} must all be gathered by the same row, as rows gather accounts by name`,
        );
      }
    } else {
      rowOfAccountName.set(account.name, row);
    }
  }
}

function validateProfitAndLossRows(rows, bookAccounts) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("profitAndLossRows must be a non-empty array");
  }
  const accountById = new Map(
    bookAccounts.map((account) => [account.id, account]),
  );
  const rowOfAccountId = new Map();
  let previousRow = 0;
  for (const row of rows) {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("profit and loss row must be an object");
    }
    const accountType = ACCOUNT_TYPE_OF_PROFIT_AND_LOSS_ROW.get(row.row);
    if (accountType == null) {
      throw new Error(
        `profit and loss row ${row.row} is not a row of the form that gathers accounts`,
      );
    }
    if (row.row <= previousRow) {
      throw new Error(
        `profit and loss rows must be listed once each in the order of the form: ${row.row}`,
      );
    }
    previousRow = row.row;
    if (!Array.isArray(row.accountIds) || row.accountIds.length === 0) {
      throw new Error(`profit and loss row ${row.row} has no accounts`);
    }
    for (const accountId of row.accountIds) {
      const account = accountById.get(accountId);
      if (account == null || account.accountType !== accountType) {
        throw new Error(
          `profit and loss row ${row.row} gathers ${accountType} accounts, not ${accountId}`,
        );
      }
      if (rowOfAccountId.has(accountId)) {
        throw new Error(
          `account ${accountId} is gathered by two profit and loss rows: ${rowOfAccountId.get(accountId)} and ${row.row}`,
        );
      }
      rowOfAccountId.set(accountId, row.row);
    }
  }
  for (const neededRow of PROFIT_AND_LOSS_ROWS_EVERY_SET_NEEDS) {
    if (!rows.some((row) => row.row === neededRow)) {
      throw new Error(
        `the profit and loss row ${neededRow} that the statements are worked out from is missing`,
      );
    }
  }
  const rowOfAccountName = new Map();
  for (const account of bookAccounts) {
    if (!PROFIT_AND_LOSS_ACCOUNT_TYPES.has(account.accountType)) continue;
    const key = `${account.accountType}:${account.name}`;
    const row = rowOfAccountId.get(account.id) ?? null;
    if (rowOfAccountName.has(key) && rowOfAccountName.get(key) !== row) {
      throw new Error(
        `the ${account.accountType} accounts named ${account.name} must all be gathered by the same profit and loss row, as rows gather accounts by name`,
      );
    }
    rowOfAccountName.set(key, row);
  }
}

function validateAccountsCarriedIntoCapital(ids, bookAccounts) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error("accountsCarriedIntoCapital must be a non-empty array");
  }
  const accountById = new Map(
    bookAccounts.map((account) => [account.id, account]),
  );
  const seen = new Set();
  for (const id of ids) {
    const account = accountById.get(id);
    if (account == null || !BALANCE_ACCOUNT_TYPES.has(account.accountType)) {
      throw new Error(
        `an account carried into 元入金 must be a balance sheet account of the set: ${id}`,
      );
    }
    if (seen.has(id)) {
      throw new Error(`an account carried into 元入金 is listed twice: ${id}`);
    }
    seen.add(id);
  }
  for (const id of BOOK_ACCOUNT_IDS_CARRIED_INTO_CAPITAL_THE_CODE_NEEDS) {
    if (!seen.has(id)) {
      throw new Error(
        `the account ${id} that the code writes and folds into 元入金 is not carried into 元入金`,
      );
    }
  }
}

function validateAccountsReversedAtOpening(rows, bookAccounts, capitalIds) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("accountsReversedAtOpening must be a non-empty array");
  }
  const accountById = new Map(
    bookAccounts.map((account) => [account.id, account]),
  );
  const seen = new Set();
  for (const row of rows) {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("an account reversed at opening must be an object");
    }
    const account = accountById.get(row.accountId);
    if (
      account == null ||
      !REVERSED_AT_OPENING_ACCOUNT_TYPES.has(account.accountType)
    ) {
      throw new Error(
        `an account reversed at opening must be an asset or a liability of the set: ${row.accountId}`,
      );
    }
    if (typeof row.accrual !== "boolean") {
      throw new Error(
        `an account reversed at opening must say whether it is an accrual: ${row.accountId}`,
      );
    }
    if (seen.has(row.accountId) || capitalIds.includes(row.accountId)) {
      throw new Error(
        `an account reversed at opening is listed twice or also carried into 元入金: ${row.accountId}`,
      );
    }
    seen.add(row.accountId);
  }
}

function validateDepreciableFixedAssetAccounts(rows, bookAccounts) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("depreciableFixedAssetAccounts must be a non-empty array");
  }
  const accountById = new Map(
    bookAccounts.map((account) => [account.id, account]),
  );
  const names = new Set();
  for (const row of rows) {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("depreciable fixed asset account must be an object");
    }
    const account = accountById.get(row.accountId);
    if (account == null || !isDebitFixedAsset(account)) {
      throw new Error(
        `a depreciable account must be a fixed asset on the debit side: ${row.accountId}`,
      );
    }
    if (names.has(account.name)) {
      throw new Error(
        `depreciable accounts are chosen by name, so ${account.name} must be listed once`,
      );
    }
    names.add(account.name);
    if (
      !Number.isSafeInteger(row.memorandumBookValue) ||
      row.memorandumBookValue < 0
    ) {
      throw new Error(
        `the memorandum book value must be a non-negative integer: ${row.accountId}`,
      );
    }
  }
}

function isDebitFixedAsset(account) {
  return (
    account.accountType === "asset" &&
    account.balanceSheetSection === "fixed_asset" &&
    account.normalBalanceSide === "debit"
  );
}

function belongsOnSide(account, side) {
  const contraAsset =
    account.accountType === "asset" && account.normalBalanceSide === "credit";
  return side === "asset"
    ? account.accountType === "asset" && !contraAsset
    : account.accountType !== "asset" || contraAsset;
}

function validateStraightLineDepreciationRates(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("straightLineDepreciationRates must be a non-empty array");
  }
  rows.forEach((row, index) => {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("straight-line depreciation rate row must be an object");
    }
    if (row.usefulLife !== index + 2) {
      throw new Error(
        `straight-line depreciation rates must list every useful life from 2 in order: ${row.usefulLife}`,
      );
    }
    if (
      !Number.isSafeInteger(row.ratePerMille) ||
      row.ratePerMille < 1 ||
      row.ratePerMille > 1000
    ) {
      throw new Error(
        `straight-line depreciation rate must be thousandths from 1 to 1000: ${row.usefulLife}`,
      );
    }
    if (index > 0 && row.ratePerMille > rows[index - 1].ratePerMille) {
      throw new Error(
        `a longer useful life must not have a higher rate: ${row.usefulLife}`,
      );
    }
  });
  if (rows.at(-1).usefulLife !== MAX_USEFUL_LIFE_YEARS) {
    throw new Error(
      `straight-line depreciation rates must go up to ${MAX_USEFUL_LIFE_YEARS} years`,
    );
  }
}

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function requireNonBlankString(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-blank string`);
  }
}
