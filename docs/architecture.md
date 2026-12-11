# アーキテクチャ

オープン会計のモジュール (パッケージ) の種類、モジュールの中の層、依存の向き。

- 依存関係の図: [`dependency-graph.md`](./dependency-graph.md)
- API 契約: [`api-contract.md`](./api-contract.md)
- SQLite スキーマ: [`database-schema.md`](./database-schema.md)
- レガシーなコード: [`legacy.md`](./legacy.md)

## モジュールの種類

開発中のパッケージ名は `@rubydogjp/openkk-<モジュール名>` で、npm では 1 つのパッケージ `@rubydogjp/openkk` のエントリポイント `@rubydogjp/openkk/<モジュール名>` になる ([`release.md`](./release.md))。モジュールは 6 種類あり、名前で種類が決まる。技術の名前 (React・Next・HTTP・SQLite など) はモジュール名に入れない。

| 種類        | 名前                                | 役割                                                                                                                      |
| ----------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1. 処理     | `driver`・`engine`                  | ルールと手続きと、外部に求めるポート。受付の形式も実行環境も知らない                                                      |
| 2. 受付     | `frontend-<種類>`・`backend-<種類>` | 処理をある形式で受け付ける。種類は `ui` (画面)・`cli` (コマンド)・`api` (呼び出し)                                        |
| 3. 動作環境 | `client-<環境>`・`server-<環境>`    | 受付をある環境で実行するための薄いモジュール                                                                              |
| 4. 外部接続 | `<外部>-adapter`                    | 外部 (ブラウザ・ファイル・同じプロセスのバックエンド側) との接続。外部ごとに 1 つで、その外部で満たせるポートをすべて持つ |
| 5. 共通部品 | `<ポート>-shared`                   | 外部接続のモジュールと製品が使う、外部を知らないコード。外部なしで満たせるポートはそのまま満たす                          |
| 6. 製品     | `bundle-<名前>`                     | 動作環境・外部接続・共通部品・設定を選んで組み合わせたもの。利用者から見た 1 つの製品                                     |

- `engine` は記録して答える本体で、埋め込んでもサーバーの後ろに置いても動作する。`driver` はそれを操作する側の処理で、帳票の組み立てなどのルールを持つ。`driver` がフロントエンド側、`engine` がバックエンド側
- `frontend`・`backend` は環境に依存しない面の名前、`client`・`server` はある環境で動作するものの名前。無印版は `engine` を同じプロセスで呼ぶので `server-*` がない
- 外部接続のモジュールには外部との接続だけを置く。外部を知らないコードは、ルールと手続きなら処理のモジュールに、外部接続のモジュールどうしで共通するものなら共通部品に置く。メモリは外部として数えない
- 製品の呼び名は bundle に揃える。全体の呼び名は openkk、コマンドラインツールは openkk-cli (コマンドは `openkk`)

```
packages/
├── driver                    処理 (フロントエンド側)。domain: 型と計算 (集計・帳票・減価償却・CSV)。usecases: 手続きとストア。ports: backend・platform・in-app-books・book-format
├── engine                    処理 (バックエンド側)。domain: 記録のルール。usecases: 記録の操作と所有者の確認。ports: db
│
├── frontend-ui               受付 (画面)。React の画面とデザイントークン。bindings/ にストアを画面に渡す Context と hook
├── frontend-cli              受付 (コマンド)。openkk-cli のコマンドとオプション、テキスト出力。端末とファイルは扱わない
├── backend-api               受付 (呼び出し)。契約の型 (contract.ts) と、入力を検証して engine の usecases を呼ぶ OpenkkBackendApi
│
├── client-browser            動作環境。frontend-ui をブラウザ (Next.js・PWA) で動かす。ストアを作り、画面遷移を Next で実装する
├── client-terminal           動作環境。frontend-cli を端末 (Node.js) で動かす。引数・ファイル・出力・終了コード
│
├── embedded-backend-adapter  外部接続 (同じプロセスのバックエンド側)。backend ポート。backend-api を HTTP と同じ形式で呼ぶ
├── remote-backend-adapter    外部接続 (別のプロセスのバックエンド側)。backend ポート。契約の HTTP のエンドポイントを呼ぶ。通信 (接続先・認証) は製品が渡す
├── browser-adapter           外部接続 (ブラウザ)。platform ポート。/books に無印版の帳簿の保存領域 (OPFS)・タブのロックと、db ポート・in-app-books ポート
├── file-adapter              外部接続 (ファイル)。db ポート。.openkk ファイルを node:sqlite で開く (openkk-cli 用)
│
├── db-shared                 共通部品 (db ポート)。SQL・スキーマ・マイグレーション・帳簿の判定。/memory にメモリ上の帳簿・帳簿ファイルの形式 (book-format ポート)・期間ごとの帳簿
│
├── bundle-original           製品。無印版 (会計期間ごとの帳簿をブラウザ内に保存する)
├── bundle-sim                製品。Sim版 (memory DB・固定時計・debug)
├── bundle-demo               製品。デモ版 (初期データ入りの memory DB。再読み込みで初期化)
└── bundle-cli                製品。openkk-cli (.openkk ファイルを操作する)
```

