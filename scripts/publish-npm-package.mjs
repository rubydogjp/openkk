#!/usr/bin/env node

import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { assembleNpmPackage } from "./assemble-npm-package.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");
const dryRun = process.argv.includes("--dry-run");

const { outDirectory, packageJson } = assembleNpmPackage();
const spec = `${packageJson.name}@${packageJson.version}`;

if (dryRun) {
  execFileSync("npm", ["pack", outDirectory, "--dry-run"], {
    cwd: rootDirectory,
    stdio: "inherit",
  });
} else if (isPublished(spec)) {
  console.log(`  skip ${spec}`);
} else {
  execFileSync("npm", ["publish", outDirectory, "--access", "public"], {
    cwd: rootDirectory,
    stdio: "inherit",
  });
  console.log(`  ok   ${spec}`);
}

function isPublished(packageSpec) {
  const result = spawnSync("npm", ["view", packageSpec, "version"], {
    cwd: rootDirectory,
    encoding: "utf8",
  });
  if (result.status === 0) return result.stdout.trim() !== "";
  if (/E404/.test(result.stderr)) return false;
  throw new Error(`npm view ${packageSpec} failed:\n${result.stderr}`);
}
