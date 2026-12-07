import { describe, expect, it } from "vitest";

import {
  OpenkkBookFileError,
  type OpenkkBookImportCase,
  type OpenkkBookImportItem,
} from "./book-files.js";
import { AppError } from "../../domain/index.js";
import { INVALID_REQUEST_ERROR_CODE } from "../../ports/index.js";

import {
  bookFileProblemMessage,
  reviewBookImport,
} from "./book-import-review.js";

function item(
  importCase: OpenkkBookImportCase,
  name: string,
  existing: { id: string; name: string } | null,
): OpenkkBookImportItem {
  return {
    fiscalPeriodId: `file-${name}`,
    fiscalPeriodName: name,
    case: importCase,
    existingFiscalPeriodId: existing?.id ?? null,
    existingFiscalPeriodName: existing?.name ?? null,
  };
}

const existing2026 = { id: "fp-2026", name: "2026年分" };

describe("reviewBookImport", () => {
  it("adds new periods without asking", () => {
    expect(reviewBookImport([item("new", "2027年分", null)])).toEqual({
      kind: "add",
    });
  });

  it("does nothing when every period is the same as the app holds", () => {
    expect(reviewBookImport([item("same", "2026年分", existing2026)])).toEqual({
      kind: "nothing_to_do",
      message: "今のデータと同じです",
    });
  });

  it.each([
    [
      "changed_outside",
      "ファイルを優先して、アプリの中の「2026年分」を上書きします。",
    ],
    [
      "replaces_app_changes",
      "アプリの中の「2026年分」に、バックアップしていない変更があります。ファイルを優先して上書きすると失われます。",
    ],
    [
      "file_is_older",
      "ファイルのほうが古いので、アプリの中の「2026年分」の新しい変更が失われます。",
    ],
    [
      "changed_both",
      "アプリの中の「2026年分」に、バックアップしていない変更があります。ファイルを優先して上書きすると失われます。",
    ],
    [
      "same_dates",
      "アプリの中の「2026年分」とは別に作られた帳簿です。ファイルを優先して上書きすると、今の帳簿は失われます。",
    ],
    [
      "replaces_unreadable_book",
      "アプリの中の「2026年分」は読めない帳簿です。ファイルを優先して上書きすると、その帳簿は戻せません (残すときは先に、期間の選択の行の「ファイルに保存」をしてください)。",
    ],
  ] as const)("asks before overwriting: %s", (importCase, message) => {
    expect(
      reviewBookImport([item(importCase, "2026年", existing2026)]),
    ).toEqual({ kind: "confirm", messages: [message] });
  });

  it("asks once for each period the file would overwrite", () => {
    expect(
      reviewBookImport([
        item("new", "2027年分", null),
        item("same", "2025年分", { id: "fp-2025", name: "2025年分" }),
        item("replaces_app_changes", "2026年分", existing2026),
        item("changed_outside", "2024年分", {
          id: "fp-2024",
          name: "2024年分",
        }),
      ]),
    ).toEqual({
      kind: "confirm",
      messages: [
        "アプリの中の「2026年分」に、バックアップしていない変更があります。ファイルを優先して上書きすると失われます。",
        "ファイルを優先して、アプリの中の「2024年分」を上書きします。",
      ],
    });
  });

  it("blocks the whole file when one period overlaps another book", () => {
    expect(
      reviewBookImport([
        item("new", "2028年分", null),
        item("overlapping", "2026年度", existing2026),
      ]),
    ).toEqual({
      kind: "blocked",
      message:
        "期間が重なる会計期間 (2026年分) があるため、「2026年度」を取り込めません",
    });
  });

  it("blocks the file when this device holds the period in a book a newer version of the app wrote, and asks to update the app", () => {
    expect(
      reviewBookImport([
        item("new", "2028年分", null),
        item("held_by_newer_version", "2026年分", existing2026),
      ]),
    ).toEqual({
      kind: "blocked",
      message: "互換がありません。アプリを更新してください。",
    });
  });

  it("leaves out the name of an overlapping period it does not know", () => {
    expect(reviewBookImport([item("overlapping", "2026年度", null)])).toEqual({
      kind: "blocked",
      message: "期間が重なる会計期間があるため、「2026年度」を取り込めません",
    });
  });
});

describe("bookFileProblemMessage", () => {
  it("explains each problem and leaves other errors alone", () => {
    expect(bookFileProblemMessage(new OpenkkBookFileError("not_a_book"))).toBe(
      "このファイルはオープン会計の帳簿ではありません。「バックアップ」でダウンロードした .openkk のファイルを選んでください。",
    );
    expect(
      bookFileProblemMessage(new OpenkkBookFileError("newer_version")),
    ).toContain("アプリを更新してから");
    expect(
      bookFileProblemMessage(new OpenkkBookFileError("no_fiscal_period")),
    ).toContain("取り込める会計期間がありません");
    expect(
      bookFileProblemMessage(new OpenkkBookFileError("another_user")),
    ).toContain("別の利用者");
    expect(
      bookFileProblemMessage(new OpenkkBookFileError("books_changed")),
    ).toContain("もう一度取り込んでください");
    expect(bookFileProblemMessage(new Error("other"))).toBeNull();
  });

  it("passes on the message the backend side wrote for the user", () => {
    expect(
      bookFileProblemMessage(
        new AppError({
          messageForDeveloper: "archive exceeds the size limit",
          messageForUser: "保存できる容量を超えています。",
          originalMessage: null,
          statusCode: 400,
          code: null,
        }),
      ),
    ).toBe("保存できる容量を超えています。");
  });

  it("does not pass on the message a refusal carries when the backend side wrote none of its own", () => {
    expect(
      bookFileProblemMessage({
        messageForDeveloper: "Archive entry localId uses a reserved prefix",
        messageForUser: "入力内容を確認してください",
        originalMessage: null,
        statusCode: 400,
        code: INVALID_REQUEST_ERROR_CODE,
      }),
    ).toBeNull();
  });

  it("passes on the message of an error the backend port answered with", () => {
    expect(
      bookFileProblemMessage({
        messageForDeveloper: "archive exceeds the size limit",
        messageForUser: "保存できる容量を超えています。",
        originalMessage: null,
        statusCode: 400,
        code: null,
      }),
    ).toBe("保存できる容量を超えています。");
  });
});
