import { describe, expect, it } from "vitest";

import { createNoticeBoard } from "../shared/notices/notice-board.js";

import { legacyNoticeKeyUntilSeen } from "./legacy-notice-until-seen.js";

const NAME = "legacy-unmoved-fiscal-periods";
const NOTICE = {
  tone: "warning" as const,
  message: "前の版から移せなかった会計期間が 2 件あります",
  action: null,
  closable: true,
  onClose: null,
};

describe("legacyNoticeKeyUntilSeen", () => {
  it("lets a notice come back in the same start once it was closed and what it tells grew", () => {
    const board = createNoticeBoard({ start: () => () => {} });
    const keyBeforeItWasClosed = legacyNoticeKeyUntilSeen(NAME, null);
    board.pin(keyBeforeItWasClosed, NOTICE);
    board.dismiss(keyBeforeItWasClosed);
    board.pin(keyBeforeItWasClosed, NOTICE);
    const shownAgainUnderTheSameKey = board.getState().length;

    board.pin(legacyNoticeKeyUntilSeen(NAME, '["fp-2024"]'), NOTICE);

    expect(shownAgainUnderTheSameKey).toBe(0);
    expect(board.getState().map(({ message }) => message)).toEqual([
      NOTICE.message,
    ]);
  });

  it("keeps the notices of different places apart", () => {
    expect(legacyNoticeKeyUntilSeen(NAME, null)).not.toBe(
      legacyNoticeKeyUntilSeen("legacy-merged-fiscal-periods", null),
    );
  });
});
