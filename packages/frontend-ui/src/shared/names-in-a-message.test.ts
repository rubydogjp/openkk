import { describe, expect, it } from "vitest";

import { namesInAMessage } from "./names-in-a-message.js";

describe("namesInAMessage", () => {
  it("lists every name when they fit, and counts the rest after the ones shown", () => {
    expect(namesInAMessage(["A", "B"], 3)).toBe("A、B");
    expect(namesInAMessage(["A", "B", "C", "D", "E"], 3)).toBe(
      "A、B、C ほか 2 件",
    );
  });

  it("puts no space between a closing bracket and the count", () => {
    expect(namesInAMessage(["「2026年分」", "「2027年分」"], 1)).toBe(
      "「2026年分」ほか 1 件",
    );
  });
});
