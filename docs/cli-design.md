# openkk-cli (ベータ) の設計

呼び名: 全体 (形式・契約・アプリ・コマンド) を openkk、コマンドラインの道具を openkk-cli と呼ぶ。製品のモジュールは `bundle-cli`、コマンドは `openkk`。openkk-cli は端末の中の道具で、無印版 (ブラウザのアプリ) を起動しない。

状態: ベータ。npm の `@rubydogjp/openkk` に `openkk` コマンドとして入る (`npx @rubydogjp/openkk`。[`release.md`](./release.md))。コマンドの `init`・`periods`・`opening`・`entries`・`report`・`closing`・`archive` で、期首のBSから本締め・次の期間まで CLI だけで回せる。再振替の選択と固定資産の操作はまだ Web 版だけ。

## 結論

- 作業用のストアは **SQLite ファイル** (`.openkk`、既定は `book.openkk`)。無印版 (`packages/bundle-original`) の帳簿と同じ形式で、無印版が「バックアップ」で書き出したファイルをそのまま扱い、変えたファイルを無印版に取り込める。期間の受け渡しも `.openkk` で行う (`periods export`)。zip は 26.3 までの圧縮済みファイルを取り込むためだけに読む
- openkk-cli は画面の製品と同じ並びで作る。違うのは保存先 (db ポートの実装) だけ ([`architecture.md`](./architecture.md) の「どの製品も同じ並びで作る」)。`backend-api` と `embedded-backend-adapter` を同じプロセスでつなぎ、`OpenkkBackendPort` 経由で呼ぶ

## ファイル形式

### SQLite ファイルを作業用にする理由

- 共通部品 `db-shared` が DB に求めるのは `SqlDb.exec` (`db-shared/src/sql/sql-db.ts`) と、マイグレーションと帳簿の確かめ用の `selectValue` / `exec` (`migrate.ts`・`book-file-checks.ts`) だけ。Node の `node:sqlite` (`DatabaseSync`) にこの形のシム (`file-adapter`) を被せれば、SQL・マイグレーション・保存処理・帳簿かどうかの確かめをブラウザ版とそのまま共有できる
  - `rowMode: "array"` は `setReturnArrays(true)` で再現する
  - boolean の bind は 0/1 に変換する
  - 複数文の DDL は `db.exec(sql)` で流す
- better-sqlite3 はネイティブビルドが要るので使わない。sqlite-wasm を Node で使う案は、ファイル VFS がなく毎回ファイル全体を読み書きすることになるので、予備に留める

### zip を作業用にしない理由

- zip (`driver/src/domain/legacy/legacy-archive-zip.ts`) は 26.3 までの「圧縮保存」が書いた 1 期間分の JSON。取り込むと、保存されていた段階のまま普通の期間として戻る。書き出す機能はもうなく、日々書き換える用途にも向かない
- 無印版と CLI の間の持ち運びは `.openkk` の帳簿ファイルで行う (下の「無印版との行き来」)。仕訳だけなら CSV / JSON も使える
- 前の版の帳簿で、圧縮保存のあとにデータを消した期間は、`periods list`・`periods show` の状態を画面と同じ「データ削除済み」と出す。`opening show`・`entries list`・`report` は「この会計期間のデータは、ここには残っていません」で断る

### 無印版との行き来