モジュール名と依存は構造のテスト (`test/package-structure.test.ts`) が検証する。モジュールはすべて `private: true` で、npm へは `@rubydogjp/openkk` に組み立てて公開する。

モジュールを追加するときは、次を更新して `npm run gen-deps` で依存関係の図を作り直す。

- ルートの workspaces、構造のテストの `allowedModules`、上の一覧
- 製品なら `scripts/dependency-graph-page.mjs` の `PRODUCTS`
- 外部接続と共通部品なら `scripts/module-ports.mjs` (外部かポート、ポートの説明 `summary`、`PORTS` の `implementedBy`)。型は `test/port-implementations.ts` が検証する

エントリポイント (`package.json` の `exports` が指す `src/index.ts` など) は公開する名前を列挙する (`export *` は使わない)。公開するのは、ほかのモジュール・クラウド版・ルートのテストと E2E が使う名前、契約の型 (`driver/src/ports/backend/types.ts`・`backend-api/src/contract.ts`)、契約テスト (`@rubydogjp/openkk-driver/backend-contract`)、利用者向けの文書が使い方として示す名前と、その型に出てくる型。公開をやめるのは破壊的変更なので、使う箇所ができてから追加する。

## 設計の原則

### 1. フロントエンド側とバックエンド側を分ける

フロントエンド側 (`driver`・`frontend-*`・`client-*`) とバックエンド側 (`engine`・`backend-*`・`server-*`) は互いのコードを import しない。接続するのは `driver` の backend ポート (`OpenkkBackendPort`) と `backend-api` の間だけで、FiscalPeriod など共通の概念は両側で別々に定義する。

- 契約の型はフロントエンド側が `driver/src/ports/backend/types.ts`、バックエンド側が `backend-api/src/contract.ts` に持つ。構造のテストは、両側にある同じ名前の型を構文木で比較し、エンドポイントの食い違いも検出する。意図して違うのは `FiscalPeriodApiArchiveStatus` だけ (driver は前の版の `archived` も読む)。片側にしかない型は比較しないので、追加するときは両側を揃える
- 両側を import してよいのは、同じプロセスで接続する `embedded-backend-adapter` と製品だけ。両側が同じ外部を使うモジュールは、エントリポイントを側ごとに分ける (`browser-adapter` はフロントエンド側、`browser-adapter/books` はバックエンド側)
- backend ポートの実装が守ることは、`driver` の契約テスト (`BACKEND_CONTRACT_CASES`) にある。マスターデータ・会計期間・仕訳・固定資産・仮締めと本締め・翌期の作成を backend ポートだけを通して検証する。テストフレームワークに依存しない関数の配列なので、「空の利用者で開く」関数を渡せばどの実装でも実行できる。このリポジトリでは、埋め込みの実装・HTTP の経路 (`remote-backend-adapter`)・期間ごとの帳簿 (`test/books-backend-contract.test.ts`)・ファイルの帳簿 (`bundle-cli`) で実行している

### 2. ポートと実装

