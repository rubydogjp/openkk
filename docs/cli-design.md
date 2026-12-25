# openkk コマンドの設計

呼び名: 全体 (形式・契約・アプリ・コマンド) を openkk、コマンドラインツールを openkk-cli と呼ぶ。製品のモジュールは `bundle-cli`、コマンド名は `openkk`。openkk-cli はターミナルだけで動作し、無印版 (ブラウザアプリ) を起動しない。

npm の `@rubydogjp/openkk` に `openkk` コマンドとして含まれる (`npx @rubydogjp/openkk`。[`release.md`](./release.md))。`init`・`periods`・`opening`・`entries`・`fixed-assets`・`report`・`closing`・`archive` で、期首のBSから本締め・翌期の作成 (再振替の選択を含む) まで CLI だけで扱える。

## 方針

- 作業用のストアは **SQLite ファイル** (`.openkk`、既定は `book.openkk`)。無印版 (`packages/bundle-original`) の帳簿と同じ形式で、無印版の「バックアップ」で書き出したファイルをそのまま開け、変更したファイルを無印版に取り込める。期間の受け渡しも `.openkk` で行う (`periods export`)。zip は 26.3 までの圧縮済みファイルの取り込みにだけ使う
- openkk-cli は画面の製品と同じモジュール構成で作り、違うのは保存先 (db ポートの実装) だけ ([`architecture.md`](./architecture.md) の「どの製品も同じ並びで作る」)。`backend-api` と `embedded-backend-adapter` を同じプロセスで接続し、`OpenkkBackendPort` 経由で呼ぶ

## ファイル形式

### SQLite ファイルを作業用にする理由

- 共通部品 `db-shared` が DB に求めるのは `SqlDb.exec` (`db-shared/src/sql/sql-db.ts`) と、マイグレーションと帳簿判定用の `selectValue` / `exec` (`migrate.ts`・`book-file-checks.ts`) だけ。Node の `node:sqlite` (`DatabaseSync`) にこの形のシム (`file-adapter`) をかぶせれば、SQL・マイグレーション・保存処理・帳簿判定をブラウザ版と共有できる
  - `rowMode: "array"` は `setReturnArrays(true)` で再現する
  - boolean の bind は 0/1 に変換する
  - 複数文の DDL は `db.exec(sql)` で実行する
- better-sqlite3 はネイティブビルドが必要なので使わない。sqlite-wasm を Node で使う案は、ファイル VFS がなく毎回ファイル全体を読み書きすることになるので採らない

### zip を作業用にしない理由

- zip (`driver/src/domain/legacy/legacy-archive-zip.ts`) は 26.3 までの「圧縮保存」が書いた 1 期間分の JSON。取り込むと、保存時の段階のまま通常の期間として戻る。書き出す機能はもうなく、日々の書き換えにも向かない
- 無印版と CLI の間の受け渡しは `.openkk` の帳簿ファイルで行う (下の「無印版との受け渡し」)。仕訳だけなら CSV / JSON も使える
- 前の版の帳簿で、圧縮保存のあとにデータを削除した期間は、`periods list`・`periods show` で画面と同じ「データ削除済み」と表示する。`opening show`・`entries list`・`report` は「この会計期間のデータは、ここには残っていません」で拒否する

### 無印版との受け渡し

