import fs from "node:fs";
import { isBuiltin } from "node:module";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assembleNpmPackage,
  NPM_PACKAGE_NAME,
} from "../scripts/assemble-npm-package.mjs";
import {
  deprecationMessage,
  OLD_PACKAGE_NAMES,
} from "../scripts/deprecate-old-packages.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const consumerDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "openkk-npm-package-consumer-"),
);
const packageDir = path.join(consumerDir, "node_modules", NPM_PACKAGE_NAME);
const TYPES_A_CONSUMER_INSTALLS = [
  "@types/node",
  "@types/react",
  "@types/react-dom",
];
const IMPORT_SPECIFIERS = [
  /^\s*(?:import|export)\s[^;]*?\sfrom\s*["']([^"']+)["']/gm,
  /^\s*import\s*["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];
const TYPE_CHECK_TIMEOUT_MS = 120_000;
const NOT_JAVASCRIPT = /(?:\.css|\/package\.json)$/;
const MODULE_PACKAGE_PREFIX = "@rubydogjp/openkk-";

type AssembledPackageJson = {
  name: string;
  version: string;
  engines: Record<string, string>;
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  exports: Record<string, string | { types: string; import: string }>;
  bin: Record<string, string>;
  files: string[];
};

let assembled: AssembledPackageJson;

function publicEntries(): string[] {
  return Object.keys(assembled.exports).map(
    (key) => `${NPM_PACKAGE_NAME}${key.slice(1)}`,
  );
}

function filesUnder(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(entryPath) : [entryPath];
  });
}

function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

function linkFromRepository(name: string): void {
  const link = path.join(consumerDir, "node_modules", name);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.join(rootDir, "node_modules", name), link, "dir");
}

function declaredPackages(): string[] {
  return [
    ...Object.keys(assembled.dependencies),
    ...Object.keys(assembled.peerDependencies),
  ];
}