処理のモジュールが外部に求めるものは、すべてポート (interface) として定義する。ポートは機能で分ける (driver が backend・platform・in-app-books・book-format、engine が db)。外部接続のモジュールはポートではなく接続先の外部で分け、その外部で満たせるポートをすべて持つ。どのエントリポイントがどのポートを満たすかは `scripts/module-ports.mjs` の `PORTS` に書き、`test/port-implementations.ts` が型で検証する。一覧は [`dependency-graph.md`](./dependency-graph.md) の「ポートと実装」。

- 外部なしで満たせるポート (メモリ上の db ポート、帳簿ファイルの形式) は共通部品が満たす。共通部品は外部接続のモジュールなどが内部で使う部品なので、依存関係の図には出さない
- バックエンド側を別のプロセス (サーバー) に置く製品は、`embedded-backend-adapter` の代わりに `remote-backend-adapter` を使い、通信 (接続先・認証) を渡す
- 実行環境に依存する機能は platform ポートに集める (アプリのインストール、オフラインキャッシュ、key-value 保存、ファイル保存、外部 URL・認証リダイレクトへの遷移、印刷)。画面は `usePlatformAdapter` を、手続きは渡されたポートを使い、`window` や `navigator` を直接使わない。別の環境 (ネイティブアプリなど) で動かすときは、`browser-adapter` と同じ位置にその環境の外部接続のモジュールを追加する
- 製品ごとに異なる機能は `createOpenkkDriver` の引数にし、ない製品では `null` を渡す。帳簿ファイルのバックアップと取り込み (`OpenkkBookFiles`) は、ルールと手続きを driver が持ち、データの持ち方で 2 つの実装を用意する。無印版は `createInAppBookFiles` に in-app-books ポートを、バックエンドの向こうにデータがある製品は `createRecordsBookFiles` に backend ポートと book-format ポートを渡す

### 3. モジュールの中は 4 層

フロントエンド側もバックエンド側も同じ 4 層で説明できる。inbound の層が受付のモジュールで、残りの 3 層は処理のモジュールの中にある。

| 層       | 役割                         | フロントエンド側              | バックエンド側        |
| -------- | ---------------------------- | ----------------------------- | --------------------- |
| inbound  | 外部から呼ばれる受付         | `frontend-ui`・`frontend-cli` | `backend-api`         |
| usecases | 手続き                       | `driver/src/usecases`         | `engine/src/usecases` |
| domain   | ルール。何も呼ばない         | `driver/src/domain`           | `engine/src/domain`   |
| ports    | 外部に求めるもの (interface) | `driver/src/ports`            | `engine/src/ports`    |

```
inbound → usecases → domain
          usecases → ports
```

- 処理のモジュールはフレームワークも環境の仕組みも持たない (依存パッケージがない)
- 受付のモジュールにはその形式のための技術 (`frontend-ui` の React) が、動作環境と外部接続のモジュールには環境の仕組みが入る
- `frontend-ui` は Next を import しない。画面遷移 (現在地・遷移・リンク・ドロワーの「戻る」の履歴) は `OpenkkRouting` として動作環境に求め、`client-browser` が Next で実装する (`nextRouting`)。処理と受付のモジュールは `window.history`・`location` を直接使わない
- 層の向きは、モジュールの中のフォルダ (`domain`・`ports`・`usecases`、`frontend-ui` の `bindings`) をもとに構造のテストが検証する

### フロントエンド側の手続きとストア

`driver/src/usecases` は 2 種類のものを持つ。どちらも React に依存しない。

- **状態を持たない関数**: 利用者の 1 つの操作 (`loadEntryRecords`・`applyJournalTableChanges`・`importEntryRecords`・`carryOverFromBackend` など)。backend ポートを受け取って呼ぶ。`frontend-cli` はこれを直接呼ぶ。`planJournalImport`・`formatJournalExport`・`buildFinalClosingPayload` は画面とコマンドが同じものを使う
- **ストア**: 上の関数を包み、結果を保持する。形式は `{ getState(), subscribe(listener) }` (`ReadableState`) で、`getState()` は内容が変わるまで同じ値を返す
  - `today` (日付。日付が変わると通知する)
  - `maintenance` (メンテナンスの状態。backend ポートのメンテナンスのエラーを監視する)
  - `app` (利用者・会計期間の一覧・選択中の期間。401 でサインアウトする)
  - `entries`・`assist` (`app` の変化に合わせて仕訳・固定資産を読み直す)