- 無印版は会計期間ごとに 1 冊の帳簿 (`.openkk`) をブラウザの中に置く。左上の「バックアップ」で `<期間名>.openkk` として書き出し、期間の選択の「開く」で取り込む。openkk-cli はそのファイルを `--file` で開く
- 行き来は「無印版で保存 → openkk-cli で変える → 無印版に取り込む」。無印版はファイルを見張らないので、取り込むまで無印版の中は変わらない
- 帳簿は `openkk_meta` の `last_changed_at` に最後に変えた時刻を持ち、openkk-cli の変更でも更新される (`db-shared` の共通の層で記録する)。無印版は取り込むときにこの値を見て、ダイアログ「ファイルでの上書き」で確かめ、無印版の側にバックアップしていない変更があれば、それが失われることを知らせる
- 取り込みは期間の ID で同じ期間を見分けて上書きする。`periods export` はその期間の記録から新しい帳簿を作り直す (期間の ID と仕訳番号を保つ。ほかの期間のデータや、帳簿にあった余分な表は入らない。同じ名前のファイルがあれば断る) ので、無印版から見ても同じ期間のバックアップになる。最後に変えた時刻は帳簿全体の物を保つので、ほかの期間を変えたあとに書き出すと、その期間に変わりがなくても無印版では変えられたと見える (確かめのダイアログが出るだけで、中身は正しい)。`archive import` は期間の ID を付け直すので、無印版から見ると別に作られた期間になる (同じ日付なら、確かめたうえで帳簿ごと上書きする)
- 複数の期間を入れたファイルも取り込める。無印版が期間ごとの帳簿に分ける
- openkk-cli は帳簿ファイルを SQLite の rollback journal (`journal_mode = DELETE`) で直接書き換える。書き込みが済むたびに `-journal` のファイルは消え、正常に終われば帳簿ファイルだけが残る。書き込みの途中でプロセスが止まると `<帳簿>-journal` が残る。そのときは帳簿ファイルだけを持ち出したり無印版に取り込んだりせず、先に同じファイルを openkk-cli で 1 回開く (`periods list` など。読むだけのコマンドも、開く前に書ける形で開き直して取り消す)。開くと SQLite が途中の書き込みを取り消し、`-journal` が消える。帳簿ファイルかフォルダに書き込めず取り消せないときは「前回の書き込みが途中で止まっています」と知らせて開かない。SQLite が取り消しの要る書きかけと見るとき (ほかの openkk が書いている最中の `-journal` は、その書き込みに任せて触らない) は、取り消す前に、`-journal` がその帳簿ファイルの書きかけか (帳簿ファイルの先頭の変更の回数が、`-journal` に残った書く前の回数と同じか 1 つ先か) と、一時フォルダの写しの上で取り消した結果が壊れていない帳簿になるかを確かめる。どちらかが違えば、帳簿ファイルを置き換えたときなどに残った別の帳簿の書きかけとして、何も変えずに「…この帳簿ファイルの書きかけではありません…」と断る (`-journal` を別の場所へ移せば開ける)。`-journal` が、書く前のファイルの大きさを 0 と記録している (空のファイルに帳簿を作り始めた最初の書き込み。`openkk init` など) ときは、取り消しても帳簿ファイルを空にするだけで戻すページがないので、SQLite に取り消させない。一時フォルダに帳簿ファイルだけを写して壊れていない帳簿なら (最初の書き込みはファイルに書き終えて、`-journal` を消す前に止まった)、`-journal` を消してそのまま開く (止まった `init` の続きの移行もそこで進む。同じ名前に置いた別の帳簿の隣に残っていたときも、その帳簿を空にしない)。帳簿として読めなければ、どちらにも手を付けずに「…2 つとも消してから作り直してください…」と断る。一時フォルダに写しを作れないときは、帳簿が読めないとは言わず、一時フォルダの空きと書き込みを確かめるように言って断る。`-journal` を消すのは、確かめている間に中身が変わっていないときだけ (ほかの openkk が同じ帳簿を開いて自分の `-journal` を書いていれば、それは消さずに初めから見直す。何度見ても変わり続けるときは、ほかの openkk を閉じるように言って断る)。帳簿ファイルがシンボリックリンクのときは、SQLite と同じく、リンクの先の本物のファイルの隣の `-journal` を見る。空のファイルの隣の `-journal` は、取り消すものがないので消す (書き出し先の名前に、前の帳簿の `-journal` だけが残っていたとき)
- 無印版のデータは userId `openkk-original-user` (`driver` の `PORTABLE_BOOK_OWNER_USER_ID`) で保存されている。openkk-cli も同じ userId を既定にし、Sim版・デモ版のバックアップもこの持ち主で書き出す。ほかの userId の期間は無印版に取り込まれない
- 26.3 までの無印版は OPFS SAHPool VFS の 1 つの DB に置いていた。プール内のファイルは独自ヘッダ付きなのでそのままは使えず、新しい無印版が起動するときに `exportLegacyDbBytes` で標準の SQLite として読み、期間ごとの帳簿に分けて移す

