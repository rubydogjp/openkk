import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { formatGenerated } from "./format-generated.mjs";
import { validateMasterSets } from "./master-set-rules.mjs";

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRelativePath = "resources/gen/master-sets";
const sourceDirectory = join(rootDirectory, sourceRelativePath);
const index = JSON.parse(
  readFileSync(join(sourceDirectory, "index.json"), "utf8"),
);
const checkOnly = process.argv.includes("--check");
const masterSets = validateMasterSets(index, (file) =>
  JSON.parse(readFileSync(join(sourceDirectory, file), "utf8")),
);

const outputs = [
  {
    path: join(
      rootDirectory,
      "packages",
      "engine",
      "src",
      "domain",
      "generated-master-data.ts",
    ),
    source: buildTypescript(masterSets, {
      accountTypeName: "MasterBookAccountType",
      declareAccountType: true,
      header: "",
    }),
  },
  {
    path: join(
      rootDirectory,
      "packages",
      "driver",
      "src",
      "domain",
      "entries",
      "generated-master-data.ts",
    ),
    source: buildTypescript(masterSets, {
      accountTypeName: "BookAccountType",
      declareAccountType: false,
      header: 'import type { BookAccountType } from "./book-account.js";\n\n',
    }),
  },
];

const staleOutputs = [];
for (const output of outputs) {
  const source = await formatGenerated(output.path, output.source);
  if (checkOnly) {
    if (readFileSync(output.path, "utf8") !== source) {
      staleOutputs.push(relative(rootDirectory, output.path));
    }
  } else {
    writeFileSync(output.path, source);
  }
}

if (staleOutputs.length > 0) {
  throw new Error(`Generated master data is stale: ${staleOutputs.join(", ")}`);
}

if (!checkOnly) {
  for (const masterSet of masterSets) {
    console.log(
      `generated ${masterSet.id}: ${masterSet.catalog.bookAccounts.length} book accounts, ` +
        `${masterSet.catalog.taxCategories.length} tax categories, ` +
        `${masterSet.catalog.businessCategories.length} business categories`,
    );
  }
}

function quoted(value) {
  return JSON.stringify(String(value));
}