`createOpenkkDriver(config, { backend, platform, createBookFiles })` がストアを作って接続する。作るだけでは何も呼ばず、`start()` で保存済みの値 (利用者・選択中の期間) を復元して読み込みを始める。ストアを作るのは製品の側で、ブラウザの製品では `client-browser` の `OpenkkAppProviders`。openkk-cli はストアを使わない。

`frontend-ui/src/bindings` はストアを React に渡すだけの薄い層にする。`OpenkkDriverProvider` が driver を Context に入れ、`useOpenkkAppState`・`useOpenkkEntries` などの hook が `useSyncExternalStore` でストアを読む。手続きや非同期処理は置かない (構造のテストが検証する)。ブランド (`BrandConfig`) と差し込みの表示 (callout) は画面の設定なので、React の Context として `frontend-ui` に置く。

設定は `OpenkkConfig` に定義し、画面では `useOpenkkConfig` で取得する。日付は `useOpenkkToday` で購読する。

### 4. どの製品も同じ並びで作る

クラウド版 (HTTP 経由の独自バックエンド) と手元に置く版 (無印版・openkk-cli) は、同じモジュールの並びで作る。違うのは backend ポートの実装 (別のプロセスか同じプロセスか) と、バックエンド側の実装言語だけ。

```
クラウド版:  画面 → backend ポート → remote-backend-adapter   → サーバー (受付・処理) → サーバーの DB
無印版:      画面 → backend ポート → embedded-backend-adapter → backend-api → engine → db ポート (browser-adapter/books → ブラウザ内の帳簿)
openkk-cli:  コマンド → backend ポート → embedded-backend-adapter → backend-api → engine → db ポート (file-adapter → .openkk ファイル)
```

- フロントエンド側は保存先の形式を知らない。無印版が会計期間ごとに帳簿を分けているのは db ポートの実装の中のことで、期間の一覧・追加・翌期の作成・引き継ぎは、どの製品でも同じ `OpenkkBackendPort` の呼び出しになる
- 製品は動作環境と外部接続を選んで接続するだけにする。埋め込みの製品は `createOpenkkBackendApi(db, config)` でバックエンド側を組み立て、`createOpenkkEmbeddedBackendAdapter` で backend ポートにする。ルールによる拒否ではない予期しない失敗は、呼び出し元には詳細を出さない 500 (`OpenkkApiErrorResponse`) として返し、原因は製品が渡す報告先 (画面の製品は `console.error`、openkk-cli は `エラー: ` の行) に渡す
- `frontend-cli` は Node の機能を import しない。ファイルの読み書きと別の帳簿を開くことは `client-terminal` から受け取る (`CliFiles`・`CliBooks`)
- アイコンは完成した画像を製品に置く (このリポジトリでは作らない)。製品ごとの `app/` の `icon.svg`・`favicon.ico`・`apple-icon.png` と、`public/icons/`・`public/images/` の PNG

## 認証

ユーザーは `OpenkkUser = EmbeddedUser | CustomUser` (`driver` の `user.ts`) で表し、`config.authMode` で動作を選ぶ。

- `embedded` (Sim版・デモ版・無印版): 固定の `EmbeddedUser` 1 名で起動時に自動でサインインする。サインアウトはできない (`userCanSignOut` が `false`)
- `custom`: Google 認証などで実際のユーザー (`CustomUser`) を扱う派生製品向け。独自バックエンドは `OpenkkBackendApi.auth` を実装する

実装手順は [`authentication.md`](./authentication.md)。

### 所有者の確認

所有者の確認は `engine` の usecases の不変条件とする。会計期間に属するリソース (entries / fixedAssets / closings など) は、会計期間かエンティティの `userId` を確認してから DB を操作する。所有者の異なるリソースは存在しない場合と同じエラーにし、識別子の有無を他のユーザーに漏らさない。