## パッケージ構成

モジュールの種類 ([`architecture.md`](./architecture.md)) に合わせて、受付・動作環境・製品と、ファイルにつなぐ外部接続に分ける。

| モジュール                   | 位置づけ                                                                                 | 依存                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `frontend-cli`               | 受付 (コマンド)。コマンドの表・オプション・文字での出力。端末もファイルも知らない        | `driver`                                                                                               |
| `client-terminal`            | 動作環境。端末 (Node.js) で動かす。引数の読み取り・ファイル・出力・終了コード            | `driver`, `frontend-cli`                                                                               |
| `bundle-cli` (bin: `openkk`) | 製品。帳簿の開き方と既定値を選んで束ねる                                                 | `driver`, `frontend-cli`, `client-terminal`, `backend-api`, `embedded-backend-adapter`, `file-adapter` |
| `file-adapter`               | 外部接続 (ファイル)。db ポートを、パソコンのファイルの .openkk で満たす (`openBookFile`) | `engine`, `db-shared`                                                                                  |

- `frontend-cli` は Node の機能 (`node:fs` など) を読み込まない。ファイルの読み書き (`CliFiles`) と帳簿を開くこと (`CliBooks`) は、`client-terminal` から受け取る
- `frontend-ui` には依存しない (React を引き込むため)
- `OpenkkBackendApi` を直接呼ばない。帳票・CSV・zip・締め仕訳はフロントエンド側 (`driver`) の型で書かれていて、直接呼ぶとフロントエンド側とバックエンド側の型が混ざる (設計原則 1)。`OpenkkBackendPort` 経由なら、HTTP のバックエンドにも差し替えられる
- 手続きは `driver` の usecases にある関数を呼ぶ (`loadJournalMaster`・`loadEntryRecords`・`loadFiscalPeriodReportInput`・`planJournalImport`・`applyJournalTableChanges`・`buildFinalClosingPayload`・`carryOverFromBackend` など)。画面と同じ関数なので、取り込みの決まりや本締めの仕訳が食い違わない

### 画面と共有しているもの

帳票 HTML (`driver/src/domain/print/*`)・CSV / JSON・zip は `driver` の domain の純粋関数なので、Node でもそのまま使える。締めの仕訳と帳票の組み立ても `driver` の usecases にあり (`buildFinalClosingPayload`・`loadFiscalPeriodReportInput`・`buildFiscalPeriodReport`)、画面と同じ関数を呼ぶ。本締めはフロントエンド側が作った仕訳をバックエンド側が照合する設計なので、コマンドからの本締めも同じ照合を通る。

## ベータのコマンド

共通のオプション: `--file <path>` (または環境変数 `OPENKK_FILE`。既定は `./book.openkk`)、`--user <id>` (既定 `openkk-original-user`)、`--json`、`--yes`、`--help` (`help` も同じ)、`--version`。コマンドとそのオプションの一覧は `openkk --help` に出し、ここと同じ並びにする。