- 無印版は会計期間ごとに 1 冊の帳簿 (`.openkk`) をブラウザ内に持つ。左上の「バックアップ」で `<期間名>.openkk` として書き出し、期間選択の「開く」で取り込む。openkk-cli はそのファイルを `--file` で開く
- 流れは「無印版で書き出す → openkk-cli で変更する → 無印版に取り込む」。無印版はファイルを監視しないので、取り込むまで無印版の内容は変わらない
- 帳簿は `openkk_meta` の `last_changed_at` に最終更新時刻を持ち、openkk-cli の変更でも更新される (`db-shared` の共通の層で記録する)。無印版は取り込むときにこの値を見てダイアログ「ファイルでの上書き」で確認し、無印版側にバックアップしていない変更があれば、それが失われることを知らせる
- 取り込みは期間の ID で同じ期間を判別して上書きする。`periods export` はその期間の記録から新しい帳簿を作り直す (期間の ID と仕訳番号は保つ。ほかの期間のデータや余分な表は含めない。同名のファイルがあれば拒否する) ので、無印版からも同じ期間のバックアップに見える。最終更新時刻は帳簿全体の値を保つので、ほかの期間を変えたあとに書き出すと、その期間に変更がなくても無印版では変更ありと見える (確認のダイアログが出るだけで、内容は正しい)。`archive import` は期間の ID を振り直すので、無印版からは別の期間に見える (同じ日付なら、確認のうえ帳簿ごと上書きする)
- 複数の期間を含むファイルも取り込める。無印版が期間ごとの帳簿に分ける
- 無印版のデータは userId `openkk-original-user` (`driver` の `PORTABLE_BOOK_OWNER_USER_ID`) で保存されている。openkk-cli も同じ userId を既定にし、Sim版・デモ版のバックアップもこの所有者で書き出す。ほかの userId の期間は無印版に取り込まれない
- 26.3 までの無印版は OPFS SAHPool VFS の 1 つの DB に保存していた。プール内のファイルは独自ヘッダ付きなのでそのままは使えず、新しい無印版の起動時に `exportLegacyDbBytes` で標準の SQLite として読み、期間ごとの帳簿に分けて移す

### 書き込みの途中で止まったとき

openkk-cli は帳簿ファイルを SQLite の rollback journal (`journal_mode = DELETE`) で直接書き換える。正常に終われば `-journal` は消え、帳簿ファイルだけが残る。書き込みの途中でプロセスが止まると `<帳簿>-journal` が残るので、帳簿ファイルだけを持ち出したり無印版に取り込んだりする前に、同じファイルを openkk-cli で 1 回開く (`periods list` など。読み取りだけのコマンドも、先に書き込み可能で開き直してロールバックする)。

- 帳簿ファイルかフォルダに書き込めずロールバックできないときは、「前回の書き込みが途中で止まっています」と表示して開かない
- ほかの openkk が書き込み中の `-journal` には触らない
- ロールバックする前に、`-journal` がその帳簿ファイルのものか (帳簿ファイル先頭の変更カウンタが、`-journal` に残った書き込み前の値と同じか 1 つ先か) と、一時フォルダのコピーでロールバックした結果が正しい帳簿になるかを確認する。どちらかが違えば、別の帳簿の書きかけとして何も変えずに「…この帳簿ファイルの書きかけではありません…」で拒否する (`-journal` を別の場所へ移せば開ける)
- `-journal` が書き込み前のファイルサイズを 0 と記録している (空のファイルに帳簿を作り始めた最初の書き込み。`openkk init` など) ときは、ロールバックしても帳簿ファイルが空になるだけなので、SQLite にロールバックさせない。帳簿ファイルだけを一時フォルダにコピーして正しい帳簿なら、`-journal` を消してそのまま開く (止まった `init` の続きのマイグレーションもここで進む)。帳簿として読めなければ、どちらにも手を付けずに「…2 つとも消してから作り直してください…」で拒否する
- 一時フォルダにコピーを作れないときは、帳簿が読めないとは言わず、一時フォルダの空き容量と書き込み権限を確認するよう表示して拒否する
- `-journal` を消すのは、確認している間に内容が変わっていないときだけ。ほかの openkk が同じ帳簿で書き込みを始めていれば最初から見直し、変わり続けるときはほかの openkk を閉じるよう表示して拒否する
- 帳簿ファイルがシンボリックリンクのときは、SQLite と同じく、リンク先の実ファイルの隣の `-journal` を見る
- 空のファイルの隣の `-journal` は、ロールバックするものがないので消す

## パッケージ構成

モジュールの種類 ([`architecture.md`](./architecture.md)) に合わせて、受付・動作環境・製品と、ファイルへの外部接続に分ける。

