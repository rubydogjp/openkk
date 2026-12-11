#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import ts from "typescript";

import { EXTERNALS, PORTS } from "./module-ports.mjs";
import {
  KINDS,
  renderDependencyGraphNotes,
  renderDependencyGraphPage,
  renderDependencyGraphSvg,
} from "./dependency-graph-page.mjs";
import { formatGenerated } from "./format-generated.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");
const outputPath = path.join(rootDirectory, "docs", "dependency-graph.md");
const pagePath = path.join(rootDirectory, "docs", "dependency-graph.html");
const svgPath = path.join(rootDirectory, "docs", "dependency-graph.svg");
const checkOnly = process.argv.includes("--check");

const rootPackage = JSON.parse(
  readFileSync(path.join(rootDirectory, "package.json"), "utf8"),
);
const packages = rootPackage.workspaces
  .map((workspace) => {
    const packageJsonPath = path.join(rootDirectory, workspace, "package.json");
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
    if (typeof packageJson.name !== "string" || packageJson.name === "") {
      throw new Error(`Package name is missing: ${workspace}`);
    }
    const dependencies = Object.keys(packageJson.dependencies ?? {}).filter(
      (dependency) => dependency.startsWith("@rubydogjp/openkk-"),
    );
    return {
      name: packageJson.name,
      workspace,
      dependencies,
      exports: packageJson.exports ?? {},
    };
  })
  .sort((left, right) => left.name.localeCompare(right.name));

const MODULE_PACKAGE_PREFIX = "@rubydogjp/openkk-";
const SOURCE_FILE = /\.(?:ts|tsx|mts|mjs)$/;
const TEST_FILE = /\.test\.(?:ts|tsx)$/;
const SKIPPED_FOLDERS = new Set([
  "node_modules",
  "dist",
  ".next",
  "out",
  "test",
  "test-support",
]);
const OPENKK_MODULE_SPECIFIER = /^@rubydogjp\/openkk-([a-z-]+)(\/[a-z/-]+)?$/;
const RELATIVE_SOURCE_EXTENSIONS = [".ts", ".tsx"];

function sourceFilesOf(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((item) => {
    const itemPath = path.join(directory, item.name);
    if (item.isDirectory()) {
      return SKIPPED_FOLDERS.has(item.name) ? [] : sourceFilesOf(itemPath);
    }
    return SOURCE_FILE.test(item.name) && !TEST_FILE.test(item.name)
      ? [itemPath]
      : [];
  });
}