```
openkk init
openkk periods list
openkk periods show <期間id>
openkk periods create --name <名称> --start <YYYY-MM-DD> --end <YYYY-MM-DD>
openkk periods update <期間id> [--name <名称>] [--start <YYYY-MM-DD>] [--end <YYYY-MM-DD>] [--yes] # 開始する前の期間だけ。画面の手順 1 と同じ確かめ (1 年以内・重なり・期首の残高か期首より前に取得した固定資産がある期間は開始日を変えない。期首の残高だけなら、opening set <期間id> --yes で空にしてから変えられると出す。この確かめは再振替の件数より先)。新しい日付で期間外になる再振替は直すと破棄されるので、そのときは件数を出して --yes を求める
openkk periods delete <期間id> --yes                # 期間を消す (戻せない)。--yes がなければ消すものを出して断る
openkk periods start <期間id>                        # 開始する前の期間だけ。開始すると名前と日付は変えられない
openkk periods receive <期間id>                      # 本締めのあとだけ
openkk periods next <期間id> [--name] [--start] [--end]
openkk periods next <期間id> --out <file.openkk> [--name] [--start] [--end]
                                                   # 次の期間を新しいファイルに作る。元の期間が本締めと書類の受け取りを終えていれば引き継ぎ、終えていなければ、あとで引き継ぐコマンド (opening carry … --from-period) を出す
openkk periods export <期間id> [--out <file.openkk>] # その期間だけを入れた帳簿ファイルを作る (1 期間 = 1 ファイル)。64 MB を超えたら (取り込めない大きさ)、ファイルを残さずに断る
openkk opening show <期間id>
openkk opening set <期間id> [<行>=<金額> ...] [--yes] # 期首のBSの画面と同じ行の名前 (「カスタム値(…)」の名前も) で受け、画面と同じ関数 (openingLinesToSave) で保存する。資産と負債・純資産の両方にある行 (前の版から引き継いだ貸方の工具器具備品、当座借越など) は、opening show と同じ側の名前を付けて 資産:工具器具備品=300・負債・純資産:工具器具備品=120 と書く (付けなければ断る)。指定しなかった行は空にする。行を書かなければ空の期首のBSとして保存する。今ある期首のBSを置き換えるときは --yes が要る。行に入る科目の名前 (小口現金など) は、入る行の名前を出して断る。マイナスの元入金は 元入金=-100000 (△100000 でもよい) と書き、a:元入金 として保存する
openkk opening carry <期間id> --from <file.openkk> [--from-period <id>] [--items bs,fixed-assets] [--yes]
openkk entries list <期間id>
openkk entries add <期間id> --date <YYYY-MM-DD> --debit <科目> --credit <科目> --amount <金額> --description <摘要> [--business-rate <0〜100>] # 科目は CSV と同じ名前で受ける (同じ名前の科目が 2 つ以上ある版では「通信費（売上原価）」「貸倒引当金（固定資産）」のように見出しを付けた名前。見出しのない名前が 2 つ以上に当たるときは、付けた名前を出して断る)
openkk entries import <期間id> <file> [--format csv|json] [--yes]
openkk entries export <期間id> [--format csv|json] [--out <file>]
openkk report <期間id> journal|ledger|fs|details [--out <file.html>] # details は決算書の内訳 (青色申告決算書の 2・3 ページの表)
openkk closing pre <期間id> [--yes]                  # まだ終わっていない期間 (始まっていない期間も) は --yes が要る
openkk closing cancel <期間id>
openkk closing final <期間id> --yes                  # 取り消せない。台帳の外の資産に売却・廃棄が記録されているうちは断る
openkk archive import <file.zip>                     # 以前の圧縮済みファイルを新しい期間として取り込む (レガシー。書き出しは periods export で .openkk に)
```

- `entries import` は、仕訳番号の列がある CSV なら上書き (仕訳番号で突き合わせ、ファイルにない仕訳は消す)。--yes がなければ違いを出すだけで変えない (終了コード 0)。仕訳番号の列がない CSV は追加するだけで、--yes がなければ、追加する件数・今ある仕訳と日付・摘要・科目・金額がすべて同じ行の数 (重複の可能性)・一覧にない税区分と事業区分 (カスタム値として取り込む) を出して変えない。JSON と以前の形式の CSV も追加するだけで、重複の可能性か一覧にない区分があるときだけ同じように --yes を求める (今ある仕訳番号の仕訳と本締めが作る仕訳は取り込まず、件数にも数えない)。JSON は非推奨。仮締めか本締めが済んだ期間には取り込まない
- `opening carry` は別のファイルの期間から引き継ぐ。既定は期首のBSと固定資産 (Web 版の「次の期間へ」と同じ。固定資産を引き継がないと、その年の減価償却が抜ける)。ただし、引き継ぎ先にその期間より前に買った固定資産がもうあるとき (手で登録した物・前に引き継いだ物) は、既定では固定資産を引き継がず、その旨を出す (引き継ぐとそれを消して入れ替えるので、`--items bs,fixed-assets` と `--yes` で明示したときだけ)。今ある期首のBSや固定資産 (その期間より前に買ったもの。その期間に買ったものは残る) が置き換わるときは、その行数・件数を出して --yes を求める。引き継ぎ元に期間が 2 つ以上あるときは `--from-period` で選ぶ
- 再振替は Web 版だけで作る。`periods next` と `opening carry` は、引き継ぎ元に再振替の候補 (Web 版の「次の期間へ」で選べる仕訳) があれば、その件数を出す

