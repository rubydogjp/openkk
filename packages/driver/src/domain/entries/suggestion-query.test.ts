import { describe, expect, it } from "vitest";

import { suggestionMatchesQuery } from "./suggestion-query.js";

describe("suggestionMatchesQuery", () => {
  it("finds a suggestion typed with full-width digits and without its spaces, as the import reads names", () => {
    expect(suggestionMatchesQuery("課税 10%", "課税１０")).toBe(true);
    expect(suggestionMatchesQuery("課税 10%", "課税10")).toBe(true);
    expect(
      suggestionMatchesQuery("第5種（サービス業等）", "5種(サービス"),
    ).toBe(true);
  });

  it("matches every suggestion for an empty or blank query, and none for another name", () => {
    expect(suggestionMatchesQuery("課税 10%", " ")).toBe(true);
    expect(suggestionMatchesQuery("課税 10%", "軽減")).toBe(false);
  });
});
