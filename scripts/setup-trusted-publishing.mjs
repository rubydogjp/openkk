#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import path from "node:path";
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

export function trustedPublishersIn(listJsonOutput) {
  const publishers = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < listJsonOutput.length; index += 1) {
    const character = listJsonOutput[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        publishers.push(JSON.parse(listJsonOutput.slice(start, index + 1)));
      }
    }
  }
  return publishers;
}

export function publisherIdsToRecreate(publishers, repository, workflowFile) {
  return publishers
    .filter(
      (publisher) =>
        publisher.type === "github" &&
        publisher.repository === repository &&
        publisher.file === workflowFile &&
        typeof publisher.id === "string",
    )
    .map((publisher) => publisher.id);
}

function runNpm(args, { keepStdout }) {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", args, {
      cwd: rootDirectory,
      stdio: ["inherit", keepStdout ? "pipe" : "inherit", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

async function revokePublishersOf(repository) {
  const listed = await runNpm(["trust", "list", NPM_PACKAGE_NAME, "--json"], {
    keepStdout: true,
  });
  if (listed.status !== 0) process.exit(1);
  const ids = publisherIdsToRecreate(
    trustedPublishersIn(listed.stdout),
    repository,
    WORKFLOW_FILE,
  );
  for (const id of ids) {
    await sleep(PAUSE_BETWEEN_TRUST_CALLS_MS);
    console.log(`今の設定 (${id}) を消します`);
    const revoked = await runNpm(
      ["trust", "revoke", NPM_PACKAGE_NAME, `--id=${id}`],
      { keepStdout: false },
    );
    if (revoked.status !== 0) process.exit(1);
  }
  if (ids.length > 0) await sleep(PAUSE_BETWEEN_TRUST_CALLS_MS);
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
  if (recreate) await revokePublishersOf(repository);

  console.log(
    `${NPM_PACKAGE_NAME} に ${repository} / ${WORKFLOW_FILE} を設定します`,
  );
  const created = await runNpm(
    [
      "trust",
      "github",
      NPM_PACKAGE_NAME,
      "--file",
      WORKFLOW_FILE,
      "--repo",
      repository,
      "--allow-publish",
      "--yes",
    ],
    { keepStdout: false },
  );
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
