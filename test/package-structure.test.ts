import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { runMigrations } from "@rubydogjp/openkk-db-shared";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  externalOfAdapter,
  PORTS,
  portOfShared,
} from "../scripts/module-ports.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const packagesDir = path.join(rootDir, "packages");
const READING_EVERY_SOURCE_FILE_TIMEOUT_MS = 30_000;
const READS_EVERY_SOURCE_FILE = {
  timeout: READING_EVERY_SOURCE_FILE_TIMEOUT_MS,
};

const MODULE_KINDS = [
  "core",
  "inbound",
  "runtime",
  "adapter",
  "shared",
  "bundle",
] as const;
type ModuleKind = (typeof MODULE_KINDS)[number];
const FRONTEND_SIDE = "frontend";
const BACKEND_SIDE = "backend";
const BRIDGE_MODULES = ["embedded-backend-adapter"];
const PORT_IMPLEMENTATION_CHECKS = path.join(
  rootDir,
  "test/port-implementations.ts",
);
const NEXT_APP_CONFIG_FILE = "next.config.ts";
const BOOT_FAILURE_SETTING = /\bbootFailureOf: (null\b)?/;
const BROWSER_BOOT_FAILURE_READER = "browserBootFailureOf";
const RESERVED_MODULE_PREFIX = /^(?:frontend|backend|client|server|bundle)-/;
const ENVIRONMENT_FRAMEWORKS = ["next"];
const WINDOW_HISTORY_OR_ADDRESS =
  /\b(?:window|globalThis|document)\.(?:history|location|opener|close)\b|(?<![\w$.])(?:history|location)\.[A-Za-z]|["']popstate["']/;
const LEGACY_MODULE_PREFIX = "legacy-";
const LEGACY_FILE_PREFIX = "legacy-";
const LEGACY_FOLDER = "legacy";
const LEGACY_CODE_NAME = /legacy/i;
const LEGACY_BINDINGS_DIR = path.join(packagesDir, "frontend-ui/src/bindings");
const HOOK_NAME = /^use[A-Z]/;
const ASYNCHRONOUS_PROCEDURE = /\basync\b|\bawait\b|\.then\(/;
const rootPackageJson = readJson(path.join(rootDir, "package.json"));
const workspaceNames = rootPackageJson.workspaces.map((workspace: string) =>
  workspace.replace(/^packages\//, ""),
);
const packageDirs = fs
  .readdirSync(packagesDir, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() &&
      fs.existsSync(path.join(packagesDir, entry.name, "package.json")),
  )
  .map((entry) => entry.name)
  .sort();

const packageRecords = packageDirs.map((packageDir) => {
  const dir = path.join(packagesDir, packageDir);
  const packageJson = readJson(path.join(dir, "package.json"));
  const tsconfig = readJson(path.join(dir, "tsconfig.json"));
  return { packageDir, dir, packageJson, tsconfig };
});

const packageNameToDir = new Map(
  packageRecords.map((record) => [record.packageJson.name, record.packageDir]),
);

describe("openkk workspace structure", READS_EVERY_SOURCE_FILE, () => {
  it("loads every published JavaScript entry point in Node.js", () => {
    const entries = packageRecords
      .filter((record) => moduleKind(record.packageDir) !== "bundle")
      .flatMap(({ packageJson }) =>
        Object.entries(packageJson.exports)
          .filter(([, target]) => typeof target === "object")
          .map(
            ([subpath]) =>
              packageJson.name + (subpath === "." ? "" : subpath.slice(1)),
          ),
      );
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "for (const entry of process.argv.slice(1)) await import(entry);",
        ...entries,
      ],
      { cwd: rootDir, encoding: "utf8" },
    );

    expect(result.status, result.stderr).toBe(0);
  });

  it("keeps the module folders and the root workspaces in sync", () => {
    expect(workspaceNames.sort()).toEqual(packageDirs);
  });

  it("gives the three browser products the same app files, with the same content apart from the ones each product sets up itself", () => {
    const PRODUCTS = ["bundle-original", "bundle-sim", "bundle-demo"];
    const SET_UP_BY_EACH_PRODUCT = new Set([
      "(shell)/layout.tsx",
      "apple-icon.png",
      "favicon.ico",
      "icon.svg",
      "install/page.tsx",
      "openkk-config.ts",
      "providers.tsx",
    ]);
    const appFiles = (product: string) => {
      const appDir = path.join(packagesDir, product, "app");
      return new Map(
        listFiles(appDir).map((file) => [
          path.relative(appDir, file),
          fs.readFileSync(file).toString("base64"),
        ]),
      );
    };
    const ONLY_IN_ONE_PRODUCT: Record<string, ReadonlySet<string>> = {
      "bundle-original": new Set([
        "legacy/legacy-book.ts",
        "legacy/legacy-database-file.ts",
        "legacy/legacy-duplicate-periods.ts",
        "legacy/legacy-fingerprint.ts",
        "stored-books-file.ts",
      ]),
      "bundle-sim": new Set(["sim-today.ts"]),
      "bundle-demo": new Set(),
    };
    const sharedFilesOf = (product: string) => {
      const files = appFiles(product);
      for (const file of ONLY_IN_ONE_PRODUCT[product] ?? []) files.delete(file);
      return files;
    };
    const [first, ...others] = PRODUCTS.map(sharedFilesOf);
    const names = (files: Map<string, string>) => [...files.keys()].sort();

    for (const files of others) expect(names(files)).toEqual(names(first!));
    expect(
      [...first!.keys()]
        .filter((file) => !SET_UP_BY_EACH_PRODUCT.has(file))
        .filter((file) =>
          others.some((files) => files.get(file) !== first!.get(file)),
        ),
    ).toEqual([]);
  });

  it("lets only the product that keeps its books in the browser tell why its start failed", () => {
    const sourceOf = (file: string) =>
      fs.readFileSync(path.join(packagesDir, file), "utf8");
    const causeOfAFailedStart = (bundle: string) => {
      const setting = BOOT_FAILURE_SETTING.exec(
        sourceOf(`bundle-${bundle}/app/providers.tsx`),
      );
      if (setting == null) return "not set";
      return setting[1] == null ? "told" : "not told";
    };

    expect(
      Object.fromEntries(
        ["original", "sim", "demo"].map((bundle) => [
          bundle,
          causeOfAFailedStart(bundle),
        ]),
      ),
    ).toEqual({ original: "told", sim: "not told", demo: "not told" });
    expect(sourceOf("client-browser/src/app-providers.tsx")).not.toContain(
      BROWSER_BOOT_FAILURE_READER,
    );
  });

  it("leaves publishing fields to the assembled package, so no module carries its own", () => {
    const PUBLISHING_FIELDS = [
      "license",
      "author",
      "homepage",
      "bugs",
      "repository",
      "files",
      "publishConfig",
      "engines",
    ];
    const offenders = packageRecords.flatMap((record) => [
      ...PUBLISHING_FIELDS.filter((field) => field in record.packageJson).map(
        (field) => `${record.packageDir}: ${field}`,
      ),
      ...(fs.existsSync(path.join(record.dir, "LICENSE"))
        ? [`${record.packageDir}: LICENSE`]
        : []),
    ]);
    expect(offenders).toEqual([]);
  });

  it("keeps the library modules on the same shape of entry points", () => {
    for (const record of packageRecords.filter(
      (item) => moduleKind(item.packageDir) !== "bundle",
    )) {
      expect(record.packageJson.name).toBe(packageName(record.packageDir));
      expect(record.packageJson.private).toBe(true);
      expect(record.packageJson.main).toBe("./dist/index.js");
      expect(record.packageJson.types).toBe("./dist/index.d.ts");
      expect(record.packageJson.exports["."]).toEqual({
        types: "./dist/index.d.ts",
        import: "./dist/index.js",
      });
      expect(record.packageJson.scripts.lint).toBe(
        "tsc -p tsconfig.json --noEmit",
      );
      expect(record.packageJson.scripts.build).toBeDefined();
      expect(fs.existsSync(path.join(record.dir, "src/index.ts"))).toBe(true);
      expect(fs.existsSync(path.join(record.dir, "tsconfig.build.json"))).toBe(
        true,
      );
    }
  });

  it("keeps relative imports extension-qualified in the library modules", () => {
    const offenders: string[] = [];

    for (const record of packageRecords.filter(
      (item) => !isNextApp(item.packageDir),
    )) {
      for (const file of sourceFiles(path.join(record.dir, "src"))) {
        const source = fs.readFileSync(file, "utf8");
        const specifiers = source.matchAll(
          /(?:from\s*|import\s*\(\s*|^\s*import\s+)(["'])(\.\.?\/[^"']*)\1/gm,
        );
        for (const match of specifiers) {
          const specifier = match[2]!;
          if (!/\.(js|json|css)$/.test(specifier)) {
            offenders.push(`${path.relative(rootDir, file)}: ${specifier}`);
          }
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the style subpath export limited to frontend-ui", () => {
    for (const record of packageRecords) {
      const styleExport = record.packageJson.exports?.["./styles.css"];
      if (record.packageDir === "frontend-ui") {
        expect(styleExport).toBe("./dist/styles.css");
        expect(fs.existsSync(path.join(record.dir, "src/styles.css"))).toBe(
          true,
        );
      } else if (!isNextApp(record.packageDir)) {
        expect(styleExport).toBeUndefined();
      }
    }
  });

  it("keeps tsconfig layout predictable", () => {
    for (const record of packageRecords) {
      expect(record.tsconfig.extends).toBe("../../tsconfig.base.json");
      if (isNextApp(record.packageDir)) {
        expect(record.tsconfig.compilerOptions.jsx).toBe("preserve");
        expect(record.tsconfig.include).toContain("**/*.tsx");
      } else {
        expect(record.tsconfig.include).toEqual([
          "src/**/*.ts",
          "src/**/*.tsx",
        ]);
      }
    }
  });

  it("declares every import of another module and avoids importing the module itself", () => {
    for (const record of packageRecords) {
      const internalImports = findInternalImports(record.dir, false);
      const declared = new Set([
        ...Object.keys(record.packageJson.dependencies ?? {}),
        ...Object.keys(record.packageJson.peerDependencies ?? {}),
        ...Object.keys(record.packageJson.devDependencies ?? {}),
      ]);
      for (const importedPackage of internalImports) {
        expect(importedPackage).not.toBe(record.packageJson.name);
        expect(packageNameToDir.has(importedPackage)).toBe(true);
        expect(declared.has(importedPackage)).toBe(true);
      }
    }
  });

  it("names every module after one of the six module kinds", () => {
    for (const packageDir of packageDirs) {
      expect(MODULE_KINDS, packageDir).toContain(moduleKind(packageDir));
    }
    for (const packageDir of packageDirs.filter(
      (item) => moduleKind(item) === "adapter",
    )) {
      expect(
        externalOfAdapter(packageDir),
        packageDir +
          " must be named <external>-adapter after an external in scripts/module-ports.mjs",
      ).not.toBeNull();
    }
    for (const packageDir of packageDirs.filter(
      (item) => moduleKind(item) === "shared",
    )) {
      expect(
        portOfShared(packageDir),
        packageDir +
          " must be named <port>-shared after a port in scripts/module-ports.mjs",
      ).not.toBeNull();
    }
    for (const packageDir of packageDirs.filter((item) =>
      ["adapter", "shared"].includes(moduleKind(item) ?? ""),
    )) {
      expect(
        RESERVED_MODULE_PREFIX.test(packageDir),
        packageDir + " must not start with the name of another module kind",
      ).toBe(false);
    }
  });

  it("declares for every port the module entry points that satisfy it, and checks each of them against the port", () => {
    const declared = new Set(PORTS.flatMap((port) => port.implementedBy));
    const checks = fs.readFileSync(PORT_IMPLEMENTATION_CHECKS, "utf8");
    for (const port of PORTS) {
      expect(port.implementedBy.length, port.name).toBeGreaterThan(0);
      for (const implementer of port.implementedBy) {
        const [module, ...subpath] = implementer.split("/");
        const record = packageRecords.find(
          (item) => item.packageDir === module,
        );
        expect(record, implementer).toBeDefined();
        expect(["adapter", "shared"], implementer).toContain(
          moduleKind(module!),
        );
        expect(Object.keys(record!.packageJson.exports), implementer).toContain(
          subpath.length === 0 ? "." : `./${subpath.join("/")}`,
        );
        expect(
          checks,
          `${path.relative(rootDir, PORT_IMPLEMENTATION_CHECKS)} checks ${implementer} against ${port.interfaceName}`,
        ).toContain(`"${port.name} ${implementer}"`);
      }
    }
    for (const record of packageRecords.filter(
      (item) => moduleKind(item.packageDir) === "adapter",
    )) {
      for (const key of Object.keys(record.packageJson.exports)) {
        const entry =
          key === "."
            ? record.packageDir
            : `${record.packageDir}/${key.slice(2)}`;
        expect(
          declared.has(entry),
          `${entry} satisfies no port in scripts/module-ports.mjs`,
        ).toBe(true);
      }
    }
  });

  it("declares only the module dependencies that the production code imports", () => {
    for (const record of packageRecords) {
      const imported = findInternalImports(record.dir, true);
      const unused = Object.keys(record.packageJson.dependencies ?? {}).filter(
        (dependency) =>
          packageNameToDir.has(dependency) && !imported.has(dependency),
      );
      expect(unused, record.packageDir).toEqual([]);
    }
  });

  it("keeps production imports within the declared module dependencies", () => {
    const browserBundle = [
      "driver",
      "frontend-ui",
      "client-browser",
      "browser-adapter",
      "embedded-backend-adapter",
      "backend-api",
      "db-shared",
    ];
    const allowedModules: Record<string, string[]> = {
      driver: [],
      engine: [],
      "frontend-ui": ["driver"],
      "backend-api": ["engine"],
      "client-browser": ["driver", "frontend-ui", "browser-adapter"],
      "db-shared": ["engine"],
      "file-adapter": ["engine", "db-shared"],
      "embedded-backend-adapter": ["driver", "backend-api"],
      "remote-backend-adapter": ["driver"],
      "browser-adapter": ["driver", "db-shared"],
      "frontend-cli": ["driver"],
      "client-terminal": ["driver", "frontend-cli"],
      "bundle-cli": [
        "driver",
        "frontend-cli",
        "client-terminal",
        "embedded-backend-adapter",
        "backend-api",
        "file-adapter",
      ],
      "bundle-original": browserBundle,
      "bundle-sim": browserBundle,
      "bundle-demo": browserBundle,
    };
    expect(Object.keys(allowedModules).sort()).toEqual(packageDirs);
    for (const record of packageRecords) {
      const allowed = new Set(
        allowedModules[record.packageDir]!.map(packageName),
      );
      const declared = new Set([
        ...Object.keys(record.packageJson.dependencies ?? {}),
        ...Object.keys(record.packageJson.peerDependencies ?? {}),
      ]);
      for (const dependency of declared) {
        if (packageNameToDir.has(dependency)) {
          expect(
            allowed.has(dependency),
            record.packageDir + " -> " + dependency,
          ).toBe(true);
        }
      }
      for (const dependency of findInternalImports(record.dir, true)) {
        expect(
          declared.has(dependency),
          record.packageDir + " -> " + dependency,
        ).toBe(true);
        expect(
          allowed.has(dependency),
          record.packageDir + " -> " + dependency,
        ).toBe(true);
      }
    }
  });

  it("keeps the core modules free of frameworks and of each other", () => {
    for (const record of packageRecords.filter(
      (item) => moduleKind(item.packageDir) === "core",
    )) {
      expect(record.packageJson.dependencies, record.packageDir).toBe(
        undefined,
      );
      expect(record.packageJson.peerDependencies, record.packageDir).toBe(
        undefined,
      );
      const importsFromOutside = sourceFiles(path.join(record.dir, "src"))
        .filter((file) => !/\.test\.tsx?$/.test(file))
        .flatMap((file) =>
          moduleSpecifiers(file)
            .filter(
              (specifier) =>
                !specifier.startsWith(".") && !specifier.startsWith("node:"),
            )
            .map(
              (specifier) => `${path.relative(rootDir, file)}: ${specifier}`,
            ),
        );
      expect(importsFromOutside, record.packageDir).toEqual([]);
    }
  });

  it("keeps the frontend side and the backend side apart in every module entry point, besides the bridge between them and the products", () => {
    const offenders: string[] = [];
    for (const record of packageRecords) {
      if (
        moduleKind(record.packageDir) === "bundle" ||
        BRIDGE_MODULES.includes(record.packageDir)
      ) {
        continue;
      }
      const own = moduleSide(record.packageDir);
      for (const key of codeEntryKeys(record.packageJson)) {
        const sides = [...importedSides(record.packageDir, key)];
        const apart =
          own == null ? sides.length <= 1 : sides.every((side) => side === own);
        if (!apart) {
          offenders.push(`${record.packageDir} ${key}: ${sides.join(", ")}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the layers inside a module pointing inward", () => {
    const coreLayers = {
      domain: ["domain"],
      ports: ["ports", "domain"],
      usecases: ["usecases", "ports", "domain"],
    };
    const layersByModule: Record<string, Record<string, string[]>> = {
      driver: {
        ...coreLayers,
        contract: ["contract", "usecases", "ports", "domain"],
      },
      engine: coreLayers,
      "frontend-ui": { bindings: ["bindings"] },
    };
    const offenders: string[] = [];
    for (const [packageDir, layers] of Object.entries(layersByModule)) {
      const srcDir = path.join(packagesDir, packageDir, "src");
      for (const layer of Object.keys(layers)) {
        const layerDir = path.join(srcDir, layer);
        for (const file of sourceFiles(layerDir)) {
          if (/\.test\.tsx?$/.test(file)) continue;
          for (const specifier of relativeSpecifiers(file)) {
            const target = path.resolve(path.dirname(file), specifier);
            if (!target.startsWith(srcDir + path.sep)) continue;
            const targetLayer = path
              .relative(srcDir, target)
              .split(path.sep)[0]!;
            if (!layers[layer]!.includes(targetLayer)) {
              offenders.push(
                `${path.relative(rootDir, file)} -> ${targetLayer}`,
              );
            }
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps environment frameworks out of the modules of the core and inbound kinds", () => {
    for (const record of packageRecords.filter((item) =>
      ["core", "inbound"].includes(moduleKind(item.packageDir) ?? ""),
    )) {
      const declared = [
        ...Object.keys(record.packageJson.dependencies ?? {}),
        ...Object.keys(record.packageJson.peerDependencies ?? {}),
        ...Object.keys(record.packageJson.devDependencies ?? {}),
      ];
      for (const framework of ENVIRONMENT_FRAMEWORKS) {
        expect(declared, record.packageDir).not.toContain(framework);
        const importing = sourceFiles(path.join(record.dir, "src")).filter(
          (file) =>
            new RegExp(`from "${framework}[/"]`).test(
              fs.readFileSync(file, "utf8"),
            ),
        );
        expect(
          importing.map((file) => path.relative(rootDir, file)),
          `${framework} belongs to a client-* or server-* module`,
        ).toEqual([]);
      }
    }
  });

  it("leaves the history and the address of the window to the runtime modules, so the core and inbound modules do not touch them", () => {
    const offenders = packageRecords
      .filter((record) =>
        ["core", "inbound"].includes(moduleKind(record.packageDir) ?? ""),
      )
      .flatMap((record) => sourceFiles(path.join(record.dir, "src")))
      .filter((file) =>
        WINDOW_HISTORY_OR_ADDRESS.test(fs.readFileSync(file, "utf8")),
      );
    expect(offenders.map((file) => path.relative(rootDir, file))).toEqual([]);
  });

  it("keeps legacy code in legacy modules or legacy folders", () => {
    const offenders = packageRecords
      .filter((record) => !record.packageDir.startsWith(LEGACY_MODULE_PREFIX))
      .flatMap((record) => listFiles(record.dir))
      .filter(
        (file) =>
          path.basename(file).startsWith(LEGACY_FILE_PREFIX) &&
          !file.split(path.sep).includes(LEGACY_FOLDER),
      );
    expect(offenders.map((file) => path.relative(rootDir, file))).toEqual([]);
  });

  it("exports functions, classes and values named legacy (in any case) only from legacy modules or legacy folders, besides the hooks of the bindings that hand the legacy members of bookFiles.saveTracking to the screens", () => {
    const offenders = packageRecords
      .filter((record) => !record.packageDir.startsWith(LEGACY_MODULE_PREFIX))
      .flatMap((record) =>
        ["src", "app", "demo", "test-support"]
          .flatMap((subdir) => sourceFiles(path.join(record.dir, subdir)))
          .filter(
            (file) =>
              !file.split(path.sep).includes(LEGACY_FOLDER) &&
              !/\.test\.tsx?$/.test(file),
          )
          .flatMap((file) =>
            exportedLegacyCodeNames(file)
              .filter(
                (name) =>
                  !(
                    file.startsWith(LEGACY_BINDINGS_DIR + path.sep) &&
                    HOOK_NAME.test(name)
                  ),
              )
              .map((name) => `${path.relative(rootDir, file)}: ${name}`),
          ),
      );
    expect(offenders).toEqual([]);
  });

  it("keeps library modules from handing out the values of another module as their own", () => {
    const offenders = packageRecords
      .filter((record) => moduleKind(record.packageDir) !== "bundle")
      .flatMap((record) =>
        sourceFiles(path.join(record.dir, "src"))
          .filter((file) => !/\.test\.tsx?$/.test(file))
          .flatMap((file) =>
            reExportedOpenkkModuleValues(file).map(
              (name) => `${path.relative(rootDir, file)}: ${name}`,
            ),
          ),
      );
    expect(offenders).toEqual([]);
  });

  it("lists the names each module entry point hands out instead of passing everything on with export *", () => {
    const offenders = packageRecords
      .filter((record) => moduleKind(record.packageDir) !== "bundle")
      .flatMap((record) =>
        entrySourceFiles(record.dir, record.packageJson).flatMap((file) =>
          exportStarStatements(file).map(
            (specifier) => `${path.relative(rootDir, file)}: ${specifier}`,
          ),
        ),
      );
    expect(offenders).toEqual([]);
  });

  it("keeps asynchronous procedures out of the frontend-ui bindings", () => {
    const bindingsDir = path.join(packagesDir, "frontend-ui/src/bindings");
    const offenders = sourceFiles(bindingsDir).filter((file) =>
      ASYNCHRONOUS_PROCEDURE.test(fs.readFileSync(file, "utf8")),
    );
    expect(
      offenders.map((file) => path.relative(rootDir, file)),
      "procedures and shared state belong to driver/src/usecases",
    ).toEqual([]);
  });

  it("keeps the driver/backend-api REST boundary type names in sync", () => {
    const driverTypes = exportedTypeNames(
      path.join(packagesDir, "driver/src/ports/backend/types.ts"),
    );
    const backendApiTypes = exportedTypeNames(
      path.join(packagesDir, "backend-api/src/contract.ts"),
    );
    const restBoundaryName = /(?:Request|Response|ApiRecord|Input)$/;
    const driverBoundaryTypes = [...driverTypes]
      .filter((name) => restBoundaryName.test(name))
      .sort();
    const backendApiBoundaryTypes = [...backendApiTypes]
      .filter((name) => restBoundaryName.test(name))
      .filter((name) => !name.includes("Db"))
      .sort();

    expect(driverBoundaryTypes).toEqual(backendApiBoundaryTypes);
  });

  it("keeps every type the driver and backend-api copies of the contract both declare the same, besides the ones that differ on purpose", () => {
    const driverTypes = contractDeclarations(
      path.join(packagesDir, "driver/src/ports/backend/types.ts"),
    );
    const backendApiTypes = contractDeclarations(
      path.join(packagesDir, "backend-api/src/contract.ts"),
    );
    const shared = [...driverTypes.keys()].filter((name) =>
      backendApiTypes.has(name),
    );
    expect(shared.length).toBeGreaterThan(90);
    const differing = shared.filter(
      (name) => driverTypes.get(name) !== backendApiTypes.get(name),
    );

    expect(differing.sort()).toEqual([
      ...CONTRACT_TYPES_THAT_DIFFER_ON_PURPOSE,
    ]);
  });

  it("keeps the driver/backend-api HTTP endpoint metadata in sync", () => {
    const driverEndpoints = endpointMetadata(
      path.join(packagesDir, "driver/src/ports/backend/types.ts"),
    );
    const backendApiEndpoints = endpointMetadata(
      path.join(packagesDir, "backend-api/src/contract.ts"),
    );

    expect(driverEndpoints).toEqual(backendApiEndpoints);
  });

  it("keeps persistence types independent from REST DTOs", () => {
    const persistenceTypes = fs.readFileSync(
      path.join(packagesDir, "engine/src/ports/persistence-types.ts"),
      "utf8",
    );
    const dbPort = fs.readFileSync(
      path.join(packagesDir, "engine/src/ports/db-port.ts"),
      "utf8",
    );
    const dbSharedSources = sourceFiles(path.join(packagesDir, "db-shared/src"))
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .filter((file) => /ApiRecord/.test(fs.readFileSync(file, "utf8")));

    expect(persistenceTypes).not.toMatch(/Api(?:Record|Request|Response)/);
    expect(dbPort).toContain('from "./persistence-types.js"');
    expect(dbSharedSources.map((file) => path.relative(rootDir, file))).toEqual(
      [],
    );
  });

  it("documents exactly the migrated SQLite tables", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrations(db);
    const tables = db.selectValues(
      `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    );
    const schemaDoc = fs.readFileSync(
      path.join(rootDir, "docs/database-schema.md"),
      "utf8",
    );
    const documented = [...schemaDoc.matchAll(/^  ([a-z0-9_]+) \{$/gm)]
      .map((match) => match[1]!)
      .sort();

    expect(documented).toEqual(tables);
  });
});

function packageName(packageDir: string): string {
  return `@rubydogjp/openkk-${packageDir}`;
}

function moduleKind(packageDir: string): ModuleKind | null {
  if (packageDir === "driver" || packageDir === "engine") return "core";
  if (/^(?:frontend|backend)-[a-z]+$/.test(packageDir)) return "inbound";
  if (/^(?:client|server)-[a-z]+$/.test(packageDir)) return "runtime";
  if (/^[a-z]+(?:-[a-z]+)*-adapter$/.test(packageDir)) return "adapter";
  if (/^[a-z]+(?:-[a-z]+)*-shared$/.test(packageDir)) return "shared";
  if (/^bundle-[a-z]+$/.test(packageDir)) return "bundle";
  return null;
}

function isNextApp(packageDir: string): boolean {
  return fs.existsSync(
    path.join(packagesDir, packageDir, NEXT_APP_CONFIG_FILE),
  );
}

function moduleSide(packageDir: string): string | null {
  const kind = moduleKind(packageDir);
  if (kind === "adapter" || kind === "bundle") return null;
  if (kind === "shared") {
    return portOfShared(packageDir)!.definedBy === "engine"
      ? BACKEND_SIDE
      : FRONTEND_SIDE;
  }
  if (packageDir === "driver") return FRONTEND_SIDE;
  if (packageDir === "engine") return BACKEND_SIDE;
  return /^(?:frontend|client)-/.test(packageDir)
    ? FRONTEND_SIDE
    : BACKEND_SIDE;
}

function codeEntryKeys(packageJson: {
  exports: Record<string, unknown>;
}): string[] {
  return Object.entries(packageJson.exports)
    .filter(
      ([, target]) =>
        target != null && typeof target === "object" && "import" in target,
    )
    .map(([key]) => key);
}

function entrySource(packageDir: string, key: string): string {
  const record = packageRecords.find((item) => item.packageDir === packageDir)!;
  const target = record.packageJson.exports[key] as { import: string };
  const base = target.import
    .replace(/^\.\/dist\//, "src/")
    .replace(/\.js$/, "");
  const source = [".ts", ".tsx"]
    .map((extension) => path.join(record.dir, base + extension))
    .find((file) => fs.existsSync(file));
  if (source == null) {
    throw new Error(`no source for the entry point ${key} of ${packageDir}`);
  }
  return source;
}

function entryClosure(entryFile: string): string[] {
  const seen = new Set<string>([entryFile]);
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.shift()!;
    for (const specifier of relativeSpecifiers(file)) {
      const base = path
        .resolve(path.dirname(file), specifier)
        .replace(/\.js$/, "");
      const target = [".ts", ".tsx"]
        .map((extension) => base + extension)
        .find((candidate) => fs.existsSync(candidate));
      if (target == null || seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return [...seen];
}

function importedSides(packageDir: string, key: string): Set<string> {
  const sides = new Set<string>();
  for (const file of entryClosure(entrySource(packageDir, key))) {
    for (const specifier of openkkModuleSpecifiers(file)) {
      const match = /^@rubydogjp\/openkk-([a-z-]+)(\/[a-z/-]+)?$/.exec(
        specifier,
      );
      if (match == null) continue;
      const side = entrySide(
        match[1]!,
        match[2] == null ? "." : `.${match[2]}`,
      );
      if (side != null) sides.add(side);
    }
  }
  return sides;
}

function entrySide(packageDir: string, key: string): string | null {
  const own = moduleSide(packageDir);
  if (own != null) return own;
  const sides = [...importedSides(packageDir, key)];
  return sides.length === 1 ? sides[0]! : null;
}

function openkkModuleSpecifiers(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const out: string[] = [];
  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier != null &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      isOpenkkModuleSpecifier(node.moduleSpecifier.text)
    ) {
      out.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return out;
}

function moduleSpecifiers(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const out: string[] = [];
  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier != null &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      out.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] != null &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return out;
}

function relativeSpecifiers(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const out: string[] = [];
  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier != null &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text.startsWith(".")
    ) {
      out.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return out;
}

function readJson(file: string) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function findInternalImports(
  packageDir: string,
  productionOnly: boolean,
): Set<string> {
  const out = new Set<string>();
  for (const file of listFiles(packageDir)) {
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|css)$/.test(file)) continue;
    if (
      productionOnly &&
      (/\.test\.tsx?$/.test(file) || file.includes("/test-support/"))
    )
      continue;
    const text = fs.readFileSync(file, "utf8");
    function add(specifier: string): void {
      if (productionOnly && specifier.startsWith(".")) {
        const target = path.resolve(path.dirname(file), specifier);
        expect(
          target.startsWith(packageDir + path.sep),
          file + ": " + specifier,
        ).toBe(true);
      }
      const bare = specifier.match(
        /^(@rubydogjp\/openkk(?:-[a-z0-9-]+)?)(?:\/|$)/,
      )?.[1];
      if (bare != null) out.add(bare);
    }
    if (file.endsWith(".css")) {
      for (const match of text.matchAll(/@import\s+["']([^"']+)["']/g))
        add(match[1]!);
      continue;
    }
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node): void {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier != null &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        add(node.moduleSpecifier.text);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] != null &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        add(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  return out;
}

function exportedLegacyCodeNames(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const exported = (statement: ts.Statement) =>
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
  const fromOwnLegacyFolder = (statement: ts.ExportDeclaration) =>
    statement.moduleSpecifier != null &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    statement.moduleSpecifier.text.startsWith(".") &&
    statement.moduleSpecifier.text.split("/").includes(LEGACY_FOLDER);
  const legacyNamesOf = (statement: ts.ExportDeclaration): string[] => {
    if (statement.isTypeOnly || statement.exportClause == null) return [];
    const ownLegacy = fromOwnLegacyFolder(statement);
    if (ts.isNamespaceExport(statement.exportClause)) {
      const name = statement.exportClause.name.text;
      if (!ownLegacy) return LEGACY_CODE_NAME.test(name) ? [name] : [];
      return LEGACY_CODE_NAME.test(name) ? [] : [`* as ${name}`];
    }
    return statement.exportClause.elements
      .filter((element) => !element.isTypeOnly)
      .flatMap((element) => {
        const original = (element.propertyName ?? element.name).text;
        const name = element.name.text;
        if (ownLegacy) {
          return LEGACY_CODE_NAME.test(name) ? [] : [`${original} as ${name}`];
        }
        return [...new Set([name, original])].filter((candidate) =>
          LEGACY_CODE_NAME.test(candidate),
        );
      });
  };
  const legacyIdentifier = (expression: ts.Expression | undefined) =>
    expression != null &&
    ts.isIdentifier(expression) &&
    LEGACY_CODE_NAME.test(expression.text)
      ? expression.text
      : null;
  return ast.statements.flatMap((statement) => {
    if (ts.isExportDeclaration(statement)) return legacyNamesOf(statement);
    if (ts.isExportAssignment(statement)) {
      const name = legacyIdentifier(statement.expression);
      return name == null ? [] : [`default (${name})`];
    }
    if (!exported(statement)) return [];
    if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement)
    ) {
      const name = statement.name?.text ?? "";
      return LEGACY_CODE_NAME.test(name) ? [name] : [];
    }
    if (!ts.isVariableStatement(statement)) return [];
    return statement.declarationList.declarations.flatMap((declaration) => {
      const name = declaration.name.getText(ast);
      if (LEGACY_CODE_NAME.test(name)) return [name];
      const aliased = legacyIdentifier(declaration.initializer);
      return aliased == null ? [] : [`${aliased} as ${name}`];
    });
  });
}

function entrySourceFiles(
  dir: string,
  packageJson: { exports: Record<string, unknown> },
): string[] {
  return Object.values(packageJson.exports).flatMap((target) => {
    if (target == null || typeof target !== "object" || !("import" in target)) {
      return [];
    }
    const base = String(target.import)
      .replace(/^\.\/dist\//, "src/")
      .replace(/\.js$/, "");
    const source = [".ts", ".tsx"]
      .map((extension) => path.join(dir, base + extension))
      .find((file) => fs.existsSync(file));
    if (source == null) {
      throw new Error(
        `no source for the entry point ${String(target.import)} in ${dir}`,
      );
    }
    return [source];
  });
}

function exportStarStatements(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  return ast.statements.flatMap((statement) =>
    ts.isExportDeclaration(statement) &&
    statement.moduleSpecifier != null &&
    (statement.exportClause == null ||
      ts.isNamespaceExport(statement.exportClause))
      ? [statement.getText(ast)]
      : [],
  );
}

function isOpenkkModuleSpecifier(specifier: string): boolean {
  return [...packageNameToDir.keys()].some(
    (name) => specifier === name || specifier.startsWith(`${name}/`),
  );
}

function reExportedOpenkkModuleValues(file: string): string[] {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const importedFromOpenkkModules = new Map<string, string>();
  for (const statement of ast.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !isOpenkkModuleSpecifier(statement.moduleSpecifier.text)
    ) {
      continue;
    }
    const from = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause == null || clause.isTypeOnly) continue;
    if (clause.name != null)
      importedFromOpenkkModules.set(clause.name.text, from);
    const bindings = clause.namedBindings;
    if (bindings == null) continue;
    if (ts.isNamespaceImport(bindings)) {
      importedFromOpenkkModules.set(bindings.name.text, from);
      continue;
    }
    for (const element of bindings.elements) {
      if (!element.isTypeOnly)
        importedFromOpenkkModules.set(element.name.text, from);
    }
  }
  const handedOut = (name: string) => {
    const from = importedFromOpenkkModules.get(name);
    return from == null ? [] : [`${name} from ${from}`];
  };
  return ast.statements.flatMap((statement) => {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) return [];
      const clause = statement.exportClause;
      if (statement.moduleSpecifier == null) {
        if (clause == null || !ts.isNamedExports(clause)) return [];
        return clause.elements
          .filter((element) => !element.isTypeOnly)
          .flatMap((element) =>
            handedOut((element.propertyName ?? element.name).text),
          );
      }
      if (
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        !isOpenkkModuleSpecifier(statement.moduleSpecifier.text)
      ) {
        return [];
      }
      const from = statement.moduleSpecifier.text;
      if (clause == null || ts.isNamespaceExport(clause)) {
        return [`* from ${from}`];
      }
      return clause.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => `${element.name.text} from ${from}`);
    }
    if (ts.isExportAssignment(statement)) {
      return ts.isIdentifier(statement.expression)
        ? handedOut(statement.expression.text)
        : [];
    }
    if (
      !ts.isVariableStatement(statement) ||
      !(ts.getModifiers(statement) ?? []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      return [];
    }
    return statement.declarationList.declarations.flatMap((declaration) =>
      declaration.initializer != null &&
      ts.isIdentifier(declaration.initializer)
        ? handedOut(declaration.initializer.text)
        : [],
    );
  });
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === ".next" ||
      entry.name === "out" ||
      entry.name === "dist"
    )
      continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function exportedTypeNames(file: string): Set<string> {
  const text = fs.readFileSync(file, "utf8");
  return new Set(
    [...text.matchAll(/export type ([A-Za-z0-9_]+)/g)].map(
      (match) => match[1]!,
    ),
  );
}

const LEADING_UNION_PIPE = /([:=(<{,])\|/g;
const TRAILING_SEMICOLON = /;(\}|$)/g;
const TRAILING_COMMA = /,(\)|\}|>|\]|$)/g;

const CONTRACT_TYPES_THAT_DIFFER_ON_PURPOSE = ["FiscalPeriodApiArchiveStatus"];

function contractDeclarations(file: string): Map<string, string> {
  const ast = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const normalized = (text: string) =>
    text
      .replace(/\s+/g, "")
      .replace(LEADING_UNION_PIPE, "$1")
      .replace(TRAILING_SEMICOLON, "$1")
      .replace(TRAILING_COMMA, "$1");
  const declarations = new Map<string, string>();
  for (const statement of ast.statements) {
    const exported = (ts.getModifiers(statement as ts.HasModifiers) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (!exported) continue;
    if (ts.isTypeAliasDeclaration(statement)) {
      declarations.set(
        statement.name.text,
        normalized(
          `${statement.typeParameters?.map((parameter) => parameter.getText(ast)).join(",") ?? ""}=${statement.type.getText(ast)}`,
        ),
      );
    }
    if (ts.isInterfaceDeclaration(statement)) {
      declarations.set(
        statement.name.text,
        normalized(
          `${statement.typeParameters?.map((parameter) => parameter.getText(ast)).join(",") ?? ""}${statement.heritageClauses?.map((clause) => clause.getText(ast)).join(",") ?? ""}{${statement.members.map((member) => member.getText(ast)).join(";")}}`,
        ),
      );
    }
  }
  return declarations;
}

function endpointMetadata(file: string): Array<{
  key: string;
  method: string;
  path: string;
  successStatus: number;
}> {
  const text = fs.readFileSync(file, "utf8");
  return [
    ...text.matchAll(
      /([a-zA-Z0-9]+):\s*\{\s*method:\s*"([A-Z]+)",\s*path:\s*"([^"]+)",\s*successStatus:\s*([0-9]+),?\s*\}/g,
    ),
  ].map((match) => ({
    key: match[1]!,
    method: match[2]!,
    path: match[3]!,
    successStatus: Number(match[4]),
  }));
}
