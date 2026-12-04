#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { NPM_PACKAGE_NAME } from "./assemble-npm-package.mjs";

const OLD_SCOPE = "@rubydogjp/openkk-";
const REPLACEMENTS = {
  client: ["driver", "frontend-ui"],
  "client-domain": ["driver"],
  "client-ports": ["driver"],
  "client-ui": ["frontend-ui"],
  "client-usecases": ["frontend-ui", "driver"],
  "embedded-backend": ["embedded-backend-adapter", "backend-api", "engine"],
  "embedded-backend-adapter": ["embedded-backend-adapter"],
  "file-db-adapter": ["browser-adapter/books"],
  frontend: ["client-browser"],
  "memory-db-adapter": ["db-shared/memory"],
  "platform-browser-adapter": ["browser-adapter"],
  "print-adapter": ["browser-adapter"],
  server: ["engine", "backend-api"],
  "server-api": ["backend-api"],
  "server-domain": ["engine"],
  "server-ports": ["engine", "backend-api"],
  "server-usecases": ["engine"],
  "sqlite-adapter": ["db-shared"],
};

export function deprecationMessage(oldName) {
  const entries = REPLACEMENTS[oldName]
    .map((entry) => `${NPM_PACKAGE_NAME}/${entry}`)
    .join("・");
  return `${NPM_PACKAGE_NAME} の 1 つにまとめました。${entries} を使ってください`;
}

export const OLD_PACKAGE_NAMES = Object.keys(REPLACEMENTS).map(
  (name) => `${OLD_SCOPE}${name}`,
);

function isOnNpm(name) {
  const result = spawnSync("npm", ["view", name, "version"], {
    encoding: "utf8",
  });
  return result.status === 0 && result.stdout.trim() !== "";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes("--yes");
  if (apply && !isOnNpm(NPM_PACKAGE_NAME)) {
    console.error(
      `${NPM_PACKAGE_NAME} がまだ npm にありません。先に出してから流してください (案内先がないまま知らせを付けないため)。`,
    );
    process.exit(1);
  }
  if (apply) {
    console.log(
      `${Object.keys(REPLACEMENTS).length} 件に知らせを付けます。最初の 2FA 画面で「次の 5 分間はスキップ」を選ぶと、残りは無認証で通ります。`,
    );
  }
  const failed = [];
  for (const oldName of Object.keys(REPLACEMENTS)) {
    const name = `${OLD_SCOPE}${oldName}`;
    const message = deprecationMessage(oldName);
    if (!apply) {
      console.log(`npm deprecate ${name} "${message}"`);
      continue;
    }
    const { status } = spawnSync("npm", ["deprecate", name, message], {
      stdio: "inherit",
    });
    console.log(`  ${status === 0 ? "ok  " : "FAIL"} ${name}`);
    if (status !== 0) failed.push(name);
  }
  if (!apply) {
    console.log("");
    console.log(
      `上の ${Object.keys(REPLACEMENTS).length} 件を付けるときは --yes を付けて流してください (npm login と 2FA が要ります)。`,
    );
  }
  if (failed.length > 0) process.exit(1);
}
