#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");

const tag = process.argv[2] ?? process.env.RELEASE_TAG ?? "";
const expected = tag.replace(/^v/, "");
const githubRepository = process.env.GITHUB_REPOSITORY ?? "";

const rootPackage = JSON.parse(
  readFileSync(path.join(rootDirectory, "package.json"), "utf8"),
);
const repoUrl = (rootPackage.repository?.url ?? "")
  .replace(/^git\+/, "")
  .replace(/\.git$/, "");

const COPIED_INTO_NPM_PACKAGE = [
  "license",
  "author",
  "homepage",
  "bugs",
  "repository",
  "engines",
];

const problems = [];

for (const workspace of rootPackage.workspaces) {
  const workspacePackage = JSON.parse(
    readFileSync(path.join(rootDirectory, workspace, "package.json"), "utf8"),
  );
  if (expected !== "" && workspacePackage.version !== expected) {
    problems.push(
      `${workspacePackage.name}: version ${workspacePackage.version} が tag ${tag} と一致しません`,
    );
  }
}

for (const field of COPIED_INTO_NPM_PACKAGE) {
  if (!rootPackage[field]) problems.push(`package.json: ${field} がありません`);
}
if (!existsSync(path.join(rootDirectory, "LICENSE"))) {
  problems.push("LICENSE がありません");
}
if (
  githubRepository !== "" &&
  repoUrl !== `https://github.com/${githubRepository}`
) {
  problems.push(
    `package.json: repository.url が https://github.com/${githubRepository} と一致しません (${repoUrl})`,
  );
}

if (problems.length > 0) {
  console.error("publish 前の検証に失敗しました:");
  for (const line of problems) console.error(`  ${line}`);
  process.exit(1);
}

console.log(
  expected === ""
    ? "npm パッケージに写す root の項目は揃っています。"
    : `tag ${tag} と全 workspace の version ${expected} が一致し、npm パッケージに写す root の項目も揃っています。`,
);
