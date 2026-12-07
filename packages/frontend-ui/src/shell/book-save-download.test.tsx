import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FiscalPeriod } from "@rubydogjp/openkk-driver";

const shown: unknown[] = [];
vi.mock("../shared/notices/notices.js", () => ({
  useOpenkkNotices: () => ({ show: (notice: unknown) => shown.push(notice) }),
}));

import { OpenkkBookFilesProvider } from "../bindings/book-files/book-files-context.js";
import { useShellBookSave } from "./book-save-button.js";

const PERIOD = {
  id: "fp-1",
  name: "2026年分",
  createdAt: "2026-01-01T00:00:00.000Z",
  archiveStatus: "active",
} as FiscalPeriod;

async function pressBackup(result: "saved" | "downloaded"): Promise<void> {
  const state = {
    fileName: "2026年分.openkk",
    hasUnsavedChanges: true,
    lastSavedAt: null,
    lastSavedByDownload: false,
    reminderDue: false,
  };
  const bookFiles = {
    saveTracking: { subscribe: () => () => {}, getState: () => state },
    save: async () => result,
  } as unknown as Parameters<typeof OpenkkBookFilesProvider>[0]["bookFiles"];
  let backup: ReturnType<typeof useShellBookSave> = null;
  function Probe() {
    backup = useShellBookSave(PERIOD);
    return null;
  }
  renderToStaticMarkup(
    <OpenkkBookFilesProvider bookFiles={bookFiles}>
      <Probe />
    </OpenkkBookFilesProvider>,
  );
  backup!.save();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("the backup button of the side bar", () => {
  beforeEach(() => {
    shown.length = 0;
  });

  it("asks to check the file when the backup was only handed to a download, and stays quiet when it was saved", async () => {
    await pressBackup("downloaded");
    expect(shown).toEqual([
      {
        tone: "success",
        message:
          "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください",
      },
    ]);

    shown.length = 0;
    await pressBackup("saved");
    expect(shown).toEqual([]);
  });
});