| モジュール                   | 役割                                                                                      | 依存                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `frontend-cli`               | 受付 (コマンド)。コマンドの表・オプション・テキストの出力。ターミナルもファイルも知らない | `driver`                                                                                               |
| `client-terminal`            | 動作環境。ターミナル (Node.js) で動作する。引数の解析・ファイル・出力・終了コード         | `driver`, `frontend-cli`                                                                               |
| `bundle-cli` (bin: `openkk`) | 製品。帳簿の開き方と既定値を選んで組み合わせる                                            | `driver`, `frontend-cli`, `client-terminal`, `backend-api`, `embedded-backend-adapter`, `file-adapter` |
| `file-adapter`               | 外部接続 (ファイル)。db ポートを .openkk ファイルで実装する (`openBookFile`)              | `engine`, `db-shared`                                                                                  |

- `frontend-cli` は Node の機能 (`node:fs` など) を import しない。ファイルの読み書き (`CliFiles`) と帳簿を開くこと (`CliBooks`) は `client-terminal` から受け取る
- `frontend-ui` には依存しない (React を引き込むため)
- `OpenkkBackendApi` を直接呼ばない。帳票・CSV・zip・締め仕訳はフロントエンド側 (`driver`) の型で書かれていて、直接呼ぶとフロントエンド側とバックエンド側の型が混ざる (設計原則 1)。`OpenkkBackendPort` 経由なら HTTP のバックエンドにも差し替えられる
- 手続きは `driver` の usecases の関数を呼ぶ (`loadJournalMaster`・`loadEntryRecords`・`loadFiscalPeriodReportInput`・`planJournalImport`・`applyJournalTableChanges`・`buildFinalClosingPayload`・`carryOverFromBackend` など)。画面と同じ関数なので、取り込みのルールや本締めの仕訳が食い違わない

### 画面と共有しているもの

帳票 HTML (`driver/src/domain/print/*`)・CSV / JSON・zip は `driver` の domain の純粋関数なので、Node でもそのまま使える。締めの仕訳と帳票の組み立ても `driver` の usecases にあり (`buildFinalClosingPayload`・`loadFiscalPeriodReportInput`・`buildFiscalPeriodReport`)、画面と同じ関数を呼ぶ。本締めはフロントエンド側が作った仕訳をバックエンド側が照合する設計なので、コマンドからの本締めも同じ照合を通る。

## コマンド

共通のオプション: `--file <path>` (または環境変数 `OPENKK_FILE`。既定は `./book.openkk`)、`--user <id>` (既定は `openkk-original-user`)、`--json`、`--yes`、`--help` (`help` も同じ)、`--version`。`openkk --help` はコマンドのグループと説明、1 年の流れ (init から periods next まで) を表示する。`openkk help <コマンド>` (`openkk <コマンド> --help` も同じ) は、そのグループのサブコマンドとオプションを下と同じ順で表示する。

```
openkk init
openkk periods list
openkk periods show <期間id>
openkk periods create --name <名称> --start <YYYY-MM-DD> --end <YYYY-MM-DD>
openkk periods update <期間id> [--name <名称>] [--start <YYYY-MM-DD>] [--end <YYYY-MM-DD>] [--yes]
openkk periods delete <期間id> --yes
openkk periods start <期間id>
openkk periods receive <期間id>
openkk periods next <期間id> [--name] [--start] [--end] [--reversals <仕訳番号,...|all>]
openkk periods next <期間id> --out <file.openkk> [--name] [--start] [--end] [--reversals <仕訳番号,...|all>]
openkk periods export <期間id> [--out <file.openkk>]
openkk opening show <期間id>
openkk opening set <期間id> [<行>=<金額> ...] [--yes]
openkk opening carry <期間id> [--from <file.openkk>] [--from-period <id>] [--items bs,reversals,fixed-assets] [--reversals <仕訳番号,...|all|none>] [--yes]
openkk entries list <期間id>
openkk entries add <期間id> --date <YYYY-MM-DD> --debit <科目> --credit <科目> --amount <金額> --description <摘要> [--business-rate <0〜100>]
openkk entries import <期間id> <file> [--format csv|json] [--yes]
openkk entries export <期間id> [--format csv|json] [--out <file>]
openkk fixed-assets list <期間id>
openkk fixed-assets add <期間id> --name <名称> --account <科目> --date <取得日> --cost <取得価額> --life <耐用年数> [--opening-book-value <金額>] [--business-rate <0〜100>] [--paid-from bank|cash|payable|owner] [--yes]
openkk fixed-assets update <期間id> <資産id> [--name] [--account] [--date] [--cost] [--life] [--opening-book-value] [--business-rate] [--paid-from bank|cash|payable|owner|none] [--yes]
openkk fixed-assets sell <期間id> <資産id> --date <売却日> --price <売却価額> [--proceeds-to bank|cash|owner|receivable]
openkk fixed-assets scrap <期間id> <資産id> --date <廃棄日>
openkk fixed-assets cancel-disposal <期間id> <資産id>
openkk fixed-assets delete <期間id> <資産id> --yes
openkk report <期間id> journal|ledger|fs|details [--out <file.html>]
openkk closing pre <期間id> [--yes]
openkk closing cancel <期間id>
openkk closing final <期間id> --yes
openkk archive import <file.zip>
```

