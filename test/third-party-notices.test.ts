import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const notices = fs.readFileSync(
  path.join(ROOT_DIR, "THIRD_PARTY_NOTICES.md"),
  "utf8",
);

const PHRASE_OF_FULL_TEXT: Record<string, string> = {
  "Apache License 2.0":
    "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION",
  "SIL Open Font License 1.1":
    "SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007",
  "MIT License": "Permission is hereby granted, free of charge",
};

function fullTextSection(license: string): string | null {
  const heading = `\n### ${license}\n`;
  const start = notices.indexOf(heading);
  if (start < 0) return null;
  const next = notices.indexOf("\n### ", start + heading.length);
  return next < 0 ? notices.slice(start) : notices.slice(start, next);
}

describe("THIRD_PARTY_NOTICES", () => {
  it("carries the full text of every license a work is listed under", () => {
    const licenses = new Set(
      [...notices.matchAll(/^- ライセンス: (.+?) \(<https?:\/\//gm)].map(
        (match) => match[1]!,
      ),
    );

    expect([...licenses].sort()).toEqual(
      ["Apache License 2.0", "SIL Open Font License 1.1", "MIT License"].sort(),
    );
    for (const license of licenses) {
      const phrase = PHRASE_OF_FULL_TEXT[license] ?? null;
      expect([
        license,
        phrase != null && (fullTextSection(license)?.includes(phrase) ?? false),
      ]).toEqual([license, true]);
    }
  });
});
