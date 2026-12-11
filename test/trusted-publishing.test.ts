import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  publisherIdsToRecreate,
  repositoryOf,
  trustedPublishersIn,
  WORKFLOW_FILE,
} from "../scripts/setup-trusted-publishing.mjs";

const SETUP_SCRIPT = path.resolve(
  import.meta.dirname,
  "../scripts/setup-trusted-publishing.mjs",
);
const RUN_TIMEOUT_MS = 30_000;

const LISTED = [
  {
    id: "3af6bcc8-62ce-4bbb-a1be-151919e04404",
    type: "github",
    file: "release.yml",
    repository: "rubydogjp/openkk",
    permissions: ["createPackage", "createStagedPackage"],
  },
  {
    id: "9d1e0c55-0000-4000-8000-000000000001",
    type: "github",
    file: "other.yml",
    repository: "rubydogjp/openkk",
  },
  {
    id: "9d1e0c55-0000-4000-8000-000000000002",
    type: "gitlab",
    file: "release.yml",
    repository: "rubydogjp/openkk",
  },
];

function listOutput(publishers: ReadonlyArray<object>): string {
  return publishers
    .map((publisher) => JSON.stringify(publisher, null, 2))
    .join("\n");
}

function fakeNpm(listed: ReadonlyArray<object>): {
  binDirectory: string;
  callsFile: string;
} {
  const binDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-npm-"));
  const callsFile = path.join(binDirectory, "calls.jsonl");
  const npmPath = path.join(binDirectory, "npm");
  fs.writeFileSync(
    npmPath,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(args) + "\\n");
if (args[0] === "trust" && args[1] === "list") {
  process.stdout.write(${JSON.stringify(listOutput(listed))} + "\\n");
}
`,
  );
  fs.chmodSync(npmPath, 0o755);
  return { binDirectory, callsFile };
}

function callsIn(callsFile: string): string[][] {
  return fs
    .readFileSync(callsFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as string[]);
}

describe("setting up trusted publishing", () => {
  it("reads every publisher that npm trust list --json prints one after another", () => {
    expect(trustedPublishersIn(listOutput(LISTED))).toEqual(LISTED);
    expect(trustedPublishersIn("")).toEqual([]);
  });

  it("reads a publisher whose values hold braces and quotes", () => {
    const tricky = { id: "a", type: "github", file: 'x"}{.yml' };
    expect(trustedPublishersIn(listOutput([tricky, LISTED[0]!]))).toEqual([
      tricky,
      LISTED[0],
    ]);
  });

  it("recreates only the GitHub publisher of this repository and workflow", () => {
    expect(
      publisherIdsToRecreate(LISTED, "rubydogjp/openkk", WORKFLOW_FILE),
    ).toEqual(["3af6bcc8-62ce-4bbb-a1be-151919e04404"]);
    expect(
      publisherIdsToRecreate(LISTED, "someone/else", WORKFLOW_FILE),
    ).toEqual([]);
  });

  it("takes owner/repo from the repository url of package.json", () => {
    expect(
      repositoryOf({
        repository: { url: "git+https://github.com/rubydogjp/openkk.git" },
      }),
    ).toBe("rubydogjp/openkk");
    expect(repositoryOf({ repository: null })).toBeNull();
  });

  it(
    "with --recreate, revokes the publisher of the release workflow before setting it again",
    () => {
      const { binDirectory, callsFile } = fakeNpm(LISTED);
      const result = spawnSync(process.execPath, [SETUP_SCRIPT, "--recreate"], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${binDirectory}${path.delimiter}${process.env.PATH}`,
        },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(callsIn(callsFile)).toEqual([
        ["trust", "list", "@rubydogjp/openkk", "--json"],
        [
          "trust",
          "revoke",
          "@rubydogjp/openkk",
          "--id=3af6bcc8-62ce-4bbb-a1be-151919e04404",
        ],
        [
          "trust",
          "github",
          "@rubydogjp/openkk",
          "--file",
          "release.yml",
          "--repo",
          "rubydogjp/openkk",
          "--allow-publish",
          "--yes",
        ],
      ]);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    "without --recreate, sets the publisher without listing or revoking",
    () => {
      const { binDirectory, callsFile } = fakeNpm(LISTED);
      const result = spawnSync(process.execPath, [SETUP_SCRIPT], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${binDirectory}${path.delimiter}${process.env.PATH}`,
        },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(callsIn(callsFile).map((call) => call.slice(0, 2))).toEqual([
        ["trust", "github"],
      ]);
    },
    RUN_TIMEOUT_MS,
  );
});
