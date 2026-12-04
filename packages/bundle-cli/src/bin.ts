#!/usr/bin/env node
import { runOpenkkCli } from "./openkk-cli.js";

const READER_CLOSED_THE_PIPE = "EPIPE";

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === READER_CLOSED_THE_PIPE) process.exit(process.exitCode);
  throw error;
});

process.exitCode = await runOpenkkCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stdoutIsTerminal: process.stdout.isTTY === true,
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  env: (name) => process.env[name] ?? null,
  now: () => new Date(),
});