- `backend-api` も、URL の会計期間と子リソースの関係、会計期間の段階、入力形式を検証する。これは呼び出しの境界の検証で、`engine` の所有者の確認を省く理由にはしない。`engine` の usecases を直接使う独自の受付でも同じ境界が保たれる
- 新しく入る値のルール (期間は 1 年以内、取引先と区分は仕訳で 1 つ、再振替の仕訳を 2 度選ばない、減価償却する科目と 2 年以上の耐用年数) も `engine` の usecases が検証する
- 入力のルールは `engine` の domain が持ち、呼び出しの境界 (`backend-api`) と DB の境界 (`db-shared`) の両方がそれを呼ぶ。境界の検証関数は入力を `unknown` で受け取り、assertion signature で型を絞る
- 本締めでは `engine` の usecases が保存済みデータから自動の仕訳を再計算して照合する。本締め後の帳票・分析は保存済みの仕訳を使う

## DB スキーマとマイグレーション

`engine` の ports に DB 操作の契約と保存の型を置き、SQL・保存処理・DDL は共通部品 `db-shared` が持つ。テーブルの構造は [`database-schema.md`](./database-schema.md)。DB の実装を差し替えるときは `OpenkkDbPort` を実装し、DDL はその実装の中で管理する。

- 帳簿を開くときは、どの保存先でも `db-shared` が帳簿かどうかを判定し (`assertOpenkkBook`)、`runMigrations()` を呼ぶ。`file-adapter` は、オープン会計の帳簿でない SQLite とスキーマのバージョンが読めない帳簿を 400 で拒否し、ファイルを変更しない。空のファイルと存在しないファイルには新しい帳簿を作る
- SQLite の単一接続では、トランザクションに別の操作が混ざらないよう、読み取りを含むポートの呼び出しを直列化する (`engine` の `createOperationQueue`・`serializePortOperations`)。期間ごとの帳簿 (`openPeriodBooks`) は、db ポートの呼び出しと帳簿の操作 (取り込み・バックアップ) を同じキューに並べる
- 仕訳の一括取り込み (`importMany`) は `localId` 単位で冪等で、トランザクションの中で行う
- 仕訳は日付・作成時刻・挿入順 (`rowid`) で並べる。一括で入れた仕訳は作成時刻が同じになるので、元の順のまま読める。`VACUUM`・書き出し・帳簿の作り直しのあとも順序は変わらない
- CSV の上書き (`entries.applyChanges`) は、バックエンド側が 1 つのトランザクションで削除 → 変更 → 追加の順に適用し、1 件でも拒否されたら何も変更しない

## 帳簿ファイル (無印版)

無印版はデータをブラウザ内 (OPFS の `openkk-books/`) に保存する。1 つの会計期間を 1 冊の帳簿 (`.openkk`、SQLite) にし、利用者は「バックアップ」でその期間の帳簿をファイルに書き出す。同じファイルを openkk-cli でも扱える。

