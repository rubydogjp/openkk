import { describe, expect, it } from "vitest";

import {
  legacySetAsideEntriesOf,
  legacySetAsideMessage,
  legacySetAsideSavedMessage,
  legacySetAsideWithOpenNotice,
} from "./legacy-set-aside-entries.js";

const entry = {
  date: "2026-04-01",
  description: "",
  localId: null,
  businessRate: 1,
  lines: [],
};

describe("legacySetAsideMessage", () => {
  it("names the period and counts the entries and the fixed assets it could not move", () => {
    expect(
      legacySetAsideMessage({
        name: "2026年分",
        entries: [entry],
        fixedAssetCount: 0,
      }),
    ).toBe("2026年分の仕訳 1 件を前の版から移せませんでした");
    expect(
      legacySetAsideMessage({
        name: "2026年分",
        entries: [entry, entry],
        fixedAssetCount: 1,
      }),
    ).toBe("2026年分の仕訳 2 件と固定資産 1 件を前の版から移せませんでした");
    expect(
      legacySetAsideMessage({
        name: "2026年分",
        entries: [],
        fixedAssetCount: 2,
      }),
    ).toBe("2026年分の固定資産 2 件を前の版から移せませんでした");
  });
});

describe("legacySetAsideSavedMessage", () => {
  it("tells that the file was saved, and how many entries had their line values combined when there were any", () => {
    expect(
      legacySetAsideSavedMessage({
        fileName: "2026年分_仕訳.csv",
        entriesWithLineValuesCombined: 0,
      }),
    ).toBe("2026年分_仕訳.csv をダウンロードしました");
    expect(
      legacySetAsideSavedMessage({
        fileName: "2026年分_仕訳.csv",
        entriesWithLineValuesCombined: 2,
      }),
    ).toBe(
      "2026年分_仕訳.csv をダウンロードしました。取引先や区分が行ごとに違った仕訳 2 件は、1 つにそろえて書いています",
    );
  });
});

describe("the entries set aside that are still kept", () => {
  const setAside = (
    fiscalPeriodId: string,
    entries: (typeof entry)[],
    noticeClosed: boolean,
  ) => ({
    fiscalPeriodId,
    name: "2026年分",
    entries,
    fixedAssetCount: 1,
    noticeClosed,
  });
  const closed = setAside("fp-closed", [entry], true);
  const open = setAside("fp-open", [entry], false);
  const assetsOnly = setAside("fp-assets", [], true);

  it("tells about the first period whose notice was not closed", () => {
    expect(legacySetAsideWithOpenNotice([closed, open])).toBe(open);
    expect(legacySetAsideWithOpenNotice([closed, assetsOnly])).toBeNull();
  });

  it("still gives the entries of a period to save after its notice was closed, and nothing where there is no entry", () => {
    const all = [closed, open, assetsOnly];

    expect(legacySetAsideEntriesOf(all, "fp-closed")).toBe(closed);
    expect(legacySetAsideEntriesOf(all, "fp-assets")).toBeNull();
    expect(legacySetAsideEntriesOf(all, "fp-other")).toBeNull();
  });
});