### periods

- `update` は開始前の期間だけ。画面の手順 1 と同じ検証 (1 年以内・期間の重複・期首残高か期首より前に取得した固定資産がある期間は開始日を変えない)。期首残高だけが理由なら、`opening set <期間id> --yes` で空にすれば変えられると表示する (この検証は再振替の件数より先)。新しい日付で期間外になる再振替は破棄されるので、件数を表示して `--yes` を求める
- `delete` は元に戻せない。`--yes` がなければ削除する内容を表示して拒否する
- `start` は開始前の期間だけ。開始すると名前と日付は変更できない。`receive` は本締めのあとだけ
- `next --out` は翌期を新しいファイルに作る。元の期間が本締めと書類の受け取りを終えていれば引き継ぎ、終えていなければ、あとで引き継ぐコマンド (`opening carry … --from-period`) を表示する
- `export` はその期間だけを含む帳簿ファイルを作る (1 期間 = 1 ファイル)。64 MB を超えたら (取り込めないサイズ)、ファイルを残さずに拒否する

### opening

- `show` は、未入力 (か空で保存した) 期首のBSなら、入力できる行の名前を資産・負債・純資産に分けて表示する
- `set` は期首のBSの画面と同じ行の名前 (「カスタム値(…)」も含む) で受け取り、画面と同じ関数 (`openingLinesToSave`) で保存する
  - 資産と負債・純資産の両方にある行 (前の版から引き継いだ貸方の工具器具備品、当座借越など) は、`opening show` と同じ側の名前を付けて `資産:工具器具備品=300`・`負債・純資産:工具器具備品=120` と書く (付けなければ拒否する)
  - 指定しなかった行は空にする。行を書かなければ空の期首のBSとして保存する。入力済みの期首のBSを置き換えるときは `--yes` が必要
  - 行に入る科目の名前 (小口現金など) は、入る行の名前を表示して拒否する
  - マイナスの元入金は `元入金=-100000` (`△100000` も可) と書き、`a:元入金` として保存する
- `carry` は前の期間から引き継ぎ直す (画面の期首のBSの手順の「引き継ぎの上書き」と同じ)
  - `--from` がなければ同じ帳簿の、終了日の翌日にその期間が始まる期間から (`--from-period` で選ぶときもその期間だけ)、`--from` があれば別のファイルの期間から引き継ぐ。引き継ぎ元に期間が 2 つ以上あるときは `--from-period` で選ぶ
  - 既定は期首のBSと固定資産 (Web 版の「次の期間へ」と同じ。固定資産を引き継がないと、その年の減価償却が抜ける)。ただし、引き継ぎ先にその期間より前に買った固定資産がすでにあるとき (手入力した物・前に引き継いだ物) は、既定では固定資産を引き継がず、その旨を表示する (引き継ぐと入れ替えになるので、`--items bs,fixed-assets` と `--yes` を明示したときだけ)
  - 入力済みの期首のBSや固定資産 (その期間より前に買った物。その期間に買った物は残る) が置き換わるときは、行数・件数を表示して `--yes` を求める

### entries

