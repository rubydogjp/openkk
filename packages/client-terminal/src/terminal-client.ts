import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { AppError } from "@rubydogjp/openkk-driver";
import {
  CLI_COMMAND_OPTION_USAGE,
  CLI_FLAG_OPTIONS,
  CLI_STRING_OPTIONS,
  CliRefusal,
  CliUsageError,
  cliCommandHelp,
  cliOverviewHelp,
  createCliOutput,
  inCommandWording,
  isReadOnlyCliCommand,
  printableTerminalLine,
  readCliOptions,
  runCliCommand,
  type CliBook,
  type CliBookAccess,
  type CliFiles,
  type CliOutput,
} from "@rubydogjp/openkk-frontend-cli";

const EXIT_OK = 0;
const EXIT_FAILURE = 1;
const EXIT_USAGE = 2;
const HELP_COMMAND = "help";
const INTERNAL_FAILURE_STATUS = 500;
const INTERNAL_FAILURE_ADVICE =
  "帳簿ファイルのコピーを取ってから、もう一度試してください。";

function internalFailureMessage(cause: unknown): string {
  const causeText =
    cause instanceof Error
      ? cause.message.trim()
      : typeof cause === "string"
        ? cause.trim()
        : "";
  return causeText === ""
    ? `帳簿の処理中に思わぬエラーが起きました。${INTERNAL_FAILURE_ADVICE}`
    : `帳簿の処理中に思わぬエラーが起きました (${causeText})。${INTERNAL_FAILURE_ADVICE}`;
}
const FILE_ERROR_MESSAGES = new Map<string, string>([
  ["ENOENT", "ファイルがありません"],
  ["EEXIST", "すでにファイルがあります"],
  ["EACCES", "ファイルを読み書きする権限がありません"],
  ["EPERM", "ファイルを読み書きする権限がありません"],
  ["EISDIR", "ファイルではなくフォルダが指定されています"],
  ["ENOTDIR", "パスの途中にフォルダでないファイルがあります"],
  ["ENAMETOOLONG", "ファイルの名前かパスが長すぎます"],
  ["ELOOP", "シンボリックリンクをたどれません"],
  ["EROFS", "読み取り専用の場所なので書き込めません"],
  ["ENOSPC", "ディスクの空きが足りません"],
]);
const WRITE_ONLY_NEW_FILE = { flag: "wx" } as const;

class MissingFolderError extends Error {
  readonly folder: string;

  constructor(folder: string) {
    super(`folder does not exist: ${folder}`);
    this.name = "MissingFolderError";
    this.folder = folder;
  }
}

function writeNewFile(filePath: string, data: string): void {
  let descriptor: number;
  try {
    descriptor = fs.openSync(filePath, WRITE_ONLY_NEW_FILE.flag);
  } catch (error) {
    const folder = path.dirname(filePath);
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT" &&
      !fs.existsSync(folder)
    ) {
      throw new MissingFolderError(folder);
    }
    throw error;
  }
  try {
    fs.writeFileSync(descriptor, data);
  } catch (error) {
    fs.closeSync(descriptor);
    fs.rmSync(filePath, { force: true });
    throw error;
  }
  fs.closeSync(descriptor);
}

export type TerminalIo = {
  stdout(text: string): void;
  stdoutIsTerminal: boolean;
  stderr(text: string): void;
  cwd: string;
  env(name: string): string | null;
  now(): Date;
};

export type TerminalProduct = {
  title: string;
  version: string;
  defaultBookFile: string;
  bookFileEnv: string;
  defaultUserId: string;
  openBook(
    filePath: string,
    userId: string,
    access: CliBookAccess,
    reportUnexpectedFailure: (error: unknown) => void,
  ): Promise<CliBook>;
};

export async function runTerminalClient(
  argv: readonly string[],
  io: TerminalIo,
  product: TerminalProduct,
): Promise<number> {
  const output = createCliOutput(io.stdout, io.stdoutIsTerminal);
  let unexpectedBackendFailure: unknown = null;
  try {
    return await dispatch(argv, io, output, product, (error) => {
      unexpectedBackendFailure = error;
    });
  } catch (error) {
    if (error instanceof CliUsageError) {
      io.stderr(
        `${printableTerminalLine(error.message)}\n\n${usage(product, helpTopicOf(argv))}\n`,
      );
      return EXIT_USAGE;
    }
    io.stderr(
      `エラー: ${printableTerminalLine(failureMessage(error, unexpectedBackendFailure))}\n`,
    );
    if (error instanceof CliRefusal) {
      for (const detail of error.detailLines) {
        io.stderr(`  ${printableTerminalLine(detail)}\n`);
      }
    }
    return EXIT_FAILURE;
  }
}