function moduleSpecifiersOf(file) {
  const ast = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier != null &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

function openkkModuleImportsOf(files) {
  const found = new Map();
  for (const file of files) {
    for (const specifier of moduleSpecifiersOf(file)) {
      const match = OPENKK_MODULE_SPECIFIER.exec(specifier);
      if (match == null) continue;
      const imported = {
        module: match[1],
        key: match[2] == null ? "." : `.${match[2]}`,
      };
      found.set(`${imported.module} ${imported.key}`, imported);
    }
  }
  return [...found.values()].sort(
    (left, right) =>
      left.module.localeCompare(right.module) ||
      left.key.localeCompare(right.key),
  );
}

function entryClosure(entryFile) {
  const seen = new Set([entryFile]);
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.shift();
    for (const specifier of moduleSpecifiersOf(file)) {
      if (!specifier.startsWith(".")) continue;
      const base = path
        .resolve(path.dirname(file), specifier)
        .replace(/\.js$/, "");
      const target = RELATIVE_SOURCE_EXTENSIONS.map(
        (extension) => base + extension,
      ).find((candidate) => existsSync(candidate));
      if (target == null || seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return [...seen];
}

function codeEntriesOf(workspacePackage) {
  const directory = path.join(rootDirectory, workspacePackage.workspace);
  return Object.entries(workspacePackage.exports)
    .filter(
      ([, target]) =>
        target != null && typeof target === "object" && "import" in target,
    )
    .map(([key, target]) => {
      const base = String(target.import)
        .replace(/^\.\/dist\//, "src/")
        .replace(/\.js$/, "");
      const source = RELATIVE_SOURCE_EXTENSIONS.map((extension) =>
        path.join(directory, base + extension),
      ).find((candidate) => existsSync(candidate));
      if (source == null) {
        throw new Error(
          `${workspacePackage.name} has no source for the entry point ${key}`,
        );
      }
      return { key, imports: openkkModuleImportsOf(entryClosure(source)) };
    });
}

function moduleName(name) {
  return name.slice(MODULE_PACKAGE_PREFIX.length);
}

const MODULE_KINDS = [
  {
    id: "bundle",
    label: KINDS.bundle,
    names: "bundle-*",
    note: "動作環境・外部接続・共通部品と設定を選んで束ねた、利用者から見た 1 つの製品",
    match: (name) => /^bundle-/.test(moduleName(name)),
  },
  {
    id: "runtime",
    label: KINDS.runtime,
    names: "client-*・server-*",
    note: "受付を、ある環境で動かすための薄いモジュール",
    match: (name) => /^(?:client|server)-/.test(moduleName(name)),
  },
  {
    id: "inbound",
    label: KINDS.inbound,
    names: "frontend-*・backend-*",
    note: "処理を、画面 (ui)・コマンド (cli)・呼び出し (api) のどれかの形で受け付けるもの",
    match: (name) => /^(?:frontend|backend)-/.test(moduleName(name)),
  },
  {
    id: "adapter",
    label: KINDS.adapter,
    names: "<外部>-adapter",
    note: "外部 (ブラウザ・ファイル・同じプロセスのバックエンド側) との接続。外部ごとに 1 つで、その外部で満たせるポートをすべて持つ。両方の側が使う外部は、エントリポイントを側ごとに分ける",
    match: (name) => /-adapter$/.test(moduleName(name)),
  },
  {
    id: "shared",
    label: KINDS.shared,
    names: "<ポート>-shared",
    note: "外部接続のモジュールと製品が使う、外部を知らないコード。外部なしで満たせるポートは、共通部品がそのまま満たす。図には出さない",
    match: (name) => /-shared$/.test(moduleName(name)),
  },
  {
    id: "core",
    label: KINDS.core,
    names: "driver・engine",
    note: "ルール・手続き・外部に求めるポート。`driver` がフロントエンド側、`engine` がバックエンド側。受付の形式も実行環境も知らない",
    match: (name) =>
      moduleName(name) === "driver" || moduleName(name) === "engine",
  },
];

function kindOf(name) {
  for (const kind of MODULE_KINDS) {
    if (kind.match(name)) return kind.id;
  }
  return null;
}

validatePackages();

function validatePackages() {
  const packageNames = new Set();
  for (const workspacePackage of packages) {
    if (packageNames.has(workspacePackage.name)) {
      throw new Error(`Duplicate package name: ${workspacePackage.name}`);
    }
    packageNames.add(workspacePackage.name);
  }
  for (const workspacePackage of packages) {
    const missingDependencies = workspacePackage.dependencies.filter(
      (dependency) => !packageNames.has(dependency),
    );
    if (missingDependencies.length > 0) {
      const dependencyNames = missingDependencies.join(", ");
      throw new Error(
        `Unknown internal dependencies in ${workspacePackage.name}: ${dependencyNames}`,
      );
    }
    if (kindOf(workspacePackage.name) == null) {
      throw new Error(`Package kind is not defined: ${workspacePackage.name}`);
    }
  }
}

const packagesByKind = {};
for (const kind of MODULE_KINDS) packagesByKind[kind.id] = [];
for (const workspacePackage of packages) {
  packagesByKind[kindOf(workspacePackage.name)].push(workspacePackage);
}

const dependentsByPackageName = new Map();
for (const workspacePackage of packages) {
  dependentsByPackageName.set(workspacePackage.name, []);
}
for (const workspacePackage of packages) {
  for (const dependency of workspacePackage.dependencies) {
    if (dependentsByPackageName.has(dependency)) {
      dependentsByPackageName.get(dependency).push(workspacePackage.name);
    }
  }
}

const tableLines = [];
tableLines.push("| Package | 種類 | Depends on | Depended by |");
tableLines.push("|---|---|---|---|");
for (const workspacePackage of packages) {
  const kind = kindOf(workspacePackage.name);
  const dependenciesCell =
    workspacePackage.dependencies.length === 0
      ? "—"
      : workspacePackage.dependencies
          .map((dependency) => `\`${dependency}\``)
          .join(", ");
  const dependents = dependentsByPackageName.get(workspacePackage.name);
  const dependedCell =
    dependents.length === 0
      ? "—"
      : dependents.map((dependent) => `\`${dependent}\``).join(", ");
  tableLines.push(
    `| \`${workspacePackage.name}\` | ${KINDS[kind]} | ${dependenciesCell} | ${dependedCell} |`,
  );
}
const tableBlock = tableLines.join("\n");

const portLines = PORTS.map((port) => {
  const implementations = port.implementedBy.map(
    (implementer) => `\`${implementer}\``,
  );
  if (port.alsoImplementedBy != null) {
    implementations.push(port.alsoImplementedBy);
  }
  return `| ${port.name} | ${port.summary} | \`${port.interfaceName}\` | \`${port.definedBy}\` | ${implementations.join("、")} |`;
}).join("\n");

const kindDescriptionLines = MODULE_KINDS.filter(
  (kind) => packagesByKind[kind.id].length > 0,
)
  .map((kind) => `| **${kind.label}** (\`${kind.names}\`) | ${kind.note} |`)
  .join("\n");

const modules = packages.map((workspacePackage) => ({
  name: moduleName(workspacePackage.name),
  kind: kindOf(workspacePackage.name),
  dependencies: workspacePackage.dependencies.map(moduleName),
  entries: codeEntriesOf(workspacePackage),
  imports: openkkModuleImportsOf(
    sourceFilesOf(path.join(rootDirectory, workspacePackage.workspace)),
  ),
}));
const notesBlock = renderDependencyGraphNotes(modules, EXTERNALS, PORTS);

const content = await formatGenerated(
  outputPath,
  `# オープン会計 依存関係の図

オープン会計のモジュール (パッケージ) の依存関係をまとめた図です。
npm では 1 つのパッケージ \`@rubydogjp/openkk\` に入り、モジュールごとのエントリポイント \`@rubydogjp/openkk/<モジュール名>\` で import します (開発中のパッケージ名は \`@rubydogjp/openkk-<モジュール名>\`)。モジュールの種類と層は [\`architecture.md\`](./architecture.md) にあります。

## 製品ごとの経路

製品ごとに 1 列で、上の製品から下の帳簿の保存先まで、呼ばれる順に通るモジュールを縦の線で描いた図です。何列にもまたがるモジュールは、その列の製品が共通して使います。同じ図を \`dependency-graph.html\` (サイトに載せるページ) にも出しています。

![製品ごとに、製品から帳簿の保存先まで通るモジュールを線で描いた図](./dependency-graph.svg)

${notesBlock}

## モジュールの種類

| 種類 | 役割 |
|---|---|
${kindDescriptionLines}

> **独自の製品を作るときに差し替える範囲**
> - **製品** → 丸ごと差し替える (独自の製品)
> - **動作環境** → そのまま使うか、独自の実装に差し替える
> - **外部接続** の \`embedded-backend-adapter\` → バックエンド側を別のプロセスに置くなら \`remote-backend-adapter\` に差し替え、通信 (接続先・認証) を渡す
> - **受付 (frontend-*)**・\`driver\`・\`browser-adapter\` → そのまま使う
> - **backend-api・file-adapter** → サーバーを別に持つ製品では使わない。\`engine\` は、帳簿のファイルの形 (\`db-shared/memory\` の \`bookFormat\`) を通して、ブラウザの中で使う

## ポートと実装

処理のモジュールが外部に求めるポートの interface は \`…Port\`、外部接続のモジュールは \`<外部>-adapter\` (外部ごとに 1 つ)、共通部品のモジュールは \`<ポート>-shared\` と名付ける。どのエントリポイントがどのポートを満たすかは \`scripts/module-ports.mjs\` に書き、\`test/port-implementations.ts\` が型で検証する。

| ポート | 内容 | Interface | 定めるモジュール | 満たすエントリポイント |
|---|---|---|---|---|
${portLines}

## Per-package table

${tableBlock}

## 再生成

\`\`\`bash
cd openkk
npm run gen-deps
\`\`\`
`,
);

const page = await formatGenerated(
  pagePath,
  renderDependencyGraphPage(modules, EXTERNALS, PORTS),
);
const svg = renderDependencyGraphSvg(modules, EXTERNALS, PORTS);

if (checkOnly) {
  for (const [filePath, expected] of [
    [outputPath, content],
    [pagePath, page],
    [svgPath, svg],
  ]) {
    if (!existsSync(filePath) || readFileSync(filePath, "utf8") !== expected) {
      throw new Error(
        `Generated ${path.relative(rootDirectory, filePath)} is stale (npm run gen-deps)`,
      );
    }
  }
  process.exit(0);
}

writeFileSync(outputPath, content);
writeFileSync(pagePath, page);
writeFileSync(svgPath, svg);
console.log(`Generated: ${path.relative(process.cwd(), outputPath)}`);
console.log(`Generated: ${path.relative(process.cwd(), pagePath)}`);
console.log(`Generated: ${path.relative(process.cwd(), svgPath)}`);
console.log(`  ${packages.length} packages scanned`);
const dependencyCount = packages.reduce(
  (count, workspacePackage) => count + workspacePackage.dependencies.length,
  0,
);
console.log(`  ${dependencyCount} dependency edges`);
console.log("");
console.log("Groups:");
for (const kind of MODULE_KINDS) {
  const items = packagesByKind[kind.id];
  if (items.length === 0) continue;
  const moduleNames = items
    .map((workspacePackage) => moduleName(workspacePackage.name))
    .join(", ");
  console.log(`  [${kind.label} (${kind.names})] ${moduleNames}`);
}
