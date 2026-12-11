import { CLI_COMMAND_NAME } from "./command-table.js";

export type CliCommandHelp = {
  command: string;
  summary: string;
  usage: string;
};

export const CLI_COMMAND_HELP: readonly CliCommandHelp[] = [
  {
    command: "init",
    summary: "帳簿ファイルを作る",
    usage: `  init                                   帳簿ファイルを作る`,
  },
  {
    command: "periods",
    summary: "会計期間を作る・開始する・次の期間へ進む・バックアップする",
    usage: `  periods list                           会計期間の一覧
  periods show <id>                      会計期間の詳細
  periods create --name <名称> --start <YYYY-MM-DD> --end <YYYY-MM-DD>
                                         会計期間を作る
  periods update <id> [--name <名称>] [--start <YYYY-MM-DD>] [--end <YYYY-MM-DD>] [--yes]
                                         開始する前の会計期間の名前と日付を直す
  periods delete <id> --yes              会計期間を消す (戻せない)
  periods start <id>                     会計期間を開始する
  periods receive <id>                   本締め後の書類を受け取った印を付ける
  periods next <id> [--name] [--start] [--end] [--reversals <仕訳番号,...|all>]
                                         期末のBSと固定資産を引き継いで次の期間を作る
                                         (再振替の候補の仕訳は仕訳番号と一緒に出す。--reversals で選んだものを再振替にする)
  periods next <id> --out <file.openkk> [--name] [--start] [--end] [--reversals <仕訳番号,...|all>]
                                         次の期間を新しい帳簿ファイルに作る
                                         (元の期間が本締めと書類の受け取りを終えていれば引き継ぐ)
  periods export <id> [--out <file.openkk>]
                                         会計期間を 1 冊の帳簿ファイルにバックアップする (中身はその期間だけ)`,
  },
  {
    command: "opening",
    summary: "期首のBSを見る・入れる・前の期間から引き継ぎ直す",
    usage: `  opening show <期間id>                  期首のBS
  opening set <期間id> [<行>=<金額> ...] [--yes]
                                         期首のBSを保存する (例: 現金=100000 元入金=100000。
                                         行の名前は期首のBSの画面と同じ。両側にある行は 資産:行=金額 か
                                         負債・純資産:行=金額 と側を付ける。行を書かなければ空の期首のBSにする。
                                         今ある期首のBSを置き換えるときは --yes が要る)
                                         元入金がマイナスなら 元入金=-100000 (△100000 でもよい)
  opening carry <期間id> [--from <file.openkk>] [--from-period <id>] [--items bs,reversals,fixed-assets]
          [--reversals <仕訳番号,...|all|none>] [--yes]
                                         前の期間から引き継ぎ直す (--from がなければ同じ帳簿のすぐ前の期間から、
                                         あれば別の帳簿ファイルの期間から。既定は期首のBSと固定資産。
                                         この期間より前に買った固定資産がもうあるときは、既定では固定資産を
                                         引き継がない。--items bs,fixed-assets で今の物を消して入れ替える。
                                         --reversals を付けると再振替も選んだ仕訳で作り直す (none で消す)。
                                         今ある期首のBS・再振替・固定資産を入れ替えるときは --yes が要る)`,
  },
  {
    command: "entries",
    summary: "仕訳を見る・足す・CSV で取り込む・書き出す",
    usage: `  entries list <期間id>                  仕訳の一覧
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
                                         仕訳を書き出す (既定は CSV を標準出力へ)`,
  },
  {
    command: "fixed-assets",
    summary: "固定資産 (登録・購入の仕訳・売却・廃棄)",
    usage: `  fixed-assets list <期間id>             固定資産の一覧 (ID・科目・取得日・取得価額・状態・帳簿価額・購入の仕訳)
  fixed-assets add <期間id> --name <名称> --account <科目> --date <取得日> --cost <取得価額> --life <耐用年数>
          [--opening-book-value <金額>] [--business-rate <0〜100>] [--paid-from bank|cash|payable|owner] [--yes]
                                         固定資産を登録する。期首より前に取得した資産は --opening-book-value
                                         (期首の未償却残高) が要る。今期に買った資産は --paid-from で購入の仕訳を
                                         自動の仕訳として作る (bank 普通預金・cash 現金・payable 未払金・owner 事業主借)。
                                         科目と金額が同じ仕訳が近くにあるときは --yes が要る
  fixed-assets update <期間id> <資産id> [--name] [--account] [--date] [--cost] [--life]
          [--opening-book-value] [--business-rate] [--paid-from bank|cash|payable|owner|none] [--yes]
                                         固定資産を直す (書いた項目だけ。--paid-from none で購入の仕訳をやめる)
  fixed-assets sell <期間id> <資産id> --date <売った日> --price <売った金額> [--proceeds-to bank|cash|owner|receivable]
                                         売却を記録する (本締めで売却の仕訳が入る。代金が 0 円でなければ
                                         --proceeds-to で入った先を書く: 普通預金・現金・事業主貸・未収入金)
  fixed-assets scrap <期間id> <資産id> --date <捨てた日>
                                         廃棄を記録する (本締めで廃棄の仕訳が入る)
  fixed-assets cancel-disposal <期間id> <資産id>
                                         売却・廃棄の記録を取り消す
  fixed-assets delete <期間id> <資産id> --yes
                                         固定資産を消す (戻せない。前の年からの資産を売った・捨てたときは sell か scrap)`,
  },
  {
    command: "report",
    summary: "仕訳帳・総勘定元帳・財務諸表・決算書の内訳を HTML で出す",
    usage: `  report <期間id> <journal|ledger|fs|details> [--out <file.html>]
                                         仕訳帳・総勘定元帳・財務諸表・決算書の内訳を HTML で出す
                                         (本締め前は減価償却などの自動仕訳を含む仮の帳票)`,
  },
  {
    command: "closing",
    summary: "仮締め・本締め",
    usage: `  closing pre <期間id> [--yes]           仮締め (期間が終わる前は --yes が要る)
  closing cancel <期間id>                仮締めを取り消す
  closing final <期間id> --yes           本締め (取り消せない)`,
  },
  {
    command: "archive",
    summary: "以前の圧縮済みファイル (zip) を取り込む",
    usage: `  archive import <file.zip>              以前の圧縮済みファイル (zip) を新しい会計期間として取り込む`,
  },
];

