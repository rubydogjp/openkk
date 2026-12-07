import { describe, expect, it } from "vitest";

import { backupResultMessage } from "./backup-notices.js";

describe("backupResultMessage", () => {
  it("says a backup handed to a download is downloaded and asks to check the file, as the app cannot know that it was saved", () => {
    expect(backupResultMessage("saved")).toBe("バックアップしました");
    expect(backupResultMessage("downloaded")).toBe(
      "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください",
    );
    expect(backupResultMessage("cancelled")).toBeNull();
  });
});