function failureMessage(
  error: unknown,
  unexpectedBackendFailure: unknown,
): string {
  if (error instanceof MissingFolderError) {
    return `フォルダがありません: ${error.folder}`;
  }
  const fileProblem = describeFileError(error);
  if (fileProblem != null) return fileProblem;
  const appError = AppError.from(error, {
    fallbackUserMessage: null,
    fallbackDeveloperMessage: "cli: command failed",
    statusCode: null,
  });
  if (
    appError.statusCode == null
      ? !isAppErrorShaped(error)
      : appError.statusCode >= INTERNAL_FAILURE_STATUS
  ) {
    return internalFailureMessage(
      isAppErrorShaped(error) ? unexpectedBackendFailure : error,
    );
  }
  return inCommandWording(appError.messageForUser);
}

function isAppErrorShaped(error: unknown): boolean {
  return (
    error instanceof AppError ||
    (error != null &&
      typeof error === "object" &&
      "messageForUser" in error &&
      typeof error.messageForUser === "string")
  );
}

function describeFileError(error: unknown): string | null {
  if (!(error instanceof Error) || !("code" in error)) return null;
  const message =
    typeof error.code === "string" ? FILE_ERROR_MESSAGES.get(error.code) : null;
  if (message == null) return null;
  return "path" in error && typeof error.path === "string"
    ? `${message}: ${error.path}`
    : message;
}

function helpTopicOf(argv: readonly string[]): string | null {
  try {
    const [command, topic] = parseTerminalArgs(argv).positionals;
    return (command === HELP_COMMAND ? topic : command) ?? null;
  } catch {
    return null;
  }
}

function usage(product: TerminalProduct, topic: string | null): string {
  return `${product.title}

${(topic == null ? null : cliCommandHelp(topic)) ?? cliOverviewHelp()}

オプション:
  --file <path>   帳簿ファイル (既定: 環境変数 ${product.bookFileEnv}、なければ ./${product.defaultBookFile})
  --user <id>     データの持ち主 (既定: ${product.defaultUserId}。無印版で開くファイルには付けない)
${CLI_COMMAND_OPTION_USAGE}
  --help          この説明を出す
  --version       版を出す`;
}

async function dispatch(
  argv: readonly string[],
  io: TerminalIo,
  output: CliOutput,
  product: TerminalProduct,
  reportUnexpectedFailure: (error: unknown) => void,
): Promise<number> {
  const { values, positionals } = parseTerminalArgs(argv);
  if (values.version === true) {
    output.line(product.version);
    return EXIT_OK;
  }
  const [command, ...args] = positionals;
  if (values.help === true || command == null || command === HELP_COMMAND) {
    const topic =
      command === HELP_COMMAND ? (args[0] ?? null) : (command ?? null);
    if (topic != null && cliCommandHelp(topic) == null) {
      throw new CliUsageError(`${topic} というコマンドはありません`);
    }
    output.lines(usage(product, topic).split("\n"));
    return EXIT_OK;
  }
  const textValue = (name: string): string | null => {
    const value = values[name];
    return typeof value === "string" ? value : null;
  };
  const userId = textValue("user") ?? product.defaultUserId;
  if (userId.trim() === "") {
    throw new CliUsageError("--user には空でない ID を入れてください");
  }
  if (
    userId !== product.defaultUserId &&
    !isReadOnlyCliCommand(command, args)
  ) {
    io.stderr(
      `注意: --user ${printableTerminalLine(userId)} で書いた期間は、無印版で開くと見えません\n`,
    );
  }
  const bookFile =
    textValue("file") ?? io.env(product.bookFileEnv) ?? product.defaultBookFile;
  if (bookFile.trim() === "") {
    throw new CliUsageError(
      `--file と ${product.bookFileEnv} には空でない帳簿ファイルのパスを入れてください`,
    );
  }
  const bookPath = path.resolve(io.cwd, bookFile);
  if (fs.existsSync(bookPath) && fs.statSync(bookPath).isDirectory()) {
    throw new CliUsageError(
      `帳簿ファイルの場所にフォルダが指定されています: ${printableTerminalLine(bookPath)}`,
    );
  }
  const files: CliFiles = {
    resolve: (target) => path.resolve(io.cwd, target),
    exists: (filePath) => fs.existsSync(filePath),
    isFolder: (filePath) =>
      fs.existsSync(filePath) && fs.statSync(filePath).isDirectory(),
    size: (filePath) => fs.statSync(filePath).size,
    readBytes: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
    writeText: (filePath, text) => writeNewFile(filePath, text),
    claimNewFile: (filePath) => writeNewFile(filePath, ""),
    rename: (fromPath, toPath) => fs.renameSync(fromPath, toPath),
    removeBook: (filePath) => removeBookFiles(filePath),
    removeIfInterrupted: (filePath) => removeIfInterrupted(filePath),
  };
  await runCliCommand(
    {
      command,
      args,
      options: readCliOptions(textValue, (name) => values[name] === true),
    },
    {
      bookPath,
      userOption: textValue("user"),
      output,
      files,
      books: {
        open: (filePath, access) =>
          product.openBook(filePath, userId, access, reportUnexpectedFailure),
      },
      today: () => io.now(),
    },
  );
  return EXIT_OK;
}

