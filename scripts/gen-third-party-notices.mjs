#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const BUNDLES = ["original", "sim", "demo"];
const NOTICES_FILE = "THIRD_PARTY_NOTICES.md";
const SERVED_NOTICES_FILE = "THIRD_PARTY_NOTICES.txt";

const rootDirectory = fileURLToPath(new URL("../", import.meta.url));
const options = process.argv.slice(2);
for (const option of options) {
  if (option !== "--check") throw new Error(`Unknown option: ${option}`);
}
const checkOnly = options.includes("--check");
const notices = readFileSync(path.join(rootDirectory, NOTICES_FILE), "utf8");

const staleFiles = [];
for (const bundle of BUNDLES) {
  const outputPath = path.join(
    rootDirectory,
    "packages",
    `bundle-${bundle}`,
    "public",
    SERVED_NOTICES_FILE,
  );
  if (!checkOnly) {
    writeFileSync(outputPath, notices);
  } else if (
    !existsSync(outputPath) ||
    readFileSync(outputPath, "utf8") !== notices
  ) {
    staleFiles.push(path.relative(rootDirectory, outputPath));
  }
}

if (staleFiles.length > 0) {
  throw new Error(
    `Third-party notices served by the web versions are stale: ${staleFiles.join(", ")}. Run npm run gen-third-party-notices`,
  );
}
