import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FiscalPeriodsEmptyState } from "./fiscal-periods-content.js";

function render(listState: "loading" | "failed" | "loaded"): string {
  return renderToStaticMarkup(
    <FiscalPeriodsEmptyState
      canImportFile={true}
      canAdd={true}
      listState={listState}
    />,
  );
}

describe("FiscalPeriodsEmptyState", () => {
  it("invites to make or open a period only when the list was read and is empty", () => {
    const html = render("loaded");

    expect(html).toContain("期間がありません");
    expect(html).toContain("バックアップのファイルを開けます");
  });

  it("says the list could not be read, without calling it empty, when reading it failed", () => {
    const html = render("failed");

    expect(html).toContain("期間を読み込めませんでした");
    expect(html).not.toContain("期間がありません");
    expect(html).not.toContain("バックアップのファイルを開けます");
  });
});
