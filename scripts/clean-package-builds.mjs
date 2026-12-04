#!/usr/bin/env node

import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { npmPackageModules } from "./assemble-npm-package.mjs";

const BUILD_OUTPUT_DIRECTORY = "dist";
const packagesDirectory = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "packages",
);

for (const { module } of npmPackageModules()) {
  rmSync(join(packagesDirectory, module, BUILD_OUTPUT_DIRECTORY), {
    recursive: true,
    force: true,
  });
}
