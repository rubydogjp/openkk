import { describe, expect, it } from "vitest";

import { ignoringRepeatedClicks } from "./repeated-clicks.js";

describe("ignoringRepeatedClicks", () => {
  it("runs on a single click or a key press, and not on the second click of a double click", () => {
    let runs = 0;
    const click = ignoringRepeatedClicks(() => {
      runs += 1;
    });

    click({ detail: 0 });
    click({ detail: 1 });
    click({ detail: 2 });
    click({ detail: 3 });

    expect(runs).toBe(2);
  });
});
