import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE_DIR = path.resolve(
  import.meta.dirname,
  "../packages/frontend-ui/src",
);
const SVG_OPENING_TAG = /<svg\b[^>]*>/g;
const READ_AS_AN_IMAGE =
  /role="img"[^>]*aria-label=|aria-label=[^>]*role="img"/;

function screenSources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return screenSources(full);
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")
      ? [full]
      : [];
  });
}

describe("icons in the screens", () => {
  it("hides every drawn icon from screen readers, unless it is a picture read with its own label", () => {
    const unmarked = screenSources(SOURCE_DIR).flatMap((file) =>
      [...fs.readFileSync(file, "utf8").matchAll(SVG_OPENING_TAG)]
        .map((match) => match[0])
        .filter(
          (tag) =>
            !tag.includes('aria-hidden="true"') && !READ_AS_AN_IMAGE.test(tag),
        )
        .map((tag) => `${path.relative(SOURCE_DIR, file)}: ${tag}`),
    );

    expect(unmarked).toEqual([]);
  });
});
