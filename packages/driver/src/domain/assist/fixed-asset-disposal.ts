import {
  fixedAssetStatusRequiresDisposal,
  type FixedAsset,
  type FixedAssetDisposalProceedsTo,
  type FixedAssetDraft,
  type FixedAssetStatus,
} from "./fixed-asset-data.js";
import {
  fixedAssetDraftDepreciationTerms,
  fixedAssetToDraft,
  validateFixedAssetDraft,
} from "./fixed-asset-draft.js";
import { buildFixedAssetEntriesUntilDisposal } from "../entries/virtual-entries.js";
import type { EntryRecord } from "../entries/entry-record.js";
import { parseAmount } from "../shared/parse-utils.js";
import {
  computeFixedAssetPeriodDepreciation,
  isDepreciatedByTheLedger,
} from "./fixed-asset-depreciation.js";

type RecordedDisposal = {
  name: string;
  acquisitionDate: string;
  bookAccountId: string | null;
  status: FixedAssetStatus;
};

const DISPOSAL_WORDS: Readonly<Record<"sold" | "disposed", string>> = {
  sold: "売却",
  disposed: "廃棄",
};

export function disposalsOutsideTheLedger<Asset extends RecordedDisposal>(
  assets: ReadonlyArray<Asset>,
): Asset[] {
  return assets.filter(
    (asset) =>
      fixedAssetStatusRequiresDisposal(asset.status) &&
      !isDepreciatedByTheLedger(asset),
  );
}

export function disposalsOutsideTheLedgerMessage(
  assets: ReadonlyArray<Pick<RecordedDisposal, "name" | "status">>,
): string | null {
  if (assets.length === 0) return null;
  const names = assets.map((asset) => `「${asset.name}」`).join("");
  const words = [
    ...new Set(
      assets.flatMap((asset) =>
        asset.status === "sold" || asset.status === "disposed"
          ? [DISPOSAL_WORDS[asset.status]]
          : [],
      ),
    ),
  ];
  return `${names}の${words.join("・")}は本締めで仕訳になりません。仕訳で入れてから資産を消してください。`;
}

export type FixedAssetDisposalKind = "sold" | "disposed";

export type FixedAssetDisposalStep = "kind" | "when" | "where" | "confirm";

export type FixedAssetDisposalAnswers = {
  kind: FixedAssetDisposalKind | null;
  disposalDate: string;
  disposalPrice: string;
  disposalProceedsTo: FixedAssetDisposalProceedsTo | null;
};

export const EMPTY_FIXED_ASSET_DISPOSAL_ANSWERS: FixedAssetDisposalAnswers = {
  kind: null,
  disposalDate: "",
  disposalPrice: "",
  disposalProceedsTo: null,
};

export function fixedAssetDisposalSteps(
  answers: Pick<FixedAssetDisposalAnswers, "kind" | "disposalPrice">,
): FixedAssetDisposalStep[] {
  return answers.kind === "disposed" || soldForNothing(answers)
    ? ["kind", "when", "confirm"]
    : ["kind", "when", "where", "confirm"];
}

function soldForNothing(
  answers: Pick<FixedAssetDisposalAnswers, "kind" | "disposalPrice">,
): boolean {
  return (
    answers.kind === "sold" &&
    answers.disposalPrice.trim() !== "" &&
    parseAmount(answers.disposalPrice) === 0
  );
}

export function fixedAssetDisposalStepTitle(
  step: FixedAssetDisposalStep,
  kind: FixedAssetDisposalKind | null,
): string {
  switch (step) {
    case "kind":
      return "どうしましたか？";
    case "when":
      return kind === "disposed"
        ? "いつ捨てましたか？"
        : "いつ・いくらで売りましたか？";
    case "where":
      return "代金はどこに入りましたか？";
    case "confirm":
      return "本締めで入る仕訳";
  }
}

export function fixedAssetDisposalDraft(
  asset: FixedAsset,
  answers: FixedAssetDisposalAnswers,
): FixedAssetDraft {
  const sold = answers.kind === "sold";
  return {
    ...fixedAssetToDraft(asset),
    status: answers.kind ?? "sold",
    disposalDate: answers.disposalDate,
    disposalPrice: sold ? answers.disposalPrice : null,
    disposalProceedsTo:
      sold && !soldForNothing(answers) ? answers.disposalProceedsTo : null,
  };
}

export function validateFixedAssetDisposalWhen(input: {
  asset: FixedAsset;
  answers: FixedAssetDisposalAnswers;
  periodStartDate: string;
  periodEndDate: string;
}): string | null {
  if (input.answers.kind == null) return null;
  return validateFixedAssetDraft({
    draft: fixedAssetDisposalDraft(input.asset, input.answers),
    periodStartDate: input.periodStartDate,
    periodEndDate: input.periodEndDate,
    currentBookValue: 0,
    storedUsefulLife: input.asset.usefulLife,
  });
}

export function fixedAssetDisposalPreviewEntries(input: {
  asset: FixedAsset;
  answers: FixedAssetDisposalAnswers;
  periodStartDate: string;
  masterSetId: string;
}): EntryRecord[] {
  const { answers } = input;
  if (answers.kind == null) return [];
  const sold = answers.kind === "sold";
  return buildFixedAssetEntriesUntilDisposal({
    asset: {
      ...input.asset,
      status: answers.kind,
      disposalDate: answers.disposalDate,
      disposalPrice: sold ? parseAmount(answers.disposalPrice) : null,
      disposalProceedsTo: sold ? answers.disposalProceedsTo : null,
    },
    periodStartDate: input.periodStartDate,
    masterSetId: input.masterSetId,
  });
}

export function revertFixedAssetDisposalDraft(
  draft: FixedAssetDraft,
  fiscalPeriod: { startDate: string; endDate: string },
): FixedAssetDraft {
  const terms = fixedAssetDraftDepreciationTerms(draft, fiscalPeriod.startDate);
  const fullyDepreciated =
    computeFixedAssetPeriodDepreciation(
      terms,
      fiscalPeriod.startDate,
      fiscalPeriod.endDate,
    ).bookValue <= terms.memorandumBookValue;
  return {
    ...draft,
    status: fullyDepreciated ? "retired" : "active",
    disposalDate: null,
    disposalPrice: null,
    disposalProceedsTo: null,
  };
}
