#!/usr/bin/env node

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");
const packagesDirectory = path.join(rootDirectory, "packages");

export const NPM_PACKAGE_NAME = "@rubydogjp/openkk";
export const DEFAULT_NPM_PACKAGE_DIRECTORY = path.join(
  rootDirectory,
  "dist-npm",
);
const MODULE_PACKAGE_PREFIX = "@rubydogjp/openkk-";
const PRODUCT_MODULE_PREFIX = "bundle-";
const COMMAND_MODULE = "bundle-cli";
const COMMAND_NAME = "openkk";
const BUILD_DIRECTORY = "dist";
const LEFT_OUT_FILE = /\.(?:map|tsbuildinfo)$/;
const REWRITTEN_FILE = /\.(?:js|d\.ts)$/;
const SOURCE_MAP_COMMENT = /\n?\/\/# sourceMappingURL=\S+\s*$/;
const OPENKK_MODULE_SPECIFIER =
  /(["'])@rubydogjp\/openkk-([a-z][a-z-]*)(\/[^"']+)?\1/g;
const NPM_README = path.join(rootDirectory, "resources/npm/README.md");
const THIRD_PARTY_NOTICES = "THIRD_PARTY_NOTICES.md";
const EXECUTABLE_MODE = 0o755;
const NPM_DESCRIPTION =
  "オープン会計 (openkk) — 個人事業主の複式簿記・決算のライブラリと openkk コマンド。モジュールごとのエントリポイント (@rubydogjp/openkk/driver など) から使う";

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function npmPackageModules() {
  return readJson(path.join(rootDirectory, "package.json"))
    .workspaces.map((workspace) => ({
      module: path.basename(workspace),
      packageJson: readJson(
        path.join(rootDirectory, workspace, "package.json"),
      ),
    }))
    .filter(
      ({ module }) =>
        !module.startsWith(PRODUCT_MODULE_PREFIX) || module === COMMAND_MODULE,
    )
    .sort((left, right) => left.module.localeCompare(right.module));
}

function exportTargetFile(target) {
  return typeof target === "string" ? target : target.import;
}

function moduleExportTarget(modules, module, subpath) {
  const found = modules.find((candidate) => candidate.module === module);
  if (found == null) {
    throw new Error(
      `${MODULE_PACKAGE_PREFIX}${module} is not a module of this package`,
    );
  }
  const key = subpath == null ? "." : `.${subpath}`;
  const target = found.packageJson.exports?.[key];
  if (target == null) {
    throw new Error(`${MODULE_PACKAGE_PREFIX}${module} does not export ${key}`);
  }
  const file = exportTargetFile(target).replace(
    new RegExp(`^\\./${BUILD_DIRECTORY}/`),
    "",
  );
  return path.join(module, file);
}

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(entryPath) : [entryPath];
  });
}

function rewriteOpenkkModuleSpecifiers(outDirectory, modules, filePath) {
  const source = readFileSync(filePath, "utf8");
  const rewritten = source
    .replace(SOURCE_MAP_COMMENT, "\n")
    .replace(OPENKK_MODULE_SPECIFIER, (_match, quote, module, subpath) => {
      const target = path.join(
        outDirectory,
        moduleExportTarget(modules, module, subpath ?? null),
      );
      const relative = path
        .relative(path.dirname(filePath), target)
        .split(path.sep)
        .join("/");
      return `${quote}${relative.startsWith(".") ? relative : `./${relative}`}${quote}`;
    });
  if (rewritten !== source) writeFileSync(filePath, rewritten);
}

function exportsOf(modules) {
  const entries = {};
  entries["./package.json"] = "./package.json";
  for (const { module, packageJson } of modules) {
    if (module === COMMAND_MODULE) continue;
    for (const [key, target] of Object.entries(packageJson.exports ?? {})) {
      const publicKey =
        key === "." ? `./${module}` : `./${module}${key.slice(1)}`;
      const toPublic = (file) =>
        `./${module}/${file.replace(new RegExp(`^\\./${BUILD_DIRECTORY}/`), "")}`;
      entries[publicKey] =
        typeof target === "string"
          ? toPublic(target)
          : { types: toPublic(target.types), import: toPublic(target.import) };
    }
  }
  return entries;
}