- `add` の科目は CSV と同じ名前で受け取る。同じ名前の科目が 2 つ以上ある版では「通信費（売上原価）」「貸倒引当金（固定資産）」のように見出しを付けた名前で、見出しのない名前が 2 つ以上に当たるときは、付けた名前を表示して拒否する
- `import` は、仕訳番号の列がある CSV なら上書き (仕訳番号で照合し、ファイルにない仕訳は削除する)。`--yes` がなければ差分を表示するだけで変更しない (終了コード 0)
- 仕訳番号の列がない CSV は追加だけで、`--yes` がなければ、追加する件数・既存の仕訳と日付・摘要・科目・金額がすべて同じ行の数 (重複の可能性)・一覧にない税区分と事業区分 (カスタム値として取り込む) を表示して変更しない
- JSON と以前の形式の CSV も追加だけで、重複の可能性か一覧にない区分があるときだけ `--yes` を求める (既存の仕訳番号の仕訳と本締めが作る仕訳は取り込まず、件数にも含めない)。JSON は非推奨
- 仮締め・本締めが済んだ期間には取り込まない

### fixed-assets

- 画面の固定資産の窓と同じ関数 (`newFixedAssetDraft`・`validateFixedAssetDraft`・`fixedAssetDraftToCreateInput`・`fixedAssetDraftToPatch`・`fixedAssetDisposalDraft`) で検証して保存する。科目は減価償却する科目の名前で受け取る
- 期首より前に取得した資産は `--opening-book-value` (期首の未償却残高) が必要で、`--paid-from` は付けられない
- 今期に買った資産に `--paid-from` を付けると、取得日に購入の仕訳 (借方 資産の科目・貸方 bank 普通預金・cash 現金・payable 未払金・owner 事業主借) を自動の仕訳として作る。取得日の前後 31 日に科目と金額が同じ借方のある仕訳があれば、画面と同じ文とその仕訳を表示して `--yes` を求める
- `update` は指定した項目だけ変更する。`--paid-from none` で購入の仕訳をやめる
- 変更する操作は、先に期間の段階を見て拒否する (開始前の期間は `add` だけ、仮締め・本締めの期間は変更不可。どうすれば変更できるかを表示する)。`--business-rate` は `entries add` と同じ形式 (0〜100、小数は 2 桁まで) を帳簿を開く前に検証する
- `sell` と `scrap` は売却・廃棄を記録し、本締めで入る仕訳 (その日までの減価償却と、売却・除却の仕訳) を表示する。売却価額が 0 円でない売却は `--proceeds-to` で入金先 (普通預金・現金・事業主貸・未収入金) を指定する
- `cancel-disposal` は記録を取り消す (期末までに償却し終わる資産は償却済みに、それ以外は償却中に戻る)
- `delete` は `--yes` がなければ拒否する。前の年から持っている資産 (アプリで減価償却する物) なら、削除せずに sell か scrap で記録するよう表示する
- アプリで減価償却しない資産 (減価償却しない科目の資産と、2007 年 3 月 31 日以前に取得した資産) は、画面と同じ文で変更と売却・廃棄の記録を拒否する (削除はできる)

### report・closing・archive

- `report` の details は決算書の内訳 (青色申告決算書の 2・3 ページの表)
- `closing pre` は、期間の終了前 (開始前も) なら `--yes` が必要。仮締めのあと、`fixed-assets` で今期に買った資産とその科目の仕訳の借方が合わなければ知らせる (画面の日々の仕訳の手順と同じ文で、「補助 > 固定資産」を `fixed-assets` と表示する)。現金の残高がマイナスになる日があれば、画面と同じ文で知らせる
- `closing final` は取り消せない。アプリで減価償却しない資産に売却・廃棄が記録されている間は拒否する
- `archive import` は以前の圧縮済みファイルを新しい期間として取り込む (レガシー。書き出しは `periods export` で `.openkk` に)

### 再振替