describe("the npm package @rubydogjp/openkk", () => {
  beforeAll(() => {
    assembled = assembleNpmPackage(packageDir)
      .packageJson as AssembledPackageJson;
    for (const name of [...declaredPackages(), ...TYPES_A_CONSUMER_INSTALLS]) {
      linkFromRepository(name);
    }
  });

  afterAll(() => {
    fs.rmSync(consumerDir, { recursive: true, force: true });
  });

  it("imports only Node.js built-ins, itself and the packages it declares", () => {
    const allowed = new Set([...declaredPackages(), NPM_PACKAGE_NAME]);
    const offenders = filesUnder(packageDir)
      .filter((file) => /\.(?:js|d\.ts)$/.test(file))
      .flatMap((file) =>
        IMPORT_SPECIFIERS.flatMap((pattern) => [
          ...fs.readFileSync(file, "utf8").matchAll(pattern),
        ])
          .map((match) => match[1]!)
          .filter(
            (specifier) =>
              !specifier.startsWith(".") &&
              !isBuiltin(specifier) &&
              !allowed.has(packageNameOf(specifier)),
          )
          .map(
            (specifier) => `${path.relative(packageDir, file)}: ${specifier}`,
          ),
      );

    expect(offenders).toEqual([]);
  });

  it("has an entry for every library module, under the module's name", () => {
    const libraryModules = fs
      .readdirSync(path.join(rootDir, "packages"))
      .filter(
        (module) =>
          !module.startsWith("bundle-") &&
          fs.existsSync(path.join(rootDir, "packages", module, "package.json")),
      )
      .sort();

    expect(
      Object.keys(assembled.exports)
        .filter(
          (key) => key.split("/").length === 2 && !NOT_JAVASCRIPT.test(key),
        )
        .map((key) => key.slice(2))
        .sort(),
    ).toEqual(libraryModules);
  });

  it("loads every JavaScript entry from Node.js by the package name", () => {
    const entries = publicEntries().filter(
      (entry) => !NOT_JAVASCRIPT.test(entry),
    );
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "for (const entry of process.argv.slice(1)) await import(entry);",
        ...entries,
      ],
      { cwd: consumerDir, encoding: "utf8" },
    );

    expect(result.status, result.stderr).toBe(0);
  });

  it("ships the notices of the third-party works it carries", () => {
    expect(assembled.files).toContain("THIRD_PARTY_NOTICES.md");
    expect(
      fs.readFileSync(path.join(packageDir, "THIRD_PARTY_NOTICES.md"), "utf8"),
    ).toBe(
      fs.readFileSync(path.join(rootDir, "THIRD_PARTY_NOTICES.md"), "utf8"),
    );
  });

  it("leaves out source maps and the comments that point to them", () => {
    const files = filesUnder(packageDir);

    expect(files.filter((file) => file.endsWith(".map"))).toEqual([]);
    expect(
      files.filter(
        (file) =>
          /\.(?:js|d\.ts)$/.test(file) &&
          fs.readFileSync(file, "utf8").includes("sourceMappingURL"),
      ),
    ).toEqual([]);
  });

  it("leaves no reference to the modules' own package names", () => {
    const offenders = filesUnder(packageDir).filter(
      (file) =>
        /\.(?:js|d\.ts)$/.test(file) &&
        fs.readFileSync(file, "utf8").includes(MODULE_PACKAGE_PREFIX),
    );

    expect(offenders).toEqual([]);
  });

  it(
    "gives TypeScript the types of every entry",
    () => {
      const typed = Object.entries(assembled.exports)
        .filter(([, target]) => typeof target === "object")
        .map(([key]) => `${NPM_PACKAGE_NAME}${key.slice(1)}`);
      fs.writeFileSync(
        path.join(consumerDir, "consumer.ts"),
        typed
          .map((entry, index) => `import * as entry${index} from "${entry}";`)
          .concat(
            `export const entries = [${typed.map((_, index) => `entry${index}`).join(", ")}];`,
          )
          .join("\n"),
      );
      fs.writeFileSync(
        path.join(consumerDir, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            target: "ES2022",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            noEmit: true,
            jsx: "react-jsx",
            lib: ["ES2023", "DOM", "DOM.Iterable", "WebWorker.ImportScripts"],
            types: ["node"],
          },
          files: ["consumer.ts"],
        }),
      );
      fs.writeFileSync(
        path.join(consumerDir, "package.json"),
        JSON.stringify({ type: "module", private: true }),
      );
      const result = spawnSync(
        process.execPath,
        [
          path.join(rootDir, "node_modules", "typescript", "bin", "tsc"),
          "-p",
          "tsconfig.json",
        ],
        { cwd: consumerDir, encoding: "utf8" },
      );

      expect(result.status, result.stdout + result.stderr).toBe(0);
    },
    TYPE_CHECK_TIMEOUT_MS,
  );

  it("asks for the Node.js the command runs on", () => {
    const rootPackage = JSON.parse(
      fs.readFileSync(path.join(rootDir, "package.json"), "utf8"),
    ) as { engines: Record<string, string> };

    expect(assembled.engines).toEqual(rootPackage.engines);
  });

  it("runs the openkk command from its bin", () => {
    const result = spawnSync(
      process.execPath,
      [path.join(packageDir, assembled.bin.openkk!), "--version"],
      { cwd: consumerDir, encoding: "utf8" },
    );

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(assembled.version);
  });

  it("leaves npm nothing to correct in its package.json when it is published", () => {
    const fixDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "openkk-npm-package-fix-"),
    );
    try {
      fs.copyFileSync(
        path.join(packageDir, "package.json"),
        path.join(fixDir, "package.json"),
      );
      const result = spawnSync("npm", ["pkg", "fix"], {
        cwd: fixDir,
        encoding: "utf8",
      });

      expect(result.status, result.stderr).toBe(0);
      expect(
        JSON.parse(fs.readFileSync(path.join(fixDir, "package.json"), "utf8")),
      ).toEqual(assembled);
    } finally {
      fs.rmSync(fixDir, { recursive: true, force: true });
    }
  });

  it("points each of the 18 names published until 26.3.1 to entries this package has", () => {
    expect(OLD_PACKAGE_NAMES).toHaveLength(18);
    for (const oldName of OLD_PACKAGE_NAMES) {
      const pointed = [
        ...deprecationMessage(
          oldName.replace(MODULE_PACKAGE_PREFIX, ""),
        ).matchAll(/@rubydogjp\/openkk\/([a-z-]+)/g),
      ].map((match) => `./${match[1]}`);
      expect(pointed.length).toBeGreaterThan(0);
      for (const entry of pointed) {
        expect(Object.keys(assembled.exports)).toContain(entry);
      }
    }
  });
});