function externalDependencies(modules, field) {
  const merged = {};
  for (const { packageJson } of modules) {
    for (const [name, range] of Object.entries(packageJson[field] ?? {})) {
      if (name.startsWith(MODULE_PACKAGE_PREFIX)) continue;
      if (merged[name] != null && merged[name] !== range) {
        throw new Error(
          `${name} is asked for as both ${merged[name]} and ${range} in ${field}`,
        );
      }
      merged[name] = range;
    }
  }
  return Object.fromEntries(
    Object.entries(merged).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function assertReplaceable(outDirectory) {
  if (!existsSync(outDirectory)) return;
  if (readdirSync(outDirectory).length === 0) return;
  const manifest = path.join(outDirectory, "package.json");
  const previous = existsSync(manifest) ? readJson(manifest) : null;
  if (previous?.name !== NPM_PACKAGE_NAME) {
    throw new Error(
      `${outDirectory} is not empty and does not hold an assembled ${NPM_PACKAGE_NAME}; choose an empty or new folder for --out`,
    );
  }
}

export function assembleNpmPackage(
  outDirectory = DEFAULT_NPM_PACKAGE_DIRECTORY,
) {
  const rootPackage = readJson(path.join(rootDirectory, "package.json"));
  const modules = npmPackageModules();
  const versions = new Set(
    modules.map(({ packageJson }) => packageJson.version),
  );
  if (versions.size !== 1) {
    throw new Error(
      `the modules do not share one version: ${[...versions].join(", ")}`,
    );
  }
  assertReplaceable(outDirectory);
  rmSync(outDirectory, { recursive: true, force: true });
  mkdirSync(outDirectory, { recursive: true });
  for (const { module } of modules) {
    const built = path.join(packagesDirectory, module, BUILD_DIRECTORY);
    if (!existsSync(built)) {
      throw new Error(`${module} is not built (run npm run build:packages)`);
    }
    cpSync(built, path.join(outDirectory, module), {
      recursive: true,
      filter: (source) =>
        statSync(source).isDirectory() || !LEFT_OUT_FILE.test(source),
    });
  }
  for (const file of filesUnder(outDirectory)) {
    if (REWRITTEN_FILE.test(file))
      rewriteOpenkkModuleSpecifiers(outDirectory, modules, file);
  }
  const command = modules.find(({ module }) => module === COMMAND_MODULE);
  const commandFile = Object.values(command.packageJson.bin)[0].replace(
    new RegExp(`^\\./${BUILD_DIRECTORY}/`),
    "",
  );
  chmodSync(
    path.join(outDirectory, COMMAND_MODULE, commandFile),
    EXECUTABLE_MODE,
  );
  const peerDependencies = externalDependencies(modules, "peerDependencies");
  const packageJson = {
    name: NPM_PACKAGE_NAME,
    version: [...versions][0],
    description: NPM_DESCRIPTION,
    type: "module",
    license: rootPackage.license,
    author: rootPackage.author,
    homepage: rootPackage.homepage,
    bugs: rootPackage.bugs,
    repository: rootPackage.repository,
    engines: rootPackage.engines,
    bin: { [COMMAND_NAME]: `./${COMMAND_MODULE}/${commandFile}` },
    exports: exportsOf(modules),
    files: [...modules.map(({ module }) => module), THIRD_PARTY_NOTICES],
    dependencies: externalDependencies(modules, "dependencies"),
    peerDependencies,
    peerDependenciesMeta: Object.fromEntries(
      Object.keys(peerDependencies).map((name) => [name, { optional: true }]),
    ),
    publishConfig: { access: "public" },
  };
  writeFileSync(
    path.join(outDirectory, "package.json"),
    `${JSON.stringify(packageJson, null, 2)}\n`,
  );
  cpSync(
    path.join(rootDirectory, "LICENSE"),
    path.join(outDirectory, "LICENSE"),
  );
  cpSync(NPM_README, path.join(outDirectory, "README.md"));
  cpSync(
    path.join(rootDirectory, THIRD_PARTY_NOTICES),
    path.join(outDirectory, THIRD_PARTY_NOTICES),
  );
  return { outDirectory, packageJson };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outArgument = process.argv.indexOf("--out");
  const outValue = outArgument < 0 ? null : process.argv[outArgument + 1];
  if (outArgument >= 0 && (outValue == null || outValue.startsWith("-"))) {
    throw new Error("--out needs a folder");
  }
  const outDirectory =
    outValue == null ? DEFAULT_NPM_PACKAGE_DIRECTORY : path.resolve(outValue);
  const { packageJson } = assembleNpmPackage(outDirectory);
  console.log(
    `${packageJson.name}@${packageJson.version} を ${path.relative(rootDirectory, outDirectory)} に組み立てました (エントリポイント ${Object.keys(packageJson.exports).length} 個)`,
  );
}