### --json の形

`--json` は結果を JSON で標準出力に出す。使えないコマンド (`init`・`report`・`closing`・`entries export`) で付けると使い方の誤りになる。失敗したときは標準出力に何も出さず、標準エラーに `エラー: …` を出す。

| コマンド                                                                 | 出す物                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `periods list`                                                           | 期間の記録 (`FiscalPeriodApiRecord`) の配列                                                                                                                                                                                                                                                                                                                                                                                       |
| `periods show`・`create`・`update`・`start`・`receive`・`archive import` | 期間の記録                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `periods next`                                                           | `{ file, fiscalPeriod, carriedOver, reversalCandidates }` (`file` は `--out` のときのパス、ないときは `null`)                                                                                                                                                                                                                                                                                                                     |
| `periods delete`                                                         | `{ deletedFiscalPeriodId }`                                                                                                                                                                                                                                                                                                                                                                                                       |
| `periods export`                                                         | `{ file, fiscalPeriod }`                                                                                                                                                                                                                                                                                                                                                                                                          |
| `opening show`・`set`                                                    | 期首の残高の行 (`opening.balanceLines`) の配列                                                                                                                                                                                                                                                                                                                                                                                    |
| `opening carry`                                                          | `{ fiscalPeriod, carriedBalances, carriedFixedAssets, fixedAssetsLeftInPlace, reversalCandidates }` (既定で固定資産を引き継がなかったときは、そのまま残した件数)                                                                                                                                                                                                                                                                  |
| `entries list`・`add`                                                    | 仕訳 (`driver` の `EntryRecord`) の配列・足した仕訳                                                                                                                                                                                                                                                                                                                                                                               |
| `entries import`                                                         | 上書き: `{ applied, needsYes, added, changed, removed, unchanged }` (確かめだけのときは、一覧にない区分の `unknownTaxCategories`・`unknownBusinessCategories` も。画面と同じく、カスタム値として取り込むことを文でも言う)。追加: 確かめだけなら `{ applied: false, needsYes: true, added, possibleDuplicates, unknownTaxCategories, unknownBusinessCategories }`、追加したら `{ applied: true, needsYes: false, added, skipped }` |

`applied` は変えたかどうか、`needsYes` は --yes を付ければ変えられることを表す (違いのない上書きは `applied: false`・`needsYes: false`)。

### 入力と終了コード

入力の決まり: `--amount` と期首の金額は 1 以上の整数 (期首の元入金はマイナスも) で、桁区切りのカンマは 3 桁ごとの正しい位置だけ受け付ける。`--business-rate` は 0〜100 で小数は 2 桁まで (`0x10`・`1e1` のような書き方は断る。画面と CSV の取り込みも同じで、CSV は前から入っている割合だけ 3 桁以上でも受け付ける)。日付は暦にある日だけ。期間の名称は空にできず、日付は画面と同じ決まり (開始日は終了日以前、1 年以内) で確かめる。

使い方の確かめ (知らないコマンド、要る引数がない、余分な引数、そのコマンドで使わないオプション) は、帳簿ファイルを開く前にする。