- **帳簿 1 冊** (`db-shared/memory` の `openMemoryBook`): 帳簿のバイト列を SQLite Wasm のメモリ上に開き (`sqlite3_deserialize`)、`OpenkkDbPort` を返す。変更のあとに `onChange` で通知し、`exportBytes()` でバイト列に戻す
- **期間ごとの帳簿** (`db-shared/memory` の `openPeriodBooks`): 保存領域 (`BookStore`) の帳簿をすべて開き、1 つの `OpenkkDbPort` にまとめる。期間の ID で帳簿に振り分け、日付の重複は帳簿をまたいで検証する。翌期の作成と引き継ぎは、引き継ぎ元の帳簿を圧縮保存と同じ形式で読んで引き継ぎ先の `applyCarryoverFromArchive` に渡す。`runDbPortConformance` で、1 つの DB に全期間を置く実装と同じ動作になることを検証している
- **保存**: 変更した帳簿は操作のあとに保存領域へ丸ごと書く。帳簿を変える操作は、書き込みが終わってから完了する (`waitingAfterChanges`。画面が成功を表示した時点で保存されている)。書けなかったときは操作を失敗にせず、通知で伝える。1 期間 3,000 件の仕訳で書き込みの待ちは約 0.05 秒。保存の状態は `<html data-openkk-storage>` に出す
- **起動時の読み込み**: 帳簿ごとに期間・仕訳・固定資産まで読んで検証する (`readBookRecords`)。内容が原因で読めない帳簿 (破損・新しい版で作られた・ルールに合わない・同じ期間が 2 冊) はスキップして起動し、ファイルは残す。同じ期間が 2 冊あれば `last_changed_at` の新しい方を使う。保存領域が読めない・メモリ不足など内容と関係のない失敗では起動を止める (`isBookContentError`)
- **書き込みの手順** (`browser-adapter/books` の `inAppBookStore`): worker の sync access handle で書く (Safari でも書けるように)。一時ファイル (`.next`) を書き終えてから準備済みの印 (`.ready`) を置き、本体を書いてから両方を消す。一覧を読むときに印が残っていれば一時ファイルから本体を復元する。新しい帳簿の書き込みに失敗したら、本体・一時ファイル・印を消してから失敗を返す (`writeNewBook`)
- **1 つのタブだけで動作**: 起動時に Web Lock (`openkk-books`) を取り、取れなければ別のタブが閉じるのを待つ。そのあと `navigator.storage.persist()` を要求する。この順序 (ロック → 永続化の要求 → 前の版の移行 → 帳簿を開く) は `openInAppBooksInOrder` が持つ。起動の段階は `<html data-openkk-boot>` に出し、E2E は待ち時間ではなくこの属性を待つ

### 最終更新時刻

帳簿は `openkk_meta` の `last_changed_at` (ミリ秒) に最終更新時刻を持つ。`db-shared` の `runInTransaction` が、行を変更したトランザクションの中で更新する (前の値より必ず大きくする)。openkk-cli の変更でも更新され、読み取りだけの操作とロールバックした操作では変わらない。不正な値を持つ帳簿ファイルは開かない。

### バックアップと取り込み

driver の `createInAppBookFiles` が `OpenkkBookFiles` を作り、画面は `useOpenkkBookFile` / `useOpenkkBookFiles` で使う。

- **バックアップ**: 今の期間の帳簿を `<期間名>.openkk` として渡す (platform ポートの `files.saveBookFile`)。`showSaveFilePicker` があれば選んだファイルに書き、なければスマートフォンは共有シート、それ以外はダウンロード。成功したら、そのときの `last_changed_at` と日時を localStorage (`openkk.book-save:<期間ID>`) に記録する。ダウンロードはファイルが保存されたか分からないので、そのことを通知で伝える
- **未バックアップの表示**: 帳簿の `last_changed_at` が記録と違えば「未バックアップ」とし、前回のバックアップ (なければ期間の作成日) から 30 日たっていれば通知する
- **取り込み**: 取り込みは復元で、今のデータと混ぜない。ファイルの期間ごとに、既存の期間との関係で処理を分ける (`inspectBookFile`・`bookImportCase`)
  - 同じ ID の期間も日付の重なる期間もない: 新しい期間として追加する
  - 同じ ID の期間がある: `last_changed_at` と記録が同じなら何もしない。違えば「ファイルでの上書き」で確認してから上書きする
  - ID は違うが開始日・終了日が同じ: 別に作られた帳簿として、確認してから上書きする
  - 同じ ID の期間が読めない帳簿: 確認してから上書きする (新しい版で作られた帳簿は上書きしない)
  - それ以外の日付の重なり (読めない帳簿の期間との重なりを含む): 取り込まない
- **ファイルの検証**: ファイルのバイト列をそのまま保存しない。64MB (`MAX_BOOK_FILE_BYTES`) を超えるファイルと、期間が 100 (`MAX_FISCAL_PERIODS_IN_A_BOOK_FILE`) を超えるファイルは拒否する。内容を検証しながら読み、期間ごとに帳簿を作り直し (`splitBookFile` → `rebuildBookFileBytes`)、作り直した帳簿を読み直して元の記録と一致することを確認してから保存する。トリガーかビューを持つファイルは拒否し、開くときは `PRAGMA trusted_schema = OFF` にする
- 取り込みのあとはページを読み直し、取り込んだ期間を選択した状態で始める
- 「開く」で選んだファイルが zip なら前の版の圧縮済みファイルとして、前の版の DB (スキーマのバージョン 5 まで) なら移行と同じ処理で取り込む

