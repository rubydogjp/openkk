import { CARRY_ITEM_BALANCES } from "./commands/opening.js";

const COMMAND_WORDING_OF_SCREEN_MESSAGES: ReadonlyArray<[string, string]> = [
  [
    "会計期間の状態が変わったため、この操作はできません。画面を読み込み直してください",
    "この会計期間の今の段階では、この操作はできません。periods show で段階を確かめてください",
  ],
  [
    "対象のデータが見つかりませんでした。画面を読み込み直してください",
    "対象のデータが見つかりませんでした。ID を確かめてください",
  ],
  ["画面を再読み込みしてから再実行してください", "もう一度実行してください"],
  [
    "固定資産データを引き継ぐ項目から外してください",
    `--items ${CARRY_ITEM_BALANCES} で期首のBSだけを引き継いでください`,
  ],
];

export function inCommandWording(message: string): string {
  return COMMAND_WORDING_OF_SCREEN_MESSAGES.reduce(
    (text, [screen, command]) => text.replace(screen, command),
    message,
  );
}
