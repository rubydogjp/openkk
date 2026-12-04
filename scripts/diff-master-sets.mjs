#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ACCOUNT_FIELDS = [
  ["name", "名前"],
  ["accountType", "種類"],
  ["description", "説明"],
  ["kana", "読み"],
  ["normalBalanceSide", "借貸"],
  ["balanceSheetSection", "貸借対照表の区分"],
  ["sortOrder", "並び"],
];
const TAX_CATEGORY_FIELDS = [
  ["name", "名前"],
  ["rate", "率"],
];
const BUSINESS_CATEGORY_FIELDS = [["name", "名前"]];
const BALANCE_SHEET_SIDES = [
  ["asset", "資産"],
  ["liability", "負債・資本"],
];

function byId(records) {
  return new Map(records.map((record) => [record.id, record]));
}

function changedFields(older, newer, fields) {
  return fields
    .filter(([key]) => older[key] !== newer[key])
    .map(([key, label]) => `${label} ${older[key]} → ${newer[key]}`);
}

function diffRecords(kind, older, newer, fields) {
  const olderById = byId(older);
  const newerById = byId(newer);
  const lines = [];
  for (const record of newer) {
    const before = olderById.get(record.id);
    if (before == null) {
      lines.push(`${kind}を足した: ${record.id} ${record.name}`);
      continue;
    }
    const changes = changedFields(before, record, fields);
    if (changes.length > 0) {
      lines.push(
        `${kind}を変えた: ${record.id} ${before.name} (${changes.join("、")})`,
      );
    }
  }
  for (const record of older) {
    if (!newerById.has(record.id)) {
      lines.push(`${kind}を消した: ${record.id} ${record.name}`);
    }
  }
  return lines;
}

function slotText(slot) {
  if (slot == null) return "なし";
  if (slot.kind === "blank") return "空欄";
  if (slot.kind === "profit") return "所得";
  return `「${slot.label}」 ${slot.accountIds.join(", ")}`;
}

function diffBalanceSheetRows(older, newer) {
  const lines = [];
  for (
    let index = 0;
    index < Math.max(older.length, newer.length);
    index += 1
  ) {
    for (const [side, label] of BALANCE_SHEET_SIDES) {
      const before = slotText(older[index]?.[side]);
      const after = slotText(newer[index]?.[side]);
      if (before !== after) {
        lines.push(
          `貸借対照表の ${index + 1} 行目の${label}を変えた: ${before} → ${after}`,
        );
      }
    }
  }
  return lines;
}

function diffProfitAndLossRows(older, newer) {
  const accountsOf = (rows, row) =>
    rows.find((candidate) => candidate.row === row)?.accountIds.join(", ") ??
    "なし";
  const rowNumbers = [
    ...new Set([...older, ...newer].map(({ row }) => row)),
  ].sort((left, right) => left - right);
  return rowNumbers.flatMap((row) => {
    const before = accountsOf(older, row);
    const after = accountsOf(newer, row);
    return before === after
      ? []
      : [`損益計算書の ${row} 行を変えた: ${before} → ${after}`];
  });
}

function diffDepreciationRates(older, newer) {
  const rateOf = (rates, usefulLife) =>
    rates.find((rate) => rate.usefulLife === usefulLife)?.ratePerMille ??
    "なし";
  const usefulLives = [
    ...new Set([...older, ...newer].map(({ usefulLife }) => usefulLife)),
  ].sort((left, right) => left - right);
  return usefulLives.flatMap((usefulLife) => {
    const before = rateOf(older, usefulLife);
    const after = rateOf(newer, usefulLife);
    return before === after
      ? []
      : [
          `定額法の償却率を変えた: 耐用年数 ${usefulLife} 年 ${before} → ${after} (1,000 分の 1)`,
        ];
  });
}

