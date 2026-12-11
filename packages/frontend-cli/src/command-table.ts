import { CliUsageError, cliRefusal, type CliOutput } from "./cli-output.js";
import { assertCliCommandShape } from "./command-shapes.js";
import type {
  CliBooks,
  CliCommandContext,
  CliFiles,
  CliOptions,
} from "./command-context.js";
import { runLegacyArchiveCommand } from "./legacy/legacy-archive.js";
import { runClosingCommand } from "./commands/closing.js";
import { runEntriesCommand } from "./commands/entries.js";
import { runFixedAssetsCommand } from "./commands/fixed-assets.js";
import { runOpeningCommand } from "./commands/opening.js";
import { runPeriodsCommand } from "./commands/periods.js";
import { runReportCommand } from "./commands/report.js";

export const CLI_COMMAND_NAME = "openkk";
const INIT_COMMAND = "init";

const COMMANDS = new Map<string, (context: CliCommandContext) => Promise<void>>(
  [
    ["periods", runPeriodsCommand],
    ["opening", runOpeningCommand],
    ["entries", runEntriesCommand],
    ["fixed-assets", runFixedAssetsCommand],
    ["closing", runClosingCommand],
    ["report", runReportCommand],
    ["archive", runLegacyArchiveCommand],
  ],
);

const READ_ONLY_COMMANDS = new Set([
  "periods list",
  "periods show",
  "opening show",
  "entries list",
  "entries export",
  "fixed-assets list",
  "report",
]);

export function cliCommandName(command: string, args: string[]): string {
  const [subcommand] = args;
  return command === "report" || command === INIT_COMMAND || subcommand == null
    ? command
    : `${command} ${subcommand}`;
}

const COMMANDS_THAT_ONLY_READ_THE_BOOK = new Set([
  ...READ_ONLY_COMMANDS,
  "periods export",
]);

function onlyReadsTheBook(invocation: CliInvocation): boolean {
  const name = cliCommandName(invocation.command, invocation.args);
  return (
    COMMANDS_THAT_ONLY_READ_THE_BOOK.has(name) ||
    (name === "periods next" && invocation.options.out != null)
  );
}

export function isReadOnlyCliCommand(command: string, args: string[]): boolean {
  return READ_ONLY_COMMANDS.has(cliCommandName(command, args));
}

export const CLI_COMMAND_OPTION_USAGE = `  --json          結果を JSON で出す
  --yes           確認が要る操作をそのまま実行する`;

export type CliInvocation = {
  command: string;
  args: string[];
  options: CliOptions;
};

export type CliEnvironment = {
  bookPath: string;
  userOption: string | null;
  output: CliOutput;
  files: CliFiles;
  books: CliBooks;
  today(): Date;
};

export async function runCliCommand(
  invocation: CliInvocation,
  environment: CliEnvironment,
): Promise<void> {
  const { bookPath, output, files, books } = environment;
  assertCliCommandShape(
    invocation.command,
    invocation.args,
    invocation.options,
  );
  if (invocation.command === INIT_COMMAND) {
    const existed = files.exists(bookPath);
    try {
      (await books.open(bookPath, "create")).close();
    } catch (error) {
      if (!existed && files.exists(bookPath) && files.size(bookPath) === 0) {
        files.removeBook(bookPath);
      }
      throw error;
    }
    output.line(
      existed
        ? `帳簿ファイルは作成済みです: ${bookPath}`
        : `帳簿ファイルを作りました: ${bookPath}`,
    );
    return;
  }
  const runCommand = COMMANDS.get(invocation.command);
  if (runCommand == null) {
    throw new CliUsageError(`${invocation.command} というコマンドはありません`);
  }
  if (!files.exists(bookPath)) {
    throw cliRefusal(
      `帳簿ファイルがありません: ${bookPath}。先に ${CLI_COMMAND_NAME} ${INIT_COMMAND} で作ってください。`,
    );
  }
  const book = await books.open(
    bookPath,
    onlyReadsTheBook(invocation) ? "read" : "write",
  );
  const run = () =>
    runCommand({
      backend: book.backend,
      bookPath,
      userOption: environment.userOption,
      output,
      files,
      books,
      args: invocation.args,
      options: invocation.options,
      copyFiscalPeriodInto: (fiscalPeriodId, targetPath) =>
        book.copyFiscalPeriodInto(fiscalPeriodId, targetPath),
      today: environment.today,
    });
  try {
    await (onlyReadsTheBook(invocation) ? book.readAtOneMoment(run) : run());
  } finally {
    book.close();
  }
}