終了コード: 0 は成功 (確かめるだけで変えなかった `entries import` も含む)。2 は使い方の誤り (知らないコマンド・オプション、要る引数がない、形の誤り) で、使い方の説明を添える。1 はそれ以外の失敗 (期間や科目がない、貸借が合わない、ファイルがある・ない、まだ終わっていない期間の仮締めや本締めに --yes がない、帳簿ファイルが開けない・ほかのプログラムが使っている・読み取り専用、エンジンが断った操作) で、標準エラーに `エラー: ` で始まる 1 行を出すだけにする。思わぬエラー (帳簿の処理で起きた、決まりで断ったのではない失敗) のときは、その原因の文を括弧に入れて添える (バックエンド側からも `console.error` には書かせない)。帳簿ファイルがほかのプログラムに使われているときは数秒待ってから断る。

### ファイルの扱い

- 帳簿を読むだけのコマンド (`periods list`・`periods show`・`periods export`・`opening show`・`entries list`・`entries export`・`report`)、`periods next --out` の元の帳簿と、`opening carry --from` の引き継ぎ元は、帳簿ファイルを読み取り専用で開き、書き換えない。コマンドの初めから終わりまでを 1 つの読み取りのトランザクションで読むので、ほかの openkk がそのあいだに書いても、前と後の中身が混ざらない (書くほうは 3 秒まで待ち、読み終わらなければ「帳簿ファイルをほかのプログラムが使っています。少し待ってからやり直してください。」で断る。帳簿は変わらない)。前の版の形の帳簿は、一時的な写しの上で今の形に直して読む。空のファイルや帳簿でないファイルは「このファイルはオープン会計の帳簿ではありません」と断る
- 帳簿を書き換えるコマンドも、空のファイルや帳簿でないファイルは同じ文で断り、ファイルを変えない。空のファイル (と、ないファイル) に帳簿を作るのは `init` だけ。`init` が失敗したとき、始める前になかったファイルが空のまま残っていれば消す (次の `init` がそのまま作れる)。帳簿の名前がシンボリックリンクなら、リンクは残し、リンクの先にできた空のファイル (と隣の `-journal`) を消す
- `--out` で書き出すコマンド (`entries export`・`report`・`periods export`・`periods next`) は、すでにあるファイルを上書きしない。名前は、ほかに何もないときだけ作れる開き方 (`O_EXCL`) で取るので、確かめてから書くまでの間に置かれたファイルや、行き先のないシンボリックリンクにも書かない
- 帳簿ファイルを作るコマンド (`periods export`・`periods next --out`) は、先にその名前を空のファイルで取り、帳簿は作業用の名前 `<file>.unfinished` で作り終えてから、その名前に付け替える。作りかけの帳簿がその名前で見えることはない。前に止まったときの作業用のファイルが残っていれば消してから作る。途中で失敗したら、取った名前と作業用のファイル (と `-journal`) を消す。帳簿を作る処理は止めずに最後まで進めるので、その間の Ctrl-C (と SIGTERM・SIGHUP) はすぐには効かず、作る処理を終えてから受ける。そのときまだ名前に置いていなければ、取った名前と作業用のファイルを消す。置き終えていればファイルは残す。どちらも 128 + シグナルの番号で終わる (シェルのループなどが、止められたことを知れるように)。作ったことは、ファイルをその名前に置き終えてから出す
- 取り込むファイルは、読む前に大きさを確かめる
- 1 行ずつ出す文 (一覧・知らせ・エラー) は、帳簿やファイルから来た文字に入った制御文字と改行を `\u001b`・`\u000a` のように書いて出し、端末を操ったり行を偽ったりできないようにする。CSV・HTML をそのまま出す出力 (`entries export`・`report` を標準出力へ) は、端末に出すときだけ制御文字を同じ形にし、パイプやファイルへはそのまま出す
- 断った理由に行の一覧が付くとき (取り込めない CSV の行など) は、`エラー: ` の行の下に 1 行ずつ字下げして出す。値の中の改行と制御文字は、ほかの出力と同じく `\u000a` のように書いて出す
