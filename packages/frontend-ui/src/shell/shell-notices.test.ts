import { describe, expect, it } from "vitest";

import { storageFailedMessage } from "./shell-notices.js";

describe("storageFailedMessage", () => {
  it("names the period whose book could not be stored, and the count of the others", () => {
    expect(storageFailedMessage(["2026年分"])).toBe(
      "「2026年分」をブラウザに保存できませんでした。閉じる前にバックアップしてください。",
    );
    expect(storageFailedMessage(["2026年分", "2027年分", "2028年分"])).toBe(
      "「2026年分」ほか 2 件をブラウザに保存できませんでした。閉じる前にバックアップしてください。",
    );
  });

  it("still tells of the failure when no period name is known", () => {
    expect(storageFailedMessage([])).toBe(
      "ブラウザに保存できませんでした。閉じる前にバックアップしてください。",
    );
  });
});
