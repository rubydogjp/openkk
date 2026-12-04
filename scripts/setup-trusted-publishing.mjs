#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import path from "node:path";

import { NPM_PACKAGE_NAME } from "./assemble-npm-package.mjs";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const WORKFLOW_FILE = "release.yml";
const ALREADY_SET = /\bE409\b/;

const rootPackage = JSON.parse(
  readFileSync(path.join(rootDirectory, "package.json"), "utf8"),
);
const repoMatch = /github\.com[/:]([^/]+\/[^/.]+)/.exec(
  rootPackage.repository?.url ?? "",
);
if (!repoMatch) {
  console.error(
    "package.json の repository.url から owner/repo を判定できません",
  );
  process.exit(1);
}
const repo = repoMatch[1];

console.log(`${NPM_PACKAGE_NAME} に ${repo} / ${WORKFLOW_FILE} を設定します`);
const result = spawnSync(
  "npm",
  [
    "trust",
    "github",
    NPM_PACKAGE_NAME,
    "--file",
    WORKFLOW_FILE,
    "--repo",
    repo,
    "--allow-publish",
    "--yes",
  ],
  {
    cwd: rootDirectory,
    stdio: ["inherit", "inherit", "pipe"],
    encoding: "utf8",
  },
);
process.stderr.write(result.stderr ?? "");
if (result.status === 0) {
  console.log(`完了。npm trust list ${NPM_PACKAGE_NAME} で確認できます。`);
} else if (ALREADY_SET.test(result.stderr ?? "")) {
  console.log("設定済みです。");
} else {
  process.exit(1);
}