function diffDepreciableFixedAssetAccounts(older, newer) {
  const valueOf = (accounts, accountId) =>
    accounts.find((account) => account.accountId === accountId)
      ?.memorandumBookValue ?? null;
  const accountIds = [
    ...new Set([...older, ...newer].map(({ accountId }) => accountId)),
  ];
  return accountIds.flatMap((accountId) => {
    const before = valueOf(older, accountId);
    const after = valueOf(newer, accountId);
    if (before === after) return [];
    if (before == null) {
      return [`減価償却する科目を足した: ${accountId} (備忘価額 ${after} 円)`];
    }
    if (after == null) {
      return [`減価償却する科目から外した: ${accountId}`];
    }
    return [
      `減価償却する科目の備忘価額を変えた: ${accountId} ${before} 円 → ${after} 円`,
    ];
  });
}

function carryoverOf(masterSet, accountId) {
  if (masterSet.accountsCarriedIntoCapital.includes(accountId)) {
    return "元入金にまとめる";
  }
  const reversed = masterSet.accountsReversedAtOpening.find(
    (row) => row.accountId === accountId,
  );
  if (reversed == null) return "行に集める";
  return reversed.accrual ? "期首に再振替する (経過勘定)" : "期首に再振替する";
}

function diffCarryover(older, newer) {
  const accountIds = [
    ...new Set(
      [older, newer].flatMap((masterSet) => [
        ...masterSet.accountsCarriedIntoCapital,
        ...masterSet.accountsReversedAtOpening.map((row) => row.accountId),
      ]),
    ),
  ];
  return accountIds.flatMap((accountId) => {
    const before = carryoverOf(older, accountId);
    const after = carryoverOf(newer, accountId);
    return before === after
      ? []
      : [`引き継ぎの扱いを変えた: ${accountId} ${before} → ${after}`];
  });
}

export function diffMasterSets(older, newer) {
  return [
    ...diffRecords(
      "科目",
      older.bookAccounts,
      newer.bookAccounts,
      ACCOUNT_FIELDS,
    ),
    ...diffRecords(
      "税区分",
      older.taxCategories,
      newer.taxCategories,
      TAX_CATEGORY_FIELDS,
    ),
    ...diffRecords(
      "事業区分",
      older.businessCategories,
      newer.businessCategories,
      BUSINESS_CATEGORY_FIELDS,
    ),
    ...diffBalanceSheetRows(older.balanceSheetRows, newer.balanceSheetRows),
    ...diffProfitAndLossRows(older.profitAndLossRows, newer.profitAndLossRows),
    ...diffDepreciableFixedAssetAccounts(
      older.depreciableFixedAssetAccounts,
      newer.depreciableFixedAssetAccounts,
    ),
    ...diffDepreciationRates(
      older.straightLineDepreciationRates,
      newer.straightLineDepreciationRates,
    ),
    ...diffCarryover(older, newer),
  ];
}

function readMasterSet(directory, index, id) {
  const entry = index.find((candidate) => candidate.id === id);
  if (entry == null) {
    throw new Error(
      `${id} という版はありません (${index.map((set) => set.id).join("・")})`,
    );
  }
  return JSON.parse(readFileSync(join(directory, entry.file), "utf8"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "resources",
    "gen",
    "master-sets",
  );
  const index = JSON.parse(readFileSync(join(directory, "index.json"), "utf8"));
  const named = process.argv.slice(2);
  if (named.length !== 0 && named.length !== 2) {
    throw new Error(
      "比べる版を 2 つ挙げるか (前の版、新しい版の順)、何も挙げずに最後の 2 つの版を比べてください",
    );
  }
  const [olderId, newerId] =
    named.length === 2 ? named : index.slice(-2).map((set) => set.id);
  if (olderId == null || newerId == null) {
    console.log(
      `版が 1 つしかないので、比べる前の版がありません (${index[0].id})`,
    );
  } else {
    const lines = diffMasterSets(
      readMasterSet(directory, index, olderId),
      readMasterSet(directory, index, newerId),
    );
    console.log(`${olderId} → ${newerId}: 違いは ${lines.length} 件`);
    for (const line of lines) console.log(`- ${line}`);
  }
}