function buildTypescript(
  value,
  { accountTypeName, declareAccountType, header },
) {
  let source =
    `// Generated from ${sourceRelativePath}. Do not edit directly.\n` +
    "// Regenerate: npm run gen-master-data\n\n" +
    header;
  if (declareAccountType) {
    source +=
      `export type ${accountTypeName} =\n` +
      '  | "asset"\n  | "liability"\n  | "equity"\n' +
      '  | "revenue"\n  | "cost_of_sales"\n  | "expense";\n\n';
  }
  source += 'export type NormalBalanceSide = "debit" | "credit";\n\n';
  source +=
    "export type BalanceSheetSection =\n" +
    '  | "current_asset"\n  | "fixed_asset"\n  | "deferred_asset"\n' +
    '  | "current_liability"\n  | "long_term_liability"\n  | "equity"\n  | "none";\n\n';
  source +=
    "export type DefaultBookAccount = {\n" +
    "  id: string;\n  name: string;\n  description: string;\n  kana: string;\n" +
    `  normalBalanceSide: NormalBalanceSide;\n  accountType: ${accountTypeName};\n` +
    "  balanceSheetSection: BalanceSheetSection;\n  sortOrder: number;\n};\n\n";
  source +=
    "export type DefaultTaxCategory = { id: string; name: string; rate: number };\n" +
    "export type DefaultBusinessCategory = { id: string; name: string };\n\n";

  source +=
    "export type MasterBalanceSheetSlot =\n" +
    '  | {\n      kind: "account";\n      label: string;\n' +
    "      accountIds: string[];\n    }\n" +
    '  | { kind: "blank" }\n  | { kind: "profit" };\n\n' +
    "export type StraightLineDepreciationRate = {\n" +
    "  usefulLife: number;\n  ratePerMille: number;\n};\n\n" +
    "export type MasterBalanceSheetRow = {\n" +
    "  asset: MasterBalanceSheetSlot;\n  liability: MasterBalanceSheetSlot;\n};\n\n" +
    "export type MasterProfitAndLossRow = {\n" +
    "  row: number;\n  accountIds: string[];\n};\n\n" +
    "export type MasterDepreciableFixedAssetAccount = {\n" +
    "  accountId: string;\n  memorandumBookValue: number;\n};\n\n" +
    "export type MasterAccountReversedAtOpening = {\n" +
    "  accountId: string;\n  accrual: boolean;\n};\n\n";
  source +=
    "export type MasterSet = {\n" +
    "  id: string;\n  name: string;\n  effectiveFrom: string;\n" +
    "  bookAccounts: DefaultBookAccount[];\n" +
    "  taxCategories: DefaultTaxCategory[];\n" +
    "  businessCategories: DefaultBusinessCategory[];\n" +
    "  balanceSheetRows: MasterBalanceSheetRow[];\n" +
    "  profitAndLossRows: MasterProfitAndLossRow[];\n" +
    "  depreciableFixedAssetAccounts: MasterDepreciableFixedAssetAccount[];\n" +
    "  straightLineDepreciationRates: StraightLineDepreciationRate[];\n" +
    "  accountsCarriedIntoCapital: string[];\n" +
    "  accountsReversedAtOpening: MasterAccountReversedAtOpening[];\n" +
    "};\n\n";
  source += "export const MASTER_SETS: MasterSet[] = [\n";
  for (const masterSet of value) {
    source += "  {\n";
    source += `    id: ${quoted(masterSet.id)},\n`;
    source += `    name: ${quoted(masterSet.name)},\n`;
    source += `    effectiveFrom: ${quoted(masterSet.effectiveFrom)},\n`;
    source += "    bookAccounts: [\n";
    for (const account of masterSet.catalog.bookAccounts) {
      source += formatBookAccount(account);
    }
    source += "    ],\n    taxCategories: [\n";
    for (const category of masterSet.catalog.taxCategories) {
      source += `      { id: ${quoted(category.id)}, name: ${quoted(category.name)}, rate: ${category.rate} },\n`;
    }
    source += "    ],\n    businessCategories: [\n";
    for (const category of masterSet.catalog.businessCategories) {
      source += `      { id: ${quoted(category.id)}, name: ${quoted(category.name)} },\n`;
    }
    source += "    ],\n";
    source += "    balanceSheetRows: [\n";
    for (const row of masterSet.catalog.balanceSheetRows) {
      source +=
        `      { asset: ${formatBalanceSheetSlot(row.asset)}, ` +
        `liability: ${formatBalanceSheetSlot(row.liability)} },\n`;
    }
    source += "    ],\n";
    source += "    profitAndLossRows: [\n";
    for (const row of masterSet.catalog.profitAndLossRows) {
      source += `      { row: ${row.row}, accountIds: [${row.accountIds.map(quoted).join(", ")}] },\n`;
    }
    source += "    ],\n";
    source += "    depreciableFixedAssetAccounts: [\n";
    for (const row of masterSet.catalog.depreciableFixedAssetAccounts) {
      source += `      { accountId: ${quoted(row.accountId)}, memorandumBookValue: ${row.memorandumBookValue} },\n`;
    }
    source += "    ],\n";
    source += "    straightLineDepreciationRates: [\n";
    for (const row of masterSet.catalog.straightLineDepreciationRates) {
      source += `      { usefulLife: ${row.usefulLife}, ratePerMille: ${row.ratePerMille} },\n`;
    }
    source += "    ],\n";
    source += `    accountsCarriedIntoCapital: [${masterSet.catalog.accountsCarriedIntoCapital.map(quoted).join(", ")}],\n`;
    source += "    accountsReversedAtOpening: [\n";
    for (const row of masterSet.catalog.accountsReversedAtOpening) {
      source += `      { accountId: ${quoted(row.accountId)}, accrual: ${row.accrual} },\n`;
    }
    source += "    ],\n";
    source += "  },\n";
  }
  source += "];\n\n";
  source +=
    "export const FIRST_MASTER_SET_ID = MASTER_SETS[0]!.id;\n\n" +
    "export const LATEST_MASTER_SET = MASTER_SETS[MASTER_SETS.length - 1]!;\n\n" +
    "export const DEFAULT_BOOK_ACCOUNTS: DefaultBookAccount[] =\n  LATEST_MASTER_SET.bookAccounts;\n\n" +
    "export const DEFAULT_TAX_CATEGORIES: DefaultTaxCategory[] =\n  LATEST_MASTER_SET.taxCategories;\n\n" +
    "export const DEFAULT_BUSINESS_CATEGORIES: DefaultBusinessCategory[] =\n  LATEST_MASTER_SET.businessCategories;\n";
  return source;
}

function formatBalanceSheetSlot(slot) {
  if (slot.kind !== "account") return `{ kind: ${quoted(slot.kind)} }`;
  return (
    `{ kind: "account", label: ${quoted(slot.label)}, ` +
    `accountIds: [${slot.accountIds.map(quoted).join(", ")}] }`
  );
}

function formatBookAccount(account) {
  return (
    "  {\n" +
    `    id: ${quoted(account.id)},\n` +
    `    name: ${quoted(account.name)},\n` +
    `    description: ${quoted(account.description)},\n` +
    `    kana: ${quoted(account.kana)},\n` +
    `    normalBalanceSide: ${quoted(account.normalBalanceSide)},\n` +
    `    accountType: ${quoted(account.accountType)},\n` +
    `    balanceSheetSection: ${quoted(account.balanceSheetSection)},\n` +
    `    sortOrder: ${account.sortOrder},\n` +
    "  },\n"
  );
}
