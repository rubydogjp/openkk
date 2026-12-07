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

export const CLI_COMMAND_USAGE = `コマンド:
  init                                   帳簿ファイルを作る
  periods list                           会計期間の一覧
  periods show <id>                      会計期間の詳細
  periods create --name <名称> --start <YYYY-MM-DD> --end <YYYY-MM-DD>
                                         会計期間を作る
  periods update <id> [--name <名称>] [--start <YYYY-MM-DD>] [--end <YYYY-MM-DD>] [--yes]
                                         開始する前の会計期間の名前と日付を直す
  periods delete <id> --yes              会計期間を消す (戻せない)
  periods start <id>                     会計期間を開始する
  periods receive <id>                   本締め後の書類を受け取った印を付ける
  periods next <id> [--name] [--start] [--end]
                                         期末のBSと固定資産を引き継いで次の期間を作る
  periods next <id> --out <file.openkk> [--name] [--start] [--end]
                                         次の期間を新しい帳簿ファイルに作る
                                         (元の期間が本締めと書類の受け取りを終えていれば引き継ぐ)
  periods export <id> [--out <file.openkk>]
                                         会計期間を 1 冊の帳簿ファイルにバックアップする (中身はその期間だけ)
  opening show <期間id>                  期首のBS
  opening set <期間id> [<行>=<金額> ...] [--yes]
                                         期首のBSを保存する (例: 現金=100000 元入金=100000。
                                         行の名前は期首のBSの画面と同じ。両側にある行は 資産:行=金額 か
                                         負債・純資産:行=金額 と側を付ける。行を書かなければ空の期首のBSにする。
                                         今ある期首のBSを置き換えるときは --yes が要る)
                                         元入金がマイナスなら 元入金=-100000 (△100000 でもよい)
  opening carry <期間id> --from <file.openkk> [--from-period <id>] [--items bs,fixed-assets] [--yes]
                                         別の帳簿ファイルの期間から引き継ぐ (既定は期首のBSと固定資産。
                                         この期間より前に買った固定資産がもうあるときは、既定では固定資産を
                                         引き継がない。--items bs,fixed-assets で今の物を消して入れ替える。
                                         今ある期首のBSや固定資産を入れ替えるときは --yes が要る)
  entries list <期間id>                  仕訳の一覧
  entries add <期間id> --date <YYYY-MM-DD> --debit <科目> --credit <科目> --amount <金額>
          --description <摘要> [--business-rate <0〜100、小数は 2 桁まで>]
                                         借方・貸方 1 組の仕訳を追加する
  entries import <期間id> <file.csv> [--format csv] [--yes]
                                         CSV で仕訳を上書きする (仕訳番号で突き合わせ、ファイルにない仕訳は消す。
                                         --yes がなければ違いだけ出す。仕訳番号の列がなければ追加だけで、これも --yes が要る)
  entries import <期間id> <file.json> [--format json] [--yes]
                                         JSON や以前の形式の CSV の仕訳を追加する (非推奨。今ある仕訳番号の仕訳は飛ばす。
                                         重なっていそうな行や一覧にない区分があるときは --yes が要る)
                                         --format がなければファイルの拡張子で見分ける
  entries export <期間id> [--format csv|json] [--out <file>]
                                         仕訳を書き出す (既定は CSV を標準出力へ)
  report <期間id> <journal|ledger|fs|details> [--out <file.html>]
                                         仕訳帳・総勘定元帳・財務諸表・決算書の内訳を HTML で出す
                                         (本締め前は減価償却などの自動仕訳を含む仮の帳票)
  closing pre <期間id> [--yes]           仮締め (期間が終わる前は --yes が要る)
  closing cancel <期間id>                仮締めを取り消す
  closing final <期間id> --yes           本締め (取り消せない)
  archive import <file.zip>              以前の圧縮済みファイル (zip) を新しい会計期間として取り込む`;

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
