import { describe, expect, it } from "vitest";

import { readOnlyPeriodNotice } from "./read-only-period-notice.js";

describe("readOnlyPeriodNotice", () => {
  const editable = { locked: false, lockedNotice: "閲覧専用です" };
  const locked = { locked: true, lockedNotice: "閲覧専用です" };

  it("tells where to undo the pre-closing, and that a closed period stays as it is", () => {
    expect(readOnlyPeriodNotice("pre_closing", editable)).toBe(
      "仮締めしたので編集できません。手順 4 の「取り消す」で仮締めを取り消すと直せます。",
    );
    expect(readOnlyPeriodNotice("post_closing", editable)).toBe(
      "本締めした期間は編集できません。",
    );
    expect(readOnlyPeriodNotice("journalizing", editable)).toBeNull();
    expect(readOnlyPeriodNotice(null, editable)).toBeNull();
  });

  it("gives the reason of a locked product instead of the undo it cannot press", () => {
    expect(readOnlyPeriodNotice("pre_closing", locked)).toBe("閲覧専用です");
    expect(readOnlyPeriodNotice("post_closing", locked)).toBe("閲覧専用です");
    expect(readOnlyPeriodNotice("journalizing", locked)).toBe("閲覧専用です");
  });
});
