import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { repositoryOf } from "../scripts/setup-trusted-publishing.mjs";

const SETUP_SCRIPT = path.resolve(
  import.meta.dirname,
  "../scripts/setup-trusted-publishing.mjs",
);
const RUN_TIMEOUT_MS = 30_000;

const LISTED_ID = "3af6bcc8-62ce-4bbb-a1be-151919e04404";
const LIST_OUTPUT = `type: github
id: ${LISTED_ID}
file: release.yml
repository: rubydogjp/openkk
permissions: publish, stage publish
`;
const CREATE_CALL = [
  "trust",
  "github",
  "@rubydogjp/openkk",
  "--file",
  "release.yml",
  "--repo",
  "rubydogjp/openkk",
  "--allow-publish",
  "--yes",
];

function fakeNpm(): {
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
  process.stdout.write(${JSON.stringify(LIST_OUTPUT)});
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

function runSetup(
  binDirectory: string,
  options: ReadonlyArray<string>,
  answer: string,
) {
  return spawnSync(process.execPath, [SETUP_SCRIPT, ...options], {
    encoding: "utf8",
    input: answer,
    env: {
      ...process.env,
      PATH: `${binDirectory}${path.delimiter}${process.env.PATH}`,
    },
  });
}

describe("setting up trusted publishing", () => {
  it("takes owner/repo from the repository url of package.json", () => {
    expect(
      repositoryOf({
        repository: { url: "git+https://github.com/rubydogjp/openkk.git" },
      }),
    ).toBe("rubydogjp/openkk");
    expect(repositoryOf({ repository: null })).toBeNull();
  });

  it(
    "with --recreate, shows the publishers and revokes the one whose id is given before setting it again",
    () => {
      const { binDirectory, callsFile } = fakeNpm();
      const result = runSetup(binDirectory, ["--recreate"], `${LISTED_ID}\n`);
      expect(result.status, result.stderr).toBe(0);
      expect(callsIn(callsFile)).toEqual([
        ["trust", "list", "@rubydogjp/openkk"],
        ["trust", "revoke", "@rubydogjp/openkk", `--id=${LISTED_ID}`],
        CREATE_CALL,
      ]);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    "with --recreate and no id given, sets the publisher without revoking",
    () => {
      const { binDirectory, callsFile } = fakeNpm();
      const result = runSetup(binDirectory, ["--recreate"], "\n");
      expect(result.status, result.stderr).toBe(0);
      expect(callsIn(callsFile)).toEqual([
        ["trust", "list", "@rubydogjp/openkk"],
        CREATE_CALL,
      ]);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    "without --recreate, sets the publisher without listing or revoking",
    () => {
      const { binDirectory, callsFile } = fakeNpm();
      const result = runSetup(binDirectory, [], "");
      expect(result.status, result.stderr).toBe(0);
      expect(callsIn(callsFile)).toEqual([CREATE_CALL]);
    },
    RUN_TIMEOUT_MS,
  );
});