通知は画面の下に重ねて表示し、余白や要素の位置は変えない。スクロールする一覧 (期間選択・仕訳・シート・固定資産) の下には、通知 1 件分の余白 (`listEndRoom`) を常に置く。

### 帳簿ファイルとしてデータを持たない製品のバックアップ

Sim版・デモ版 (クラウド版も同じ形) は、driver の `createRecordsBookFiles` でバックアップを作る。

- **保存**: backend ポートから会計期間・仕訳・固定資産を読み、book-format ポート (`db-shared/memory` の `bookFormat`) で帳簿ファイルを組み立てる。ID と作成・更新時刻はそのまま保つ (デモ版だけは、誰が開いても期間の ID が同じなので、書き出すたびに付け直す)。所有者は無印版と openkk-cli が使う ID (`PORTABLE_BOOK_OWNER_USER_ID`) に揃えるので、無印版にも取り込める
- **取り込み**: ファイルを検証しながら読み、既存の期間と日付が重ならなければ新しい期間として追加する (`fiscalPeriods.importArchived`)。重なれば取り込まず、上書きはしない。複数の期間を含むファイルの途中で拒否されたら、追加した期間を削除して元に戻す
- バックアップの状態は記録しない (`saveTracking: null`)。取り込みのあとはページを読み直さず、期間の一覧を読み直す

### 前の版の帳簿の移行

26.3 までの無印版は、すべての期間を OPFS の SAHPool (`.openkk/` の `/openkk.sqlite3`) の 1 つの DB に置いていた。新しい版は起動時にその DB を書き出し (`exportLegacyDbBytes`)、期間ごとの帳簿に分けて (`splitLegacyBookFilePeriods`) 保存する (`bundle-original/app/legacy/legacy-book.ts`)。期間の ID は変えない。関係するコードの一覧は [`legacy.md`](./legacy.md)。

- 前の DB は削除しない (26.3.1 に戻しても開けるように)。読めた期間をすべて書けたら OPFS の直下に印 (`openkk-legacy-book-moved`) を置き、2 度は移さない。途中で止まったら、次の起動でもう一度すべてを移す
- 前の版のタブが開いていると DB のロックが取れないので、そのタブが閉じるまで待つ
- 26.1.0〜26.1.5 の利用者 ID (`openkk-prod-user`) の期間は、所有者を今の利用者に書き換えて移す
- 本締め前の期間に今のルールに合わない仕訳・再振替・固定資産があれば、それだけを除いて移し、除いた仕訳を localStorage に保存して CSV で渡す。本締めした期間はルールに合わない値があれば移さない
- 内容が原因で読めない期間はスキップして、ほかの期間を移して起動する。内容が原因と分からない失敗 (メモリ不足・SQLite の読み込み失敗など) では、印を置かずに起動を止める (次の起動でやり直す)
- 移せなかった期間は localStorage (`openkk.legacy-book.unmoved-fiscal-periods`) に記録し、期間選択に「破損」の行として表示する
- 移行のあとも、起動のたびに前の版の DB を読み直し (書き込まない)、前の版で変更された期間を「移し直す」で移し直せる (期間ごとの行の指紋で変更を検出する)
- 前の版の DB は、そのまま 1 つのファイル (`前の版のデータ.openkk`) に保存できる。SQLite を読み込めないときも保存領域のファイルをそのまま読む
- 前の版の DB を書き出せないときは、DB と journal をメモリ上に写して SQLite に復元させてから書き出す。前の版の DB と取り込む帳簿ファイルは、読む前に `PRAGMA integrity_check` を実行し、索引の問題があればコピーの上で `REINDEX` する

起動に失敗した画面には、原因に合わせた 1 文 (`browserBootFailureOf`。http のアドレス、プライベートウィンドウなど) と、保存されている帳簿を `帳簿.zip` にまとめて保存する操作、必要なら前の版のデータを保存する操作 (`findBootRescues`) を表示する。