- `periods next` と `opening carry` は、引き継ぎ元に再振替の候補 (画面の「次の期間へ」で選べる仕訳) があり `--reversals` がなければ、候補を仕訳番号 (CSV の「仕訳番号」の列と同じ) と一緒に 1 行ずつ表示し、続けて再振替を作るコマンド (`opening carry … --items reversals --reversals`) を、仕訳番号を付ければそのまま動く形で表示する
- `--reversals` に仕訳番号をカンマ区切りで (すべてなら `all`) 指定すると、その仕訳から再振替を作る。候補にない仕訳番号は、候補を表示して拒否する
- `periods next` は `--reversals` がなければ再振替を作らない (画面と同じく、選ばなければ作らない)
- `opening carry` は `--reversals` があるときだけ再振替を作り直し (`none` で削除。削除した件数を表示する)、ないときは既存の再振替を残す。`--items` に `reversals` を含めるときは `--reversals` が必要で、`--reversals` を付けて `--items` を書くなら `reversals` も含める

### --json の形式

`--json` は結果を JSON で標準出力に出す。使えないコマンド (`init`・`report`・`closing`・`entries export`) で付けると使い方の誤りになる。失敗したときは標準出力に何も出さず、標準エラーに `エラー: …` を出す。

| コマンド                                                                 | 出力                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `periods list`                                                           | 期間の記録 (`FiscalPeriodApiRecord`) の配列                                                                                                                                                                                                                                                                                                                             |
| `periods show`・`create`・`update`・`start`・`receive`・`archive import` | 期間の記録                                                                                                                                                                                                                                                                                                                                                              |
| `periods next`                                                           | `{ file, fiscalPeriod, carriedOver, reversalCandidates }` (`file` は `--out` のときのパス、ないときは `null`)                                                                                                                                                                                                                                                           |
| `fixed-assets list`                                                      | 固定資産の記録 (`FixedAssetApiRecord`) の配列                                                                                                                                                                                                                                                                                                                           |
| `fixed-assets add`・`update`・`sell`・`scrap`・`cancel-disposal`         | 固定資産の記録                                                                                                                                                                                                                                                                                                                                                          |
| `fixed-assets delete`                                                    | `{ deletedFixedAssetId }`                                                                                                                                                                                                                                                                                                                                               |
| `periods delete`                                                         | `{ deletedFiscalPeriodId }`                                                                                                                                                                                                                                                                                                                                             |
| `periods export`                                                         | `{ file, fiscalPeriod }`                                                                                                                                                                                                                                                                                                                                                |
| `opening show`・`set`                                                    | 期首残高の行 (`opening.balanceLines`) の配列                                                                                                                                                                                                                                                                                                                            |
| `opening carry`                                                          | `{ fiscalPeriod, carriedBalances, carriedReversals, carriedFixedAssets, fixedAssetsLeftInPlace, reversalCandidates }` (`fixedAssetsLeftInPlace` は既定で固定資産を引き継がなかったときに残した件数、`reversalCandidates` は候補の件数。作った再振替は `fiscalPeriod.opening.journals`)                                                                                  |
| `entries list`・`add`                                                    | 仕訳 (`driver` の `EntryRecord`) の配列・追加した仕訳                                                                                                                                                                                                                                                                                                                   |
| `entries import`                                                         | 上書き: `{ applied, needsYes, added, changed, removed, unchanged }` (確認だけのときは一覧にない区分の `unknownTaxCategories`・`unknownBusinessCategories` も含む)。追加: 確認だけなら `{ applied: false, needsYes: true, added, possibleDuplicates, unknownTaxCategories, unknownBusinessCategories }`、追加したら `{ applied: true, needsYes: false, added, skipped }` |

`applied` は変更したかどうか、`needsYes` は `--yes` を付ければ変更できることを表す (差分のない上書きは `applied: false`・`needsYes: false`)。

### 入力と終了コード

入力のルール:

- `--amount`・`--cost` と期首の金額は 1 以上の整数 (`--price`・`--opening-book-value` は 0 以上、期首の元入金はマイナスも可)。桁区切りのカンマは 3 桁ごとの正しい位置だけ受け付ける
- `--business-rate` は 0〜100 で小数は 2 桁まで (`0x10`・`1e1` のような書き方は拒否する。画面と CSV の取り込みも同じで、CSV は既存の割合だけ 3 桁以上の小数も受け付ける)
- 日付は実在する日だけ。期間の名称は空にできず、日付は画面と同じルール (開始日は終了日以前、1 年以内) で検証する

