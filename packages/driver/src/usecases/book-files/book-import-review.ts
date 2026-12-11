import { AppError, MAX_BOOK_FILE_BYTES } from "../../domain/index.js";
import {
  INVALID_REQUEST_ERROR_CODE,
  isOpenkkApiErrorResponse,
} from "../../ports/index.js";
import {
  OpenkkBookFileError,
  type OpenkkBookFileProblem,
  type OpenkkBookImportCase,
  type OpenkkBookImportItem,
  OpenkkBookImportStoppedError,
} from "./book-files.js";

export type BookImportReview =
  | { kind: "nothing_to_do"; message: string }
  | { kind: "blocked"; message: string }
  | { kind: "add" }
  | { kind: "confirm"; messages: string[] };

type ReplacingCase = Exclude<
  OpenkkBookImportCase,
  "new" | "same" | "overlapping" | "held_by_newer_version"
>;

const BYTES_IN_A_MEGABYTE = 1024 * 1024;
export const BACKUP_LARGER_THAN_A_BOOK_MESSAGE = `この期間の帳簿は ${MAX_BOOK_FILE_BYTES / BYTES_IN_A_MEGABYTE} MB を超えて取り込めない大きさなので、バックアップを保存しませんでした。仕訳は「エクスポート」で CSV に残せます`;
const SAME_MESSAGE = "今のデータと同じです";
const HELD_BY_NEWER_VERSION_MESSAGE =
  "互換がありません。アプリを更新してください。";

const PROBLEM_MESSAGES: Record<OpenkkBookFileProblem, string> = {
  not_a_book:
    "このファイルはオープン会計の帳簿ではありません。「バックアップ」でダウンロードした .openkk のファイルを選んでください。",
  newer_version:
    "このファイルは新しい版のオープン会計で作られています。アプリを更新してから取り込んでください。",
  no_fiscal_period: "このファイルには取り込める会計期間がありません",
  another_user:
    "このファイルは、別の利用者 (コマンドの --user) で作られた会計期間しか持っていないので、取り込めません",
  books_changed:
    "確かめている間に帳簿が変わりました。もう一度取り込んでください。",
  too_large_to_back_up: BACKUP_LARGER_THAN_A_BOOK_MESSAGE,
};

function replacingMessage(
  replacingCase: ReplacingCase,
  item: OpenkkBookImportItem,
): string {
  const kept = `アプリの中の「${item.existingFiscalPeriodName ?? item.fiscalPeriodName}」`;
  switch (replacingCase) {
    case "changed_outside":
      return `ファイルを優先して、${kept}を上書きします。`;
    case "replaces_unreadable_book":
      return `${kept}は読めない帳簿です。ファイルを優先して上書きすると、その帳簿は戻せません (残すときは先に、期間の選択の行の「ファイルに保存」をしてください)。`;
    case "replaces_app_changes":
    case "changed_both":
      return `${kept}に、バックアップしていない変更があります。ファイルを優先して上書きすると失われます。`;
    case "file_is_older":
      return `ファイルのほうが古いので、${kept}の新しい変更が失われます。`;
    case "same_dates":
      return `${kept}とは別に作られた帳簿です。ファイルを優先して上書きすると、今の帳簿は失われます。`;
  }
}

function isReplacing(
  item: OpenkkBookImportItem,
): item is OpenkkBookImportItem & {
  case: ReplacingCase;
} {
  return (
    item.case !== "new" &&
    item.case !== "same" &&
    item.case !== "overlapping" &&
    item.case !== "held_by_newer_version"
  );
}

export function reviewBookImport(
  items: readonly OpenkkBookImportItem[],
): BookImportReview {
  const overlapping = items.find((item) => item.case === "overlapping");
  if (overlapping != null) {
    return {
      kind: "blocked",
      message: `期間が重なる会計期間${overlapping.existingFiscalPeriodName == null ? "" : ` (${overlapping.existingFiscalPeriodName}) `}があるため、「${overlapping.fiscalPeriodName}」を取り込めません`,
    };
  }
  if (items.some((item) => item.case === "held_by_newer_version")) {
    return { kind: "blocked", message: HELD_BY_NEWER_VERSION_MESSAGE };
  }
  if (items.every((item) => item.case === "same")) {
    return { kind: "nothing_to_do", message: SAME_MESSAGE };
  }
  const replacing = items.filter(isReplacing);
  if (replacing.length === 0) return { kind: "add" };
  return {
    kind: "confirm",
    messages: replacing.map((item) => replacingMessage(item.case, item)),
  };
}

export function bookFileProblemMessage(error: unknown): string | null {
  if (error instanceof OpenkkBookImportStoppedError) {
    const reason = bookFileProblemMessage(error.reason);
    return `${error.totalCount} 件のうち ${error.importedCount} 件を取り込みました。「${error.stoppedFiscalPeriodName}」は取り込めませんでした${reason == null ? "" : ` (${reason.replace(/。$/, "")})`}。`;
  }
  if (error instanceof OpenkkBookFileError) {
    return PROBLEM_MESSAGES[error.problem];
  }
  if (!(error instanceof AppError) && !isOpenkkApiErrorResponse(error))
    return null;
  return error.code === INVALID_REQUEST_ERROR_CODE
    ? null
    : error.messageForUser;
}