const SIGNALS_THAT_STOP_A_COMMAND = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const EXIT_CODE_BASE_OF_A_SIGNAL = 128;
const SQLITE_JOURNAL_SUFFIX = "-journal";
const filesToRemoveIfInterrupted = new Set<string>();

function emptyFileALinkPointsTo(filePath: string): string | null {
  try {
    if (!fs.lstatSync(filePath).isSymbolicLink()) return null;
    const target = fs.realpathSync(filePath);
    return fs.statSync(target).size === 0 ? target : null;
  } catch {
    return null;
  }
}

function removeBookFiles(filePath: string): void {
  const bookPath = emptyFileALinkPointsTo(filePath) ?? filePath;
  fs.rmSync(bookPath, { force: true });
  fs.rmSync(`${bookPath}${SQLITE_JOURNAL_SUFFIX}`, { force: true });
}

function removeFilesAndExit(signal: NodeJS.Signals): void {
  for (const filePath of filesToRemoveIfInterrupted) {
    removeBookFiles(filePath);
  }
  process.exit(EXIT_CODE_BASE_OF_A_SIGNAL + os.constants.signals[signal]);
}

let listeningForSignals = false;

function stopListeningForSignalsOnceTheyArrived(): void {
  setImmediate(() => {
    setImmediate(() => {
      if (filesToRemoveIfInterrupted.size > 0 || !listeningForSignals) return;
      listeningForSignals = false;
      for (const signal of SIGNALS_THAT_STOP_A_COMMAND) {
        process.off(signal, removeFilesAndExit);
      }
    });
  });
}

function removeIfInterrupted(filePath: string): () => void {
  if (!listeningForSignals) {
    listeningForSignals = true;
    for (const signal of SIGNALS_THAT_STOP_A_COMMAND) {
      process.once(signal, removeFilesAndExit);
    }
  }
  filesToRemoveIfInterrupted.add(filePath);
  return () => {
    filesToRemoveIfInterrupted.delete(filePath);
    if (filesToRemoveIfInterrupted.size === 0) {
      stopListeningForSignalsOnceTheyArrived();
    }
  };
}

type TerminalArgs = {
  values: Record<string, string | boolean>;
  positionals: string[];
};

function parseTerminalArgs(argv: readonly string[]): TerminalArgs {
  const text = { type: "string" } as const;
  const flag = { type: "boolean" } as const;
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        file: text,
        user: text,
        ...Object.fromEntries(CLI_STRING_OPTIONS.map((name) => [name, text])),
        ...Object.fromEntries(CLI_FLAG_OPTIONS.map((name) => [name, flag])),
        help: { type: "boolean", short: "h" },
        version: flag,
      },
    });
  } catch (error) {
    throw new CliUsageError(argumentProblemMessage(error));
  }
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) {
      throw new CliUsageError(
        `--${token.name} が 2 回あります。1 回にしてください。`,
      );
    }
    seen.add(token.name);
  }
  return { values: parsed.values, positionals: parsed.positionals };
}

function argumentProblemMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  const option = /'(-{1,2}[^' ]+)/.exec(message)?.[1] ?? null;
  if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    return `${option ?? ""} というオプションはありません`;
  }
  if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && option != null) {
    if (message.includes("ambiguous")) {
      return `${option} の値が - で始まるときは ${option}=-割引 のように = でつないで書いてください`;
    }
    if (message.includes("does not take an argument")) {
      return `${option} には値を付けません`;
    }
    return `${option} のあとに値を書いてください`;
  }
  return "引数を読めませんでした";
}
