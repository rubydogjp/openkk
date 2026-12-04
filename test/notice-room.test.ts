import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  MAX_VISIBLE_NOTICES,
  NOTICE_GAP_PX,
  NOTICE_LAYER_BOTTOM_PX,
  NOTICE_MIN_HEIGHT_PX,
  sizes,
} from "../packages/frontend-ui/src/shared/design-tokens.js";

const STYLES = path.resolve(
  import.meta.dirname,
  "../packages/frontend-ui/src/styles.css",
);
const NOTICE_LAYER_RULE = /\n\.bk-notice-layer \{([^}]*)\}/;

function pixelsOf(rule: string, property: string): number | null {
  const value = new RegExp(`\\b${property}: (\\d+)px;`).exec(rule)?.[1];
  return value == null ? null : Number(value);
}

describe("the room under a list for the notices", () => {
  it("places the notice layer where the design tokens say, so the room under a list counts it right", () => {
    const rule =
      NOTICE_LAYER_RULE.exec(fs.readFileSync(STYLES, "utf8"))?.[1] ?? "";

    expect(pixelsOf(rule, "bottom")).toBe(NOTICE_LAYER_BOTTOM_PX);
    expect(pixelsOf(rule, "gap")).toBe(NOTICE_GAP_PX);
  });

  it("leaves 184px under a list: the layer's 24px from the bottom, three notices of 48px and two gaps of 8px", () => {
    expect([
      NOTICE_LAYER_BOTTOM_PX,
      MAX_VISIBLE_NOTICES,
      NOTICE_MIN_HEIGHT_PX,
      NOTICE_GAP_PX,
    ]).toEqual([24, 3, 48, 8]);
    expect(sizes.content.listEndRoom).toBe(
      "var(--openkk-size-content-list-end-room, 184px)",
    );
  });
});