## PWA とオフラインキャッシュ

- 3 つの製品の `next.config.ts` は、`turbopack.resolveAlias` で `./sqlite3-worker1.mjs` を空のモジュールに差し替える。sqlite-wasm がこのファイルを参照し、Turbopack が build で辿れないため (openkk は Worker1 API を使わない)
- 無印版の Service Worker は静的エクスポートを事前にキャッシュする。元は `scripts/service-worker.template.js` で、`gen-service-workers.mjs` が `public/sw.js` を生成する。Sim版とデモ版は Service Worker を登録しない
- アプリシェル (`PRECACHE_URLS`) は 1 つでも取得できなければインストールを完了せず、直前のオフラインシェルを維持する。`/404.html` も事前にキャッシュし、オフラインで存在しないページを開いたときに返す。HTML から見つけた同一オリジンのアセットは、取得できなくてもインストールを続ける
- ドキュメントと manifest は network-first、静的アセットは cache-first。5xx とネットワーク障害だけキャッシュにフォールバックし、4xx はそのまま返す
- 各ビルドは `NEXT_PUBLIC_BUILD_ID` を Service Worker の URL の `v` クエリに入れる。ページは自分のビルドを Service Worker に知らせ (`openkk-page-build`)、Service Worker は画面遷移で読む RSC をそのページのビルドのキャッシュから返す (デプロイの直後に、ページと違うビルドの RSC を返さないため)。古いビルドのキャッシュは、開いているページと待機中の Service Worker のビルドを除いて削除する
- 各アプリの `public/THIRD_PARTY_NOTICES.txt` は、ルートの `THIRD_PARTY_NOTICES.md` のコピー (`gen-third-party-notices.mjs` が生成し、`check:generated` が検証する)
- `beforeinstallprompt` は画面の描画前に発生することがあるので、`browser-adapter` が読み込み時に購読して保持する。無印版のインストール画面 (`BrowserStorageInstallPage`) は、ホーム画面に追加して使うよう案内する。データを残さない製品とクラウド版は `InstallPage` を使う

## テスト

| 種類                 | ツール     | 対象                                                                                                                                                            |
| -------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ユニット             | vitest     | ドメインロジック・パーサー・DB の実装                                                                                                                           |
| db ポートの契約      | vitest     | `runDbPortConformance` (`engine/test-support/db-port-conformance.ts`) を、`db-shared` のメモリ上の db ポート・帳簿 1 冊・期間ごとの帳簿と `file-adapter` で実行 |
| backend ポートの契約 | vitest     | `BACKEND_CONTRACT_CASES` を、埋め込みの実装・期間ごとの帳簿・ファイルの帳簿で実行                                                                               |
| パッケージ構造       | vitest     | モジュールの種類・名前・エントリポイントごとの側・ポートの実装の宣言                                                                                            |
| E2E                  | Playwright | Sim版の操作と、無印版・デモ版の静的エクスポート・帳簿の保存。締め処理では仮の帳票・確定の帳票・概要図の一致を画面で検証                                         |

- `npm run test:e2e` は Sim版をポート 4306 で起動して実行する。`npm run test:e2e:export` は無印版を静的エクスポートして検証する
- バックアップ・取り込み・前の版からの移行は `books.spec.ts`。書き出したファイルは `file-adapter` (openkk-cli と同じ方法) で読んで検証する。前の版の帳簿は、前の版と同じスキーマ (5) の DB をテストの中で OPFS に置いて検証する
- 帳簿の保存は WebKit と Firefox でも検証する (`original-webkit`・`original-firefox`)
- 静的エクスポートを配信するテスト用サーバー (`e2e/serve-export.mjs`) は、本番 (Firebase Hosting) と同じリダイレクトとヘッダー (無印版の COOP・COEP) にする
- 生成物・全 workspace・全アプリ・E2E をまとめた検証は `npm run check:full`
- `OpenkkDbPort` の実装を追加したら `runDbPortConformance` で検証する。conformance は npm に公開しないので、外部の実装はこのリポジトリを参照する
