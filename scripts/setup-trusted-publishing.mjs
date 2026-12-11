#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as sleep } from "node:timers/promises";

import { NPM_PACKAGE_NAME } from "./assemble-npm-package.mjs";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const WORKFLOW_FILE = "release.yml";
const ALREADY_SET = /\bE409\b/;
const RECREATE_OPTION = "--recreate";
const PAUSE_BETWEEN_TRUST_CALLS_MS = 2_000;

export function repositoryOf(packageJson) {
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(
    packageJson.repository?.url ?? "",
  );
  return match == null ? null : match[1];
}

function runNpm(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", args, {
      cwd: rootDirectory,
      stdio: ["inherit", "inherit", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stderr }));
  });
}

async function askIdToRevoke(repository) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await prompt.question(
    `上の一覧から ${repository} / ${WORKFLOW_FILE} の設定の id を入れてください (無ければそのまま Enter): `,
  );
  prompt.close();
  return answer.trim();
}

async function revokePublisherOf(repository) {
  const listed = await runNpm(["trust", "list", NPM_PACKAGE_NAME]);
  if (listed.status !== 0) process.exit(1);
  const id = await askIdToRevoke(repository);
  if (id === "") return;
  const revoked = await runNpm([
    "trust",
    "revoke",
    NPM_PACKAGE_NAME,
    `--id=${id}`,
  ]);
  if (revoked.status !== 0) process.exit(1);
  await sleep(PAUSE_BETWEEN_TRUST_CALLS_MS);
}

async function main() {
  const repository = repositoryOf(
    JSON.parse(readFileSync(path.join(rootDirectory, "package.json"), "utf8")),
  );
  if (repository == null) {
    console.error(
      "package.json の repository.url から owner/repo を判定できません",
    );
    process.exit(1);
  }
  const recreate = process.argv.includes(RECREATE_OPTION);
  if (recreate) await revokePublisherOf(repository);

  console.log(
    `${NPM_PACKAGE_NAME} に ${repository} / ${WORKFLOW_FILE} を設定します`,
  );
  const created = await runNpm([
    "trust",
    "github",
    NPM_PACKAGE_NAME,
    "--file",
    WORKFLOW_FILE,
    "--repo",
    repository,
    "--allow-publish",
    "--yes",
  ]);
  if (created.status === 0) {
    console.log(
      `完了。npm trust list ${NPM_PACKAGE_NAME} で確認できます。48 時間のうちにタグを push して、この設定で 1 度 publish してください。`,
    );
  } else if (ALREADY_SET.test(created.stderr)) {
    console.log(
      `設定済みです。まだ 1 度もこの設定で publish していないなら、作ってから 48 時間で使えなくなっています。そのときは ${RECREATE_OPTION} を付けて作り直してください。`,
    );
  } else {
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
