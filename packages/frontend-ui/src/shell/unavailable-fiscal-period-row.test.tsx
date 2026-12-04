import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { UnavailableFiscalPeriodRow } from "./unavailable-fiscal-period-row.js";

describe("UnavailableFiscalPeriodRow", () => {
  it("shows the name, the dates and the reason as a row that cannot be pressed", () => {
    const html = renderToStaticMarkup(
      <UnavailableFiscalPeriodRow
        period={{
          name: "2025年分",
          startDate: "2025-01-01",
          endDate: "2025-12-31",
        }}
        reason="破損"
        menuItems={[]}
        showDivider={false}
      />,
    );

    expect(html).toContain("2025年分");
    expect(html).toContain("2025-01-01 〜 2025-12-31");
    expect(html).toContain("破損");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("aria-disabled");
  });

  it("says so when even the name could not be read", () => {
    const html = renderToStaticMarkup(
      <UnavailableFiscalPeriodRow
        period={{ name: null, startDate: null, endDate: null }}
        reason="破損"
        menuItems={[]}
        showDivider
      />,
    );

    expect(html).toContain("名前の分からない期間");
    expect(html).toContain("破損");
    expect(html).not.toContain("〜");
  });

  it("offers its operations behind one menu button, and then is not announced as disabled", () => {
    const html = renderToStaticMarkup(
      <UnavailableFiscalPeriodRow
        period={{ name: "2030年分", startDate: null, endDate: null }}
        reason="非互換"
        menuItems={[
          { label: "ファイルに保存", tone: "normal", run: () => {} },
          { label: "リストから削除", tone: "danger", run: () => {} },
        ]}
        showDivider={false}
      />,
    );

    expect(html).toContain('aria-label="その他の操作"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).not.toContain("リストから削除");
    expect(html).toContain("非互換");
    expect(html).not.toContain("aria-disabled");
  });
});