使い方の検証 (知らないコマンド、必須の引数がない、余分な引数、そのコマンドで使わないオプション) は帳簿ファイルを開く前に行う。

終了コード:

- 0: 成功 (確認だけで変更しなかった `entries import` も含む)
- 2: 使い方の誤り (知らないコマンド・オプション、必須の引数がない、形式の誤り)。そのコマンドの使い方を添える (知らないコマンドなら一覧)
- 1: それ以外の失敗 (期間や科目がない、貸借が一致しない、ファイルがある・ない、終了前の期間の仮締めや本締めに `--yes` がない、帳簿ファイルが開けない・ほかのプロセスが使用中・読み取り専用、エンジンが拒否した操作)。標準エラーに `エラー: ` で始まる 1 行を出す。予期しないエラー (ルールによる拒否ではない失敗) のときは、その原因の文を括弧で添える (バックエンド側からも `console.error` には書かせない)

帳簿ファイルがほかのプロセスに使われているときは、数秒待ってから拒否する。

### ファイルの扱い

- 読み取りだけのコマンド (`periods list`・`periods show`・`periods export`・`opening show`・`entries list`・`entries export`・`fixed-assets list`・`report`)、`periods next --out` の元の帳簿、`opening carry --from` の引き継ぎ元は、帳簿ファイルを読み取り専用で開く。コマンドの最初から最後までを 1 つの読み取りトランザクションで読むので、その間にほかの openkk が書いても前後の内容が混ざらない (書く側は 3 秒まで待ち、読み終わらなければ「帳簿ファイルをほかのプログラムが使っています。少し待ってからやり直してください。」で拒否する。帳簿は変わらない)
- 前の版の形式の帳簿は、一時的なコピーで今の形式にマイグレーションして読む
- 空のファイルや帳簿でないファイルは「このファイルはオープン会計の帳簿ではありません」で拒否し、ファイルを変更しない。空のファイル (と存在しないファイル) に帳簿を作るのは `init` だけ。`init` が失敗したとき、開始前になかったファイルが空のまま残っていれば削除する (次の `init` がそのまま作れる)。帳簿のパスがシンボリックリンクなら、リンクは残し、リンク先にできた空のファイル (と隣の `-journal`) を削除する
- `--out` で書き出すコマンド (`entries export`・`report`・`periods export`・`periods next`) は既存のファイルを上書きしない。パスは、ほかに何もないときだけ作れる開き方 (`O_EXCL`) で確保するので、確認から書き込みまでの間に置かれたファイルや、リンク先のないシンボリックリンクにも書かない
- 帳簿ファイルを作るコマンド (`periods export`・`periods next --out`) は、先にそのパスを空のファイルで確保し、帳簿は作業用のパス `<file>.unfinished` で作り終えてから、そのパスに rename する。作りかけの帳簿がそのパスで見えることはない
  - 前に止まったときの作業用ファイルが残っていれば、削除してから作る。途中で失敗したら、確保したパスと作業用ファイル (と `-journal`) を削除する
  - 帳簿を作る処理は最後まで進めるので、その間の Ctrl-C (と SIGTERM・SIGHUP) は、作り終えてから処理する。まだパスに置いていなければ、確保したパスと作業用ファイルを削除する。置き終えていればファイルは残す。どちらも 128 + シグナル番号で終了する (シェルのループなどが中断を検知できるように)
  - 作成したことは、ファイルをそのパスに置き終えてから表示する
- 取り込むファイルは、読む前にサイズを確認する
- 1 行ずつ出す文 (一覧・通知・エラー) は、帳簿やファイルから来た文字に含まれる制御文字と改行を `\u001b`・`\u000a` のようにエスケープして出し、ターミナルの操作や行の偽装を防ぐ。CSV・HTML をそのまま出す出力 (`entries export`・`report` を標準出力へ) は、ターミナルに出すときだけ制御文字を同じ形式にし、パイプやファイルへはそのまま出す
- 拒否の理由に行の一覧が付くとき (取り込めない CSV の行など) は、`エラー: ` の行の下に 1 行ずつインデントして出す。値の中の改行と制御文字は、ほかの出力と同じくエスケープする