const YEAR_FLOW = `1 年の流れ (<期間id> は periods list で出ます):
  ${CLI_COMMAND_NAME} init                                             帳簿ファイルを作る
  ${CLI_COMMAND_NAME} periods create --name 2026年分 --start 2026-01-01 --end 2026-12-31
  ${CLI_COMMAND_NAME} periods start <期間id>                           期間を始める
  ${CLI_COMMAND_NAME} opening set <期間id> 現金=100000 元入金=100000   期首のBS
  ${CLI_COMMAND_NAME} entries import <期間id> 仕訳.csv                 日々の仕訳 (1 件ずつなら entries add)
  ${CLI_COMMAND_NAME} fixed-assets add <期間id> ...                    固定資産を買ったとき
  ${CLI_COMMAND_NAME} closing pre <期間id>                             仮締め (年が明けて取引がそろったら)
  ${CLI_COMMAND_NAME} report <期間id> fs --out 財務諸表.html           帳票を確かめる
  ${CLI_COMMAND_NAME} closing final <期間id> --yes                     本締め
  ${CLI_COMMAND_NAME} periods receive <期間id>                         本締めの書類を受け取ったら
  ${CLI_COMMAND_NAME} periods next <期間id>                            次の年へ`;

const SUMMARY_COLUMN_WIDTH = Math.max(
  ...CLI_COMMAND_HELP.map((help) => help.command.length),
);

export function cliOverviewHelp(): string {
  const commands = CLI_COMMAND_HELP.map(
    (help) =>
      `  ${help.command.padEnd(SUMMARY_COLUMN_WIDTH)}   ${help.summary}`,
  ).join("\n");
  return `使い方:
  ${CLI_COMMAND_NAME} [--file <path>] <コマンド> ...

コマンド:
${commands}

${YEAR_FLOW}

コマンドごとの使い方は ${CLI_COMMAND_NAME} help <コマンド> で出ます (例: ${CLI_COMMAND_NAME} help entries)。`;
}

export function cliCommandHelp(command: string): string | null {
  const help = CLI_COMMAND_HELP.find(
    (candidate) => candidate.command === command,
  );
  if (help == null) return null;
  return `${CLI_COMMAND_NAME} ${help.command}: ${help.summary}

使い方:
${help.usage}`;
}
