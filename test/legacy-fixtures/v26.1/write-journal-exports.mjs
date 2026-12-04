import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { writeFirstVersionJournalExports } from "../journal-exports.mjs";

const RELEASE_DIR = process.argv[2];
const OUTPUT_DIR = resolve(import.meta.dirname, "../v26.1.12");

if (RELEASE_DIR == null) {
  throw new Error("usage: node write-journal-exports.mjs <v26.1.12 folder>");
}

const clientDomain = await import(
  pathToFileURL(resolve(RELEASE_DIR, "packages/client-domain/dist/index.js"))
    .href
);
writeFirstVersionJournalExports(clientDomain, OUTPUT_DIR);
