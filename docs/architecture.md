# Architecture

オープン会計 のモジュール (パッケージ) の種類、モジュールの中の層、依存の向きの解説。
依存グラフ: [`dependency-graph.md`](./dependency-graph.md)
API 契約: [`api-contract.md`](./api-contract.md)
レガシーなコードの一覧: [`legacy.md`](./legacy.md)
SQLite スキーマ: [`database-schema.md`](./database-schema.md)

## モジュールの種類

ここに出る名前は、すべて openkk の中の名前で、開発の中では `@rubydogjp/openkk-<モジュールの名前>`、npm では 1 つにまとめた `@rubydogjp/openkk` のエントリポイント `@rubydogjp/openkk/<モジュールの名前>` になる ([`release.md`](./release.md))。モジュールは 6 種類あり、名前を見ればどの種類かが決まる。技術の名前 (React・Next・HTTP・SQLite など) はモジュールの名前に入れない。

| 種類        | 名前                                | 役割                                                                                                                                                                     |
| ----------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. 処理     | `driver`・`engine`                  | 決まりと手続きと、外に求めるポート。受付の形も、動かす場所も知らない。`driver` がフロントエンド側、`engine` がバックエンド側                                             |
| 2. 受付     | `frontend-<種類>`・`backend-<種類>` | 処理を、ある形で受け付けるもの。種類は `ui` (画面)・`cli` (コマンド)・`api` (呼び出し)。場所は知らない                                                                   |
| 3. 動作環境 | `client-<環境>`・`server-<環境>`    | 受付を、ある環境で動かすための薄いモジュール                                                                                                                             |
| 4. 外部接続 | `<外部>-adapter`                    | 外部とつなぐモジュール。外部は環境の仕組み (ブラウザ・ファイル) と、もう一方の側 (同じプロセスのバックエンド側)。外部ごとに 1 つで、その外部で満たせるポートをすべて持つ |
| 5. 共通部品 | `<ポート>-shared`                   | 外部接続のモジュールと製品が使う、外部を知らないコード。外部なしで満たせるポートは、共通部品がそのまま満たす                                                             |
| 6. 製品     | `bundle-<名前>`                     | 動作環境と、外部接続と、共通部品と、設定を選んで束ねたもの。利用者から見た 1 つの製品                                                                                    |

- `engine` は、記録して答える本体。埋め込んでも、サーバーの後ろに置いても動く。`driver` は、それを操る側の処理で、帳票の組み立てなどの決まりを持つ。
- `frontend`・`backend` は、処理の外に向いた面の名前で、環境に依存しない。`client`・`server` は、ある環境で動いているものの名前。無印版は `engine` を同じプロセスで呼ぶので、`server-*` がない。
- 外部接続のモジュールには外部とのつなぎだけを置く。外部を知らないコードは、決まりと手続きなら処理のモジュールに、外部接続のモジュールどうしで共通するものなら共通部品に置く。メモリは外部として数えない。
- 製品 (版) の呼び名は bundle にそろえる。全体の呼び名は openkk、コマンドラインの道具は openkk-cli (コマンドは `openkk`)。

```
packages/
├── driver                    処理 (フロントエンド側) — domain: 型と計算 (集計・帳票・減価償却・CSV)。usecases: 手続きと共有する状態 (帳簿のファイルへのバックアップと取り込みを含む)。ports: backend・platform・in-app-books・book-format
├── engine                    処理 (バックエンド側) — domain: 記録の決まり。usecases: 記録の操作と持ち主の確かめ。ports: db
│
├── frontend-ui               受付 (画面) — React の画面とデザイントークン。bindings/ に、driver の共有する状態を画面に結ぶ Context と hook
├── frontend-cli              受付 (コマンド) — openkk-cli のコマンドの表。コマンドとそのオプション、文字での出力。端末もファイルも知らない
├── backend-api               受付 (呼び出し) — 契約の型 (contract.ts) と、入力を確かめて engine の usecases を呼ぶ OpenkkBackendApi
│
├── client-browser            動作環境 — frontend-ui をブラウザ (Next.js・PWA) で動かす配線。共有する状態を作り、画面の移動を Next で実装する
├── client-terminal           動作環境 — frontend-cli を端末 (Node.js) で動かす。引数の読み取り・ファイル・出力・終了コード
│
├── embedded-backend-adapter  外部接続 (同じプロセスのバックエンド側) — backend ポート。同じプロセスの backend-api を、HTTP と同じ形の受け渡しで呼ぶ
├── browser-adapter           外部接続 (ブラウザ) — platform ポート (インストール・オフライン・保存・ファイルの保存と保存の窓・画面の移動・印刷)。バックエンド側のエントリポイント /books に、無印版の帳簿の置き場 (OPFS)・1 タブの鍵・消されない依頼と、それにつないだ期間ごとの帳簿 (db ポート・in-app-books ポート)
├── file-adapter              外部接続 (ファイル) — db ポート。パソコンのファイルの .openkk を node:sqlite で開く（openkk-cli 用・ベータ）
│
├── db-shared                 共通部品 (db ポート) — SQL・スキーマ・移行・最後に変えた時刻・帳簿かどうかの確かめ。/memory に、帳簿 1 冊をメモリの上に開く所・帳簿のファイルの形 (book-format ポート)・メモリの上の db ポート (Sim版・デモ版)・会計期間ごとの帳簿の振り分け (置き場は受け取る)
│
├── bundle-original           製品 — 無印版（会計期間ごとの帳簿をブラウザの中に置き、「バックアップ」でファイルに書き出す）
├── bundle-sim                製品 — Sim版（memory DB・固定時計・debug）
├── bundle-demo               製品 — デモ版（seed 済み memory DB・再読み込みで初期化）
└── bundle-cli                製品 — openkk-cli（ベータ。コマンドは openkk。ディスクの上の .openkk を操作する）
```

モジュールの名前と依存は `test/package-structure.test.ts` が確かめる (ライブラリのモジュールは、ほかのモジュールの値を自分のエントリポイントから出し直さない)。モジュールはどれも `private: true` で、npm へは `@rubydogjp/openkk` に組み立てて出す ([`release.md`](./release.md))。モジュールを足すときは、ルートの workspaces、構造のテストの `allowedModules`、上のモジュールの一覧も更新し (製品なら依存図の呼び名と並び `PRODUCTS` も `scripts/dependency-graph-page.mjs` に足す。外部接続と共通部品なら、外部かポートを `scripts/module-ports.mjs` に足し (ポートには依存図の注に出る説明 `summary` も書く)、満たすポートを `PORTS` の `implementedBy` に書いて `test/port-implementations.ts` で型を確かめる)、`npm run gen-deps` で [`dependency-graph.md`](./dependency-graph.md)・`dependency-graph.html`・`dependency-graph.svg` を作り直す。

モジュールのエントリポイント (`package.json` の `exports` が指す `src/index.ts` など) は、公開する名前を一覧で書く (`export *` で中のファイルを丸ごと出さない。構造のテストが確かめる)。公開するのは、ほかのモジュール (テストを含む)・クラウド版・ルートのテストと E2E が使う名前、backend ポートの契約の型 (`driver/src/ports/backend/types.ts`・`backend-api/src/contract.ts`)、契約テストの道具 (`@rubydogjp/openkk-driver/backend-contract`)、利用者向けの文書 (この文書・[`api-contract.md`](./api-contract.md)・[`authentication.md`](./authentication.md)・[`theming.md`](./theming.md)) が使い方として示す名前と、それらの型に出てくる型。公開をやめるのは壊す変更になるので、足すときは使う所ができてから足す。

## 設計原則

### 1. フロントエンド側とバックエンド側を分ける

フロントエンド側 (`driver`・`frontend-*`・`client-*`) とバックエンド側 (`engine`・`backend-*`・`server-*`) は、互いのコードを読み込まない。つながるのは `driver` の backend ポート (`OpenkkBackendPort`) と `backend-api` の間だけ。FiscalPeriod など共通する概念は両側で独立に定義する。

契約の型は、フロントエンド側が `driver/src/ports/backend/types.ts`、バックエンド側が `backend-api/src/contract.ts` に持つ。構造のテスト (`test/package-structure.test.ts`) は、両側にある名前の型と interface を、選べる値の型 (`FiscalPeriodApiPhase` など) も含めて全部、構文木で本文を比べ、境界の型の名前とエンドポイントの食い違いも見つける。わざと違うのは `FiscalPeriodApiArchiveStatus` だけ (driver は前の版の `archived` も読む)。片側にしかない型は比べないので、足すときは両側を手で合わせる。

両側を読み込んでよいのは、同じプロセスでつなぐ外部接続 (`embedded-backend-adapter`) と、製品だけ。両方の側が同じ外部を使う外部接続のモジュールは、エントリポイントを側ごとに分ける (`browser-adapter` はフロントエンド側、`browser-adapter/books` はバックエンド側)。フロントエンド側のポートをバックエンド側のエントリポイントが満たすとき (in-app-books ポートを `browser-adapter/books` と `db-shared/memory` の `openPeriodBooks`、book-format ポートを `db-shared/memory`) は、互いを読み込まずに形だけを合わせ、製品がつなぐ。構造のテストがエントリポイントごとに確かめる。

backend ポートの実装が守ることは、`driver` の契約テスト (`@rubydogjp/openkk-driver/backend-contract` の `BACKEND_CONTRACT_CASES`) に書いてある。マスターデータ・会計期間・仕訳・固定資産・仮締めと本締め・次期の作成について、backend ポートだけを通して確かめる。本締めでは、フロントエンド側が作った締めの仕訳 (`buildFinalClosingPayload`) をバックエンド側が受け入れることまで見る。テストの枠組みに頼らない関数の並びなので、どの実装でも「空の利用者で開く」関数を渡せば通せる。このリポジトリでは、埋め込み (`embedded-backend-adapter` + `db-shared/memory` のメモリの上の db ポート)、無印版の期間ごとの帳簿 (`db-shared/memory` の `openPeriodBooks`。`test/books-backend-contract.test.ts`)、ファイルの上の帳簿 (`bundle-cli`) に通している。HTTP 越しの実装も同じものに通す。

### 2. ポートと実装

処理のモジュールが外に求めるものは、すべてポートとして interface で定める。ポートは機能で分ける (driver が backend・platform・in-app-books・book-format、engine が db)。外部接続のモジュールは、ポートではなくつなぐ外部で分け、`<外部>-adapter` と名付ける。1 つのモジュールが、その外部で満たせるポートをすべて持つ。どのエントリポイントがどのポートを満たすかは `scripts/module-ports.mjs` の `PORTS` に書き、`test/port-implementations.ts` が型で確かめる。一覧は [`dependency-graph.md`](./dependency-graph.md) の「ポートと実装」にある。

外部接続のモジュールには外部とのつなぎだけを置く。外部接続のモジュールどうしで共通するコードは共通部品 `<ポート>-shared` に置き、外部接続のモジュールはそれを使う。外部なしで満たせるポート (メモリの上の db ポート、帳簿のファイルの形) は、共通部品がそのまま満たす。共通部品は外部接続のモジュールなどが中で使う部品なので、依存図には出さない。

HTTP 越しのバックエンドは、`embedded-backend-adapter` と同じ位置で backend ポートを実装して差し替える。

実行環境に依存する機能は platform ポートに集める。対象はアプリのインストール、オフラインキャッシュの登録、key-value 保存、ファイル保存 (ダウンロードと、帳簿のファイルを保存の窓で選んだ所に書く `saveBookFile`)、外部URL・認証リダイレクトの遷移、印刷 (`print.open`)。画面は `usePlatformAdapter` 経由で、手続きは渡されたポートを通して呼び、`window` や `navigator` を直接触らない。ネイティブアプリなど別の環境で動かす場合は、`browser-adapter` と同じ位置にその環境の外部接続のモジュールを足し、`createOpenkkDriver` に渡す。ポップオーバーの外側クリック検知など、Web ビューである限り共通の DOM 操作は画面に残す。

製品ごとに足す機能は、`createOpenkkDriver` に渡す物の 1 つにし、ない製品では `null` を渡す。帳簿をファイルにバックアップする・取り込む機能 (`OpenkkBookFiles`) は、決まりと手続き (左上の「バックアップ」・30 日の知らせ・取り込みの場合分け・前の版の扱い) を driver が持ち、データの持ち方で作り方を 2 つ用意する。ブラウザの中に帳簿を置く無印版は `createInAppBookFiles` に in-app-books ポート (アプリの中の帳簿。`browser-adapter/books` が満たす) を渡し、バックエンドの向こうにデータがある製品は `createRecordsBookFiles` に backend ポートと book-format ポート (帳簿のファイルの形。`db-shared/memory` の `bookFormat` が満たす) を渡す。どちらも、保存の窓は platform ポートの `files.saveBookFile` を使う。バックアップの状態を覚えておく部分 (`saveTracking`: 左上の「バックアップ」・30 日の知らせ・ブラウザの中に保存できなかったときの知らせ) は、帳簿を手元に置く製品だけが持つ。製品は、作る関数を `createBookFiles` として渡す。driver は、自分が包んだ backend ポート (401 でサインアウトし、メンテナンスを見張る) を渡してそれを呼ぶので、バックアップと取り込みの呼び出しも同じ見張りを通る。

### 3. モジュールの中は 4 層

フロントエンド側もバックエンド側も、同じ 4 層で説明できる。inbound の層にあたるのが受付のモジュールで、残りの 3 層は処理のモジュールの中にある。

| 層       | 役割                                                             | フロントエンド側              | バックエンド側        |
| -------- | ---------------------------------------------------------------- | ----------------------------- | --------------------- |
| inbound  | 外から呼ばれる受付                                               | `frontend-ui`・`frontend-cli` | `backend-api`         |
| usecases | 手続き                                                           | `driver/src/usecases`         | `engine/src/usecases` |
| domain   | 決まり。何も呼ばない                                             | `driver/src/domain`           | `engine/src/domain`   |
| ports    | 外に求めるもの (interface)。実装は外部接続と共通部品のモジュール | `driver/src/ports`            | `engine/src/ports`    |

```
inbound → usecases → domain
          usecases → ports
```

- 処理のモジュール (`driver`・`engine`) は、フレームワークも環境の仕組みも持たない (依存するパッケージがない)。
- 受付のモジュールには、その形のための技術が入る (`frontend-ui` の React)。動作環境と外部接続のモジュールには、環境の仕組みが入る。
- `frontend-ui` は Next を読み込まない。画面の移動 (今いる場所・移る・リンク・開いている窓の「戻る」の履歴・窓を閉じる) は `OpenkkRouting` という形で動作環境のモジュールに求め、`OpenkkRoutingProvider` で受け取る。`client-browser` が Next で実装する (`nextRouting`。窓の履歴は `next-back-steps.ts`)。処理と受付のモジュールがブラウザの履歴と URL (`window.history`・`location`) を直接触らないことは、構造のテストが確かめる。
- 層の向きは、モジュールの中のフォルダ (`domain`・`ports`・`usecases`、`frontend-ui` の `bindings`) を見て構造のテストが確かめる。

### フロントエンド側の手続きと、共有する状態

`driver/src/usecases` は 2 種類のものを持つ。どちらも React を知らない。

- **状態を持たない関数**: 利用者のひとまとまりの作業 (`loadJournalMaster`・`loadEntryRecords`・`loadFiscalPeriodReportInput`・`applyJournalTableChanges`・`importEntryRecords`・`loadFiscalPeriodArchivePayload`・`carryOverFromBackend` など)。backend ポートを受け取って呼ぶ。どの製品も同じものを使い、`frontend-cli` はこれを直接呼ぶ。仕訳のファイルの取り込み方を決める `planJournalImport`、書き出しの `formatJournalExport`、本締めの仕訳を作る `buildFinalClosingPayload` は、画面とコマンドが同じものを呼ぶ。
- **入れ物 (共有する状態)**: 上の関数を包み、結果を覚えておく。形は `{ getState(), subscribe(listener) }` (`ReadableState`)。`getState()` は、覚えているデータと、そのデータを読む関数と、操作をまとめた 1 つの値を返し、中身が変わるまで同じ値を返す。
  - `today` (日付。日が変わると知らせる)
  - `maintenance` (メンテナンスの状態。backend ポートを包んで、メンテナンスの誤りを見張る)
  - `app` (利用者・会計期間の一覧・選んでいる期間。backend ポートを包んで、401 でサインアウトに戻す)
  - `entries`・`assist` (`app` の変化を聞いて、仕訳・固定資産を読み込み直す)

`createOpenkkDriver(config, { backend, platform, createBookFiles })` が入れ物を作ってつなぐ。作るだけでは何も呼ばない。`start()` で、保存してある値 (利用者・選んでいた期間) を読み戻して読み込みを始め、止める関数を返す。共有する状態を作るのは製品の側で、ブラウザの製品では `client-browser` の `OpenkkAppProviders` が作る。openkk-cli は作らない。

`frontend-ui/src/bindings` は、入れ物を React に結ぶだけの薄い層にする。`OpenkkDriverProvider` が driver を Context に入れて `start()` し、`useOpenkkAppState`・`useOpenkkEntries`・`useOpenkkAssist`・`useMaintenance` などの hook が `useSyncExternalStore` で入れ物を読む。手続きや非同期の処理は置かない (構造のテストが確かめる)。ブランド (`BrandConfig`) と差し込みの表示 (callout) は画面の設定なので、React の Context のまま `frontend-ui` に置く。

### 4. どの製品も同じ並びで作る

クラウドに置く版 (HTTP 越しの独自バックエンド) と、手元に置く版 (無印版・openkk-cli) は、同じモジュールの並びで作る。違うのは backend ポートの実装 (HTTP か同じプロセスか) と、バックエンド側を実装する言語だけで、それぞれの段の役割は変えない。

```
クラウド版:  画面 → backend ポート → HTTP の実装               → サーバー (呼び出しの受付・処理) → 保存先 (サーバーの DB)
無印版:      画面 → backend ポート → embedded-backend-adapter → backend-api → engine → db ポート (browser-adapter/books → ブラウザの中の帳簿)
openkk-cli:  コマンド → backend ポート → embedded-backend-adapter → backend-api → engine → db ポート (file-adapter → .openkk ファイル)
```

- フロントエンド側は保存先の形を知らない。無印版が会計期間ごとに帳簿のファイルを分けているのは db ポートの実装の中の話で、期間の一覧・追加・次期の作成・引き継ぎは、どの製品でも同じ `OpenkkBackendPort` の呼び出しになる。
- 製品は、動作環境と外部接続を選んでつなぐだけにする。埋め込みの製品は `createOpenkkBackendApi(db, config)` でバックエンド側を組み立て、`createOpenkkEmbeddedBackendAdapter` で backend ポートにつなぐ。決まりで断ったのではない思わぬ失敗は、呼び出し元には中身を出さない 500 の `OpenkkApiErrorDto` として返し、原因は製品が渡す報告先に渡す (画面の製品は `reportUnexpectedFailureToConsole` で `console.error` に、openkk-cli は `エラー: ` の 1 行に添える)。openkk-cli (`bundle-cli`) は、`client-terminal` に帳簿の開き方 (`file-adapter` → `backend-api` → `embedded-backend-adapter`) と既定値を渡して動かす。
- `frontend-cli` は Node の機能を読み込まない。ファイルの読み書きと、別の帳簿を開くことは、`client-terminal` から受け取る (`CliFiles`・`CliBooks`)。

設定は `OpenkkConfig` に定義し、画面では `useOpenkkConfig` で取得する。日付は `useOpenkkToday` で購読する。

## 認証について

ユーザーは `OpenkkUser = EmbeddedUser | CustomUser`（`driver` の `user.ts`）でドメインモデル化する。`config.authMode` で挙動を選ぶ：

- `embedded`（sim/demo/original の既定）: 固定の `EmbeddedUser` 1名で起動時に自動サインイン。サインアウトは非活性（`userCanSignOut` が `false`）。`engine` の usecases の auth は embedded 単一ユーザー向け local 実装。
- `custom`: Google 認証等で実ユーザー（`CustomUser`）を扱う派生プロダクト向け。独自バックエンドは `OpenkkBackendApi.auth` を実装し、`RedeemCompletionCodeResponse` の未設定値を `null` で返す。

実装手順は [`authentication.md`](./authentication.md) を参照。

### 所有者チェックの責務

所有者検証は `engine` の usecases の不変条件とする。会計期間に紐づくリソース（entries / fixedAssets / closings 等）は、対象の会計期間または対象エンティティの `userId` を確認してから DB 操作へ進む。所有者の異なるリソースも不存在と同じエラーにし、識別子の有無を他ユーザーへ漏らさない。

`backend-api` でも、URL 上の会計期間と子リソースの所属関係、会計期間のフェーズ、入力形式を検証する。これは呼び出しの境界の検証であり、`engine` の所有者検証を省略する理由にはしない。これにより `engine` の usecases を直接使う独自の受付でも同じ所有者境界が保たれる。新しく入る値の決まり (期間は 1 年以内、仕訳の行は取引先と区分を 1 つに、再振替の仕訳を 2 度選ばない、減価償却する科目と 2 年以上の耐用年数) も `engine` の usecases が確かめるので、独自の受付が `backend-api` を通らなくても、数字を壊す入力は入らない。

会計期間のパッチ可否・仕訳・固定資産・期首残高の入力規則そのものは `engine` の domain が持ち、呼び出しの境界（`backend-api`）と DB 境界（`db-shared` の SQL）の両方がそこを呼ぶ。境界ごとに検証しつつ規則は一箇所に保つ。
境界の検証関数は入力を `unknown` で受け取り assertion signature で型を絞る。型が付いた引数は検証済みを意味する。

本締め時は `engine` の usecases が保存済みデータを取得し、domain で生成仕訳を再計算・照合する。本締め後の帳票・分析は保存済み仕訳を使う。

## DB スキーマとマイグレーション

`engine` の ports にDB操作契約と保存の型を置く。SQL・保存処理・DDLは共通部品 `db-shared` が担当する。テーブル構造は [`database-schema.md`](./database-schema.md) を参照。

帳簿を開くときは、どの置き場でも `db-shared` が帳簿かどうかを確かめ (`assertOpenkkBook`)、`runMigrations()` を呼ぶ。`file-adapter` は、オープン会計の帳簿でない SQLite (`openkk_meta` がなく、ほかの表がある) と、版の番号が読めない帳簿を 400 で断り、ファイルに手を付けない。空のファイルとまだないファイルには新しい帳簿を作る。26.3 までの 1 つの DB (OPFS SAHPool VFS) は今の保存先ではない。新しい無印版が起動して引っ越すときに標準の SQLite として書き出すだけで、その DB を移行も削除もしない (26.3.1 に戻しても開けるように。下の「前の版の帳簿を移す」)。無印版は帳簿の置き場を 1 タブだけが使うよう、Web Locks で 1 タブに限定する。ロックは時間で打ち切らず、取れなければ `onWaitingForAnotherTab` で画面に知らせたうえで解放を待つ。別のタブを閉じる、または再読み込みで前の文書が片付くと、そのまま起動が続く。無印版は起動したら、ストレージが足りないときなどにブラウザがデータを消さないよう `navigator.storage.persist()` で求める（すでに許可されていれば求めない。Firefox では確認が出るため、結果は待たずに起動を続ける）。起動の段階は `<html data-openkk-boot>`（`starting` / `waiting-for-another-tab` / `ready` / `failed`）に出し、無印版は帳簿の保存の状態を `<html data-openkk-storage>` に出す。E2E は待ち時間ではなくこれらの属性の変化を待つ (画面を移るときは、保存が終わってから移る)。DB実装を差し替える場合は `OpenkkDbPort` を実装し、DDLはその実装内で管理する。

SQLite の単一接続では、トランザクションへ別操作が混入しないよう読取を含む公開ポート呼出しを直列化する。直列化は `engine` の列 (`createOperationQueue`・`runThroughQueue`) が担う。db ポートの SQL の実装 (`createSqlDbPort`。メモリの DB と openkk コマンドの帳簿が使う) と `backend-api` は `serializePortOperations` (ポートの呼び出しを 1 本の列に並べる) で使い、期間ごとの帳簿 (`openPeriodBooks`) は、db ポートの呼び出しと帳簿の操作 (取り込み・バックアップなど) を同じ列に並べるために、列を作って両方を通す。

仕訳の取り込み (`importMany`) は `localId` 単位で冪等で、同一の会計期間に既存の `localId` はスキップされる。バルク挿入はトランザクションで囲まれ、途中失敗時はロールバックされる。

仕訳は日付・作成時刻の順に読み、同じ日付・同じ作成時刻の中は入れた順 (`rowid`) に並べる。固定資産も作成時刻・入れた順に並べる。まとめて入れた仕訳や、圧縮済みファイル・帳簿のファイルから入れた仕訳は作成時刻が同じになるので、元の順のまま読める。`VACUUM`・書き出し・帳簿の作り直しのあとも順は変わらない。記録から帳簿を組み立てるとき (`seed`) は、記録の作成時刻・更新時刻をそのまま書く。

仕訳の CSV の取り込みは上書きで、仕訳番号で突き合わせた変更・追加・削除 (`journalTableOperations`) を、backend ポートの `entries.applyChanges` の 1 回で送る。バックエンド側は 1 つのトランザクションで消す → 変える → 足すの順に当て、どれか 1 つでも断られたら何も変えない。無印版では帳簿の書き直しも 1 回で済む。

## 帳簿のファイル（無印版）

無印版は、データをブラウザの中 (OPFS の `openkk-books/`) に置く。置き方は環境で変えない。1 つの会計期間を 1 冊の帳簿 (`.openkk`、中身は SQLite) にし、利用者は左上の「バックアップ」でその期間の帳簿をファイルに書き出す。同じファイルを openkk-cli でも扱える。部品は次の順につながる。

- `db-shared/memory` の帳簿 1 冊 (`openMemoryBook`): 帳簿 1 冊のバイト列を SQLite Wasm のメモリ上に開き (`sqlite3_deserialize`)、`OpenkkDbPort` を返す。書き込みのあった操作のあとに `onChange` で知らせ、`exportBytes()` で全体をバイト列に戻す。オープン会計の帳簿でない SQLite と、新しすぎるスキーマは開かない。
- `db-shared/memory` の期間ごとの帳簿 (`openPeriodBooks`): 置き場 (`BookStore`: `list` / `read` / `write` / `remove`) にある帳簿をすべて開き、1 つの `OpenkkDbPort` にまとめる。期間の ID で帳簿に振り分け、期間の作成・圧縮済みファイルの取り込みは新しい帳簿を作り、期間の削除は帳簿を消す。日付の重なりは帳簿をまたいで確かめる。次期の作成 (`createNext`) と引き継ぎの上書き (`applyCarryover`) は、引き継ぎ元の帳簿を読んで圧縮保存と同じ形にし、引き継ぎ先の帳簿の `applyCarryoverFromArchive` に渡す。`runDbPortConformance` に通してあり、1 つの DB に全期間を置く実装と同じ振る舞いになる。
- 変わった帳簿は、操作のあとに置き場へ丸ごと保存する (書き出しを重ねず、最新だけ)。帳簿を変える操作 (期間・仕訳・固定資産・仮締め・本締め) は、変えた帳簿が置き場に書けてから終える (`waitingAfterChanges`。26.3.1 と同じく、画面が成功を出した時点で書けている。スマホでアプリを切り替えた直後に落とされても入力が消えないように)。書けなかったときは操作を失敗にせず、保存できなかった知らせで伝える。1 期間の仕訳 3,000 件で、書き込みの待ちは約 0.05 秒 (CPU を 4 倍遅くして約 0.18 秒)。新しい帳簿の作成・削除・上書きは、置き場に書けてから操作を終える。保存の状態 (`saved` / `saving` / `failed`) は `<html data-openkk-storage>` に出し、保存できなかったときは、重ねて出す知らせで書けなかった期間の名前を添えて伝える (「「2026年分」をブラウザに保存できませんでした。閉じる前にバックアップしてください」、2 件以上は「ほか N 件」。`OpenkkBookSaveTracking.getFiscalPeriodIdsNotStored`。直るまで出す)。保存が済む前にページを離れようとすると、ブラウザの確かめを出す。
- 帳簿を読むのも書くのも 1 つの列 (engine の `createOperationQueue`。`openPeriodBooks` が作る) を通す。書き出し (`exportBytes`) を別の操作のトランザクションの途中に挟まないため。
- 起動するとき、帳簿ごとに期間・仕訳・固定資産まで読んで確かめる (`readBookRecords`)。中身が原因で読めない帳簿 (壊れている・新しい版で作られた・記録が今の決まりに合わない・同じ期間が 2 冊ある) は飛ばして起動し、ファイルは消さずに残す。同じ期間が 2 冊あれば、`last_changed_at` の新しいほうを使い、古いほうを読めない帳簿にする。その期間を消すとき・ファイルで上書きするときは、先に古いほうを消し、消せなければ何も変えずに失敗を返す (古いほうが残ったまま進むと、次の起動で消した期間や古い中身が戻るため)。置き場が読めない・メモリが足りないなど、中身と関係のない失敗では起動を止める (`isBookContentError`)。どちらも理由を `console.error` に残す。読めない帳簿は、期間の選択の一覧の下に、押せない行として出し、分かる範囲で名前と日付を添える (`readStoredFiscalPeriods`。読めなければ「名前の分からない期間」)。印は、新しい版で作られた帳簿が「非互換」、同じ期間のもう 1 冊 (使っていないほう) が「古いコピー」、ほかは「破損」 (`OpenkkUnreadableBook.kind`)。「ファイルに保存」で書き出す名前は、期間の名前に「-破損」「-古いコピー」を付ける (非互換は付けない)。行の「…」には「ファイルに保存」(置き場のファイルをそのまま書き出す) と「リストから削除」(確認のあと、置き場のファイルを消す) を置く (`OpenkkBookSaveTracking.getUnreadableBooks`・`saveUnreadableBookFile`・`removeUnreadableBook`。期間ごとの帳簿の `readUnreadableBook`・`removeUnreadableBook` は帳簿の操作の列に並べる)。重ねて出す知らせ「読み込めない会計期間が N 件あります」は × で閉じられ、次に開いたときにまだ読めなければまた出す。古いコピーはこの数に入れない (使っている期間は無事なので、行だけで知らせる)。前の版から移せなかった期間の行と同じ部品 (`frontend-ui/src/shell/unavailable-fiscal-period-row.tsx`) を使う。
- `browser-adapter/books` の `inAppBookStore`: OPFS に `BookStore` を実装する (`openInAppBooks` が、この置き場につないだ期間ごとの帳簿を開く)。書き込みは worker の sync access handle で行う (Safari でも書けるように)。手順は `in-app-book-protocol.ts` にあり、控え (`.next`) を書き切ってから「準備済み」の印 (`.ready`) を置き、本体を書いてから両方を消す。一覧を読むときに印や控えが残っていれば、印があれば本体を控えで戻し、控えだけなら控えを消す (初めての保存の途中で止まった帳簿も、ここで仕上げるか捨てる)。守れるのは、タブやアプリが途中で落とされる場合まで (OPFS にはフォルダの項目をディスクへ書き切る手段がないので、電源が落ちたときは印が残らないことがある)。帳簿のファイル名は中身と関係のない一意な名前で、どの期間の帳簿かは中身から読む。
- 新しい帳簿 (期間の作成・ファイルからの新しい期間の取り込み) の書き込みが失敗したら、その名前の本体・控え・印を消してから失敗を返す (`writeNewBook`)。消さないと、失敗と伝えた帳簿が次の起動の仕上げで現れ、やり直した物と 2 つになる。今ある帳簿の書き込みの失敗は、次の起動で控えから仕上げる (中身はアプリの中の帳簿と同じ)。
- 同じブラウザでは 1 つのタブでだけ動かす。起動するときに Web Lock (`openkk-books`) を取り、取れなければ別のタブが閉じるのを待つ (`waiting-for-another-tab`)。Web Locks のないブラウザでは起動しない。起動したら `navigator.storage.persist()` を求める。この順 (鍵 → 消されない依頼 → 前の版の引っ越し → 帳簿を開く) は `browser-adapter/books` の `openInAppBooksInOrder` が持ち、製品は鍵の名前と引っ越しの手続きを渡す。ページで 1 回だけ起動し、別のタブを待っていることを後から来た画面にも伝えるのは `bootOnce`。

### 最後に変えた時刻

帳簿は `openkk_meta` の `last_changed_at` (ミリ秒) に、最後に中身を変えた時刻を持つ。`db-shared` の `runInTransaction` が、行を変えたトランザクションの中で更新する (前の値より必ず大きくする。日時で表せる上限 (8,640,000,000,000,000) に着いた帳簿は開けるが、変更は「この帳簿は最後に変えた時刻が上限に達しているため、変更できません」で断り、何も変えない)。同じ層を通る openkk-cli の変更でも更新される。読むだけの操作と、失敗して巻き戻った操作では変わらない。数でない値・負の値・その上限を超える値を持つ帳簿のファイルは開かない。

### ファイルにバックアップする・取り込む

driver の `createInAppBookFiles` が `OpenkkBookFiles` を作り、画面は `useOpenkkBookFile` / `useOpenkkBookFiles` で使う。Sim版・デモ版は `createRecordsBookFiles` を使う (下の「帳簿でない製品のバックアップ」)。

- バックアップ: 今の期間の帳簿を `<期間名>.openkk` として渡す (platform ポートの `files.saveBookFile`。`browser-adapter` では `deliverBookFile`)。`showSaveFilePicker` があればその窓で選んだファイルに書き、書けたら `saved`、窓を閉じたら `cancelled` を返す。なければ、スマホは共有シート (渡せたら `saved`)、それ以外はダウンロード (ファイルができたかはアプリから分からないので `downloaded`)。共有シートが閉じる以外の理由で断ったとき (操作から時間がたって `NotAllowedError` になったときなど) は、ダウンロードに切り替える。`saved` と `downloaded` のときに、バックアップしたときの `last_changed_at` と日時と、ダウンロードだったか (`byDownload`) を localStorage (`openkk.book-save:<期間ID>`) に覚える (`byDownload` を持たない前の記録は、分からないのでダウンロードだったとみなす)。ダウンロードだったときは、知らせで「…ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください」と言い、期間の削除の確かめでも、ファイルが保存されているかを確かめてから消すように言う (ダウンロードを断ったブラウザでも「前回」になるため)。
- 左上の表示: データを削除済みの期間 (`purged`) は、バックアップするものがないので変更なしと扱う (催促もしない)。ほかは、帳簿の `last_changed_at` が覚えた値と違えば「バックアップしていない変更があります」、同じなら「前回 11/3」。変更があって、前のバックアップ (まだなら期間を作った日) から 30 日たっていれば、重ねて出す知らせで伝える (閉じられる。次に開いたときにまた出す)。
- 取り込みは復元で、混ぜない。ファイルの中の期間ごとに、今ある期間との関係を見る (in-app-books ポートの `inspectBookFile`)。
  - 同じ ID の期間がない・日付の重なる期間もない: 新しい期間として足す (確かめない)。
  - 同じ ID の期間がある (ほかの期間と日付が重なっていても、今の期間ともともと重なっていた物だけなら、新しい重なりは生まれないので、ここに入れる。26.3.1 から中身の違う同じ日付の 2 期間を移した人が、自分のバックアップを取り込めるように): ファイルの `last_changed_at`・今の帳簿の値・バックアップしたときに覚えた値を比べる (`bookImportCase`)。値が同じで、期間・仕訳・固定資産の記録も同じなら何もしない (値だけ同じで記録が違うファイル = 時計が狂っていた別の写しは、両方で変わったものとして確かめる)。違えば「ファイルでの上書き」のダイアログで確かめ、ファイルを優先して帳簿を上書きする。アプリの側にバックアップしていない変更があれば、それが失われることを知らせる。
  - ID は違うが開始日・終了日が同じ期間がある: 別に作られた帳簿として、確かめてから上書きする。
  - 同じ ID の期間が、読めない帳簿として飛ばしてある: その帳簿のファイルをファイルの中身で上書きする (「アプリの中の「…」は読めない帳簿です。ファイルを優先して上書きすると、その帳簿は戻せません (残すときは先に、期間の選択の行の「ファイルに保存」をしてください)。」と確かめる)。新しい版で作られて読めない帳簿は上書きせず、取り込まない。
  - ID の違う期間で、読めない帳簿の期間と日付が重なる (`overlapping_unreadable_book`): 読める期間との重なりと同じく取り込まず、その期間の名前を出す (その帳簿が読めるようになったときに、日付の重なる期間が 2 つ並ばないように。作る・日付を変えるとき、26.3.1 の zip を取り込むときと同じ決まり)。
  - それ以外の重なり: 取り込まない。
  - 確かめのダイアログで選べるのは「キャンセル」と「上書きする」だけ。確かめている間に帳簿が変わっていたら取り込まず、やり直しを求める。
- ファイルのバイト列はそのまま置き場に入れない。64MB (`MAX_BOOK_FILE_BYTES`) を超えるファイルは開く前に断り、期間が 100 (`MAX_FISCAL_PERIODS_IN_A_BOOK_FILE`) より多いファイルは開いた直後に断る。ファイルを開いて期間・仕訳・固定資産を確かめながら読み (`readBookRecords`)、その記録から、持ち主がその人の期間だけ、期間ごとに新しい帳簿を作り直す (`splitBookFile` → `rebuildBookFileBytes`)。作成時刻・更新時刻・並び・ファイルの `last_changed_at` はそのまま保ち、作り直した帳簿を読み直して元の記録と同じかを確かめてから置き場に書く。余分な表や行は持ち込まない。オープン会計はトリガーとビューを作らないので、どちらかを持つファイルは開かずに断る (`assertOpenkkBook`。openkk-cli も同じ)。ファイルを開くときは、スキーマに書かれた関数を信用しない (`PRAGMA trusted_schema = OFF`)。期間の行の ID と中身の ID が違う・仕訳番号が重なる・記録が今の決まりに合わない・`last_changed_at` が使えないファイルは「オープン会計の帳簿ではありません」として断り、何も書かない。
- 複数の期間が入ったファイル (openkk-cli で作ったもの) も、同じ作り直しで期間ごとの帳簿にする。途中の期間で失敗したときは、先に入った期間を画面が知れるように知らせてから失敗を返す。どの期間まで入ったかは、失敗に添えて返す (in-app-books ポートの `stoppedImportOf`。帳簿の最後に変えた時刻からは推し量らない。ファイルで上書きした期間は、時刻が前と同じことがあるため)。
- 取り込んだあとはページを読み込み直し、取り込んだ期間を選んだ状態で始める。
- 無印版の取り込みの操作は「開く」の 1 つにしている。選んだファイルの先頭が zip なら、前の版の圧縮済みファイルとして `fiscalPeriods.importArchived` に渡す (`looksLikeLegacyArchiveZip`)。前の版の DB (形の版が 5 まで) なら、引っ越しと同じ切り出しを通す (「前の版の帳簿を移す」の「前の版の DB のファイルを開く」)。それ以外は帳簿のファイルとして扱う。
- どの製品にも圧縮保存の操作を出さない。「次の期間へ」の手順には、左上の「バックアップ」と同じファイルを出す「バックアップをダウンロード」を置く。圧縮保存の操作 (`archive` / `purgeArchivedData`) は契約からも外した。前の版が記録した状態 `archived` は、読むときにふつうの期間 (`active`) に読み替える (埋め込みの側は `db-shared` の読み戻し、HTTP 越しの側は driver が期間の記録を受け取る所)。データを削除済みの `purged` だけをレガシーとして残している。
- 無印版はファイルを見張らない。ファイルを読むのは取り込むときだけ。

重ねて出す知らせ (画面の下) に合わせて、余白や物の位置は変えない。代わりに、下まで伸びてスクロールする一覧 (期間の選択・仕訳の一覧とシート・固定資産) の下には、知らせ 1 枚分 (2 行に折れた物やボタンの付いた物も入る高さ) の余白 (`listEndRoom` = 96px と画面の下の安全域) をいつも置き、最後の行を知らせの上までスクロールできるようにする。

データがブラウザの中だけにあることは、重ねて出す知らせで伝える。利用者が閉じるまで、開くたびに出す (`ShellNotices`、閉じた印は localStorage の `openkk.book-storage-notice.seen`)。

### 帳簿でない製品のバックアップ

データを帳簿のファイルとして持たない製品 (Sim版・デモ版。クラウドに置く版も同じ形) は、driver の `createRecordsBookFiles` でバックアップを作る。

- 保存: backend ポートから会計期間・仕訳・固定資産を読み、book-format ポート (`db-shared/memory` の `bookFormat`) で帳簿のファイルを組み立てる。期間・仕訳・固定資産の ID と作成時刻・更新時刻はそのまま保つ (デモ版だけは、だれが開いても期間の ID が同じなので、書き出すたびに、ファイルの中の期間の ID を付け直す。`newFiscalPeriodIdInBook`)。ファイルの中の持ち主は、無印版と openkk-cli が使う ID (`PORTABLE_BOOK_OWNER_USER_ID`) にそろえるので、無印版にも取り込める。
- 取り込み: ファイルの中の期間を確かめながら読み (book-format ポートの `read`。記録が今の決まりに合わないファイルは「帳簿ではない」として断る。64MB を超えるファイルは、読む前に画面が「大きすぎて取り込めません」として断る)、今ある有効な期間と日付が重ならなければ、新しい期間として足す (`fiscalPeriods.importArchived`。ID は付け直される)。重なれば取り込まない。上書きはしない。複数の期間が入ったファイル (openkk-cli で作ったもの) で途中の期間が断られたら、先に足した期間を消して何も取り込まなかった形に戻し、断られた理由を知らせる (足した期間は ID が付け直されていて、同じファイルを開き直すと日付が重なって全体が止まるため)。消せなかったときだけ、足した件数と止まった期間を知らせる。
- バックアップの状態は覚えない (`saveTracking: null`)。左上の「バックアップ」と 30 日の知らせは出ない。取り込んだあとはページを読み込み直さず、期間の一覧を読み直す (`reloadsAppAfterImport: false`)。

### 前の版の帳簿を移す

26.3 までの無印版は、すべての期間を OPFS の SAHPool (`.openkk/` の `/openkk.sqlite3`) の 1 つの DB に置いていた。新しい版は起動するとき、その DB を `exportLegacyDbBytes` (`packages/browser-adapter/src/books/legacy/legacy-db.ts`。置き場の場所と印は同じフォルダの `legacy-database-storage.ts`) で書き出し、期間ごとの帳簿に分けて (`splitLegacyBookFilePeriods`) 置き場に書く (`packages/bundle-original/app/legacy/legacy-book.ts`)。期間の ID は変えない。

- 前の DB は消さない。読めた期間をすべて書けたら OPFS の直下に印 (`openkk-legacy-book-moved`) を置き、二度は移さない。
- 途中で止まったら印を置かず、次の起動でもう一度全部を移す。前回書いた帳簿 (期間の ID で見分ける) は同じ名前で書き直し、止まっている間に前の版で入れた変更を取りこぼさない。前の版でもう消えた期間の帳簿は消す (印を置く前の置き場には引っ越しの帳簿しかない。前の DB の期間が全部分かるときだけ)。
- 持ち主が今の利用者でない期間 (26.1.0〜26.1.5 が使った利用者 ID `openkk-prod-user` の期間。26.1.6 で ID が変わってから画面に出ていなかった) は、期間・仕訳・固定資産の持ち主を今の利用者に書き換えて作り直し、見える期間として移す (`splitLegacyBookFilePeriods` の `ownerUserId`)。中身まで同じ期間は、ほかと同じく 1 つにまとめる。中身の違う期間と日付が重なるときは移さず、移せなかった期間に出す (前の版のデータを保存して残せる)。
- まだ本締めしていない期間 (開始前・記帳中・仮締め) は、仕訳や固定資産が今の決まりに合わない (前の版が検査せずに保存できた、会計期間の外の日付・空の摘要・合計 0 円・1 円未満の金額・取得価額 0、26.1 の画面が期間と突き合わせなかった固定資産の取得日・処分日、耐用年数の範囲の外、期間の外の日付の期首の再振替など) ときも、その期間を移す。決まりに合わない仕訳・期首の再振替・固定資産だけを外し (`db-shared/src/memory/legacy/legacy-set-aside.ts` の `readLegacyPeriodSettingAside`。外した再振替は外した仕訳に並べて CSV で渡し、固定資産は件数を知らせる)、取得価額の 1 円未満は切り捨てて移す。期首のBSの行が合わないときは、今までどおり期間ごと移さない。1 行だけ 0 円の行は今の決まりでも受けるので、そのまま移す。本締めの前の期間に残った本締めの自動仕訳 (`virtual:`) は、移す側と同じく外す物にも数えない。外した物がある期間は、同じ日付の期間とまとめない (外したあとの中身が同じでも、外した物が消えるため)。外した仕訳は値を変えずに localStorage (`openkk.legacy-book.set-aside-fiscal-periods`) に期間ごとに残す。帳簿を書く前に書き、書けなければその期間は移さず、移せなかった期間に回す (外した仕訳の写しをなくさない)。記録が残っている間は、前の版のデータがまだ移り切っていないとみなす。知らせ「<期間>の仕訳 N 件 (と固定資産 M 件) を前の版から移せませんでした」の「CSV を保存」で、外した仕訳を先頭に、その期間の今の仕訳を後ろに並べた仕訳の CSV (仕訳番号付き。外した仕訳の番号は前の版の番号の前後の空白を除いた物か、使われている・100 文字を超えるときは「前の版-N」。金額は保存どおり) を渡す (`driver/src/usecases/book-files/legacy/legacy-set-aside-journal.ts`、`frontend-ui/src/legacy/legacy-set-aside-entries.tsx`)。直して仕訳の CSV として取り込むと、今の仕訳はそのままで、直した仕訳だけが追加になる。表は取引先・区分を仕訳に 1 つしか持てないので、行ごとに違う仕訳は 1 つにそろえて書き、保存の知らせでその件数を伝える。外した仕訳は新しい仕訳として確かめるので、事業割合の小数 3 桁以上・400 文字を超える摘要や取引先も、取り込みで直すよう言われる。知らせは期間ごとに 1 つずつ出し、閉じると記録に閉じた印 (`noticeClosed`) を付けて、もう出さない。記録は残すので、その期間の行のメニュー「外した仕訳の CSV を保存」から同じ CSV を渡せる。期間を消したときと、前の版の変更で移し直したとき (移し直した中身の分に置き換える) も記録を変える。本締めした期間は仕訳を戻せないので、決まりに合わない値があれば今までどおり移さない。
- 中身が原因で読めない期間 (保存してある中身が今の決まりに合わない・分けたあとに元と中身が合わない) は、その期間だけ飛ばして、ほかの期間を移し、起動を続ける。全部の期間が読めなくても起動する。前の DB がそもそも帳簿として開けない・期間の一覧を読めないときは、その失敗が中身のせいだと分かるとき (SQLite が壊れている・DB でない・決まりに合わないと答えた、形の版が読めない、古い版からの移行が中身のせいで失敗した) だけ、名前の分からない期間 1 つとして扱う。メモリが足りない・SQLite を読み込めない・入出力の失敗など、中身のせいと分からない失敗は「移せなかった」にせず、印を置かずに起動を止める (次の起動でやり直す。健康な DB を一度の失敗で移せなかったことにしない)。どちらも理由を `console.error` に残す。
- 移せなかった期間は、期間の ID (分かれば) と分かる範囲の名前と日付を localStorage (`openkk.legacy-book.unmoved-fiscal-periods`) に残し、印を置く前に書く。localStorage に書けなくても、起動は止めない (帳簿は移し終えているので、止めると二度と起動できない)。そのときは、移せなかった期間の一覧が次の起動から出ず、前の版で入れた変更の見張りも、書けるようになった起動からになる。次の起動からは、引っ越しはこれを読むだけで前の DB を移し直さない。この一覧に ID のある期間が残っている間は、前の版で入れた変更の見張り (下) が、前の DB が同じでも期間を分け直し、読めるようになった期間を「移し直す」の候補に出す (前の DB が変わっているときは、変わった期間と一緒に出す。この端末の引っ越しで一度移した期間は、一覧に ID があっても数えない。一覧にある期間が前の版で消えても、アプリに移していない期間なので「消えています」の知らせは出さない)。ただし、前に分けたのが同じビルドのアプリ (見張りの記録の `splitByBuildId` が `NEXT_PUBLIC_BUILD_ID` と同じ) で、そのとき一覧の期間がどれも読めなかったなら、前の DB が同じ間は分け直さない (起動のたびに前の DB を丸ごと分けないため。読めるのに外した仕訳を覚えられずに移さなかった期間と、読めるようになったのに「移し直す」で移せなかった期間 (日付の重なる期間がアプリにあるなど) は、同じビルドでも分け直して候補に出す) (読む側の不具合で「破損」になった期間も、直した版で移せる)。移せた期間は一覧から外す。画面には、期間の選択の一覧の下に押せない行 (印は「破損」) として出し、下の知らせ「前の版から移せなかった会計期間が N 件あります」を閉じるまで出す (`frontend-ui/src/legacy/legacy-unmoved-fiscal-periods.tsx`。`OpenkkBookSaveTracking.getLegacyUnmovedFiscalPeriods` で渡す。閉じたときに一覧にあった期間を localStorage の `openkk.legacy-unmoved-fiscal-periods-notice.seen` に覚え、そこにない期間が一覧に増えたら、また出す。まとめた期間の知らせは、閉じたときのまとめた期間の並びを `openkk.legacy-merged-fiscal-periods-notice.seen` に覚え、増えたらまた出す。どちらも、ページを読み直さない同じ起動の中でも出す: 閉じた知らせのキーはその起動の間もう出せないので、覚えた値を知らせのキーに入れて替える (`frontend-ui/src/legacy/legacy-notice-until-seen.tsx`))。行の「…」→「リストから削除」は、その期間を localStorage の記録から外す (`forgetLegacyUnmovedFiscalPeriod`。前の版の DB は消さない)。
- 置き場に書けないときは、印を置かずに起動を止める (次の起動でやり直す)。
- 起動に失敗した画面の 1 行の文は、失敗の原因で替える (`browser-adapter` の `browserBootFailureOf`。製品が `OpenkkBundleRuntime.bootFailureOf` で渡す。ブラウザの中に帳簿を置かない Sim版・デモ版は渡さず、いつも下の最後の文を出す)。安全なコンテキストでない (http のアドレス。OPFS も Web Locks もない) なら「このアドレスでは帳簿を保存できません。https のアドレスで開いてください。」、ブラウザが保存を断った (`SecurityError`。Firefox のプライベートウィンドウなど) なら「このウィンドウでは帳簿を保存できません。プライベートでない、ふつうのウィンドウで開いてください。」、ほかは「データを準備できませんでした。画面を再読み込みしてください。」。
- 起動に失敗した画面には、この端末に保存されている帳簿があれば「保存されている帳簿をファイルに保存」も出す (`packages/bundle-original/app/stored-books-file.ts`)。ブラウザの中の帳簿のファイルを手を加えずに `帳簿.zip` へまとめる。中の名前は期間の名前 (`2026年分.openkk`。同じ期間の帳簿が 2 冊あれば、アプリと同じく変更の新しいほうをその名前にし、古いほうを `2026年分-古いコピー.openkk` にする。読めなければ中の名前のまま、同じ名前は (2) を付ける) で、別の端末やブラウザで zip を開いて「開く」で入れられる。SQLite の部品を使わずに読めるので、部品が読み込めないときも出せる。読み出せない帳簿は入れずに数だけ知らせる。前の版のデータの保存と両方当てはまれば、両方のボタンを出す。
- 前の版の DB は、そのまま 1 つのファイル (`前の版のデータ.openkk`) に保存できる (読むのは `packages/browser-adapter/src/books/legacy/legacy-database-storage.ts` の `readLegacyDatabaseToSave`、名前を付けて保存するのは `packages/bundle-original/app/legacy/legacy-database-file.ts`。引っ越しと同じ書き出しを使い、DB として書き出せないときはファイルの中身をそのまま保存する。SQLite の部品が読み込めないときも、置き場 (OPFS の `.openkk/.opaque`。sqlite-wasm の opfs-sahpool が 4096 バイトの見出しの後ろに中身を置く) の中から元の名前のファイルを直接読んで、中身をそのまま保存する (`readLegacyDbFileAsStored`。書きかけの journal は戻せない)。中身には手を加えない)。置き場は 2 つ: 起動に失敗した画面 (引っ越しが済んでいないか、移せなかった期間か外した仕訳の記録があるときだけ「前の版のデータをファイルに保存」を出す。外した仕訳の記録は、知らせを閉じたあともその期間を消すまで残るので、その間は出す (外した仕訳は前の版の DB とこの記録にしかない)。どちらもなければ、引っ越しが済んだあとの前の版の DB は古いので出さない。`OpenkkBundleRuntime.findBootRescues`) と、期間の選択の一覧の前の版から移せなかった行の「…」(「前の版のデータを保存」。`OpenkkBookSaveTracking.legacyDatabaseSave`。この端末に前の版の置き場があるときだけ出す (`hasLegacyDatabaseStorage`)。置き場のない端末で、別の端末で保存したファイルを開いてできた行には出ない。置き場のある端末では、どの行にも出て、保存するのはこの端末の前の版の DB (行がどのファイルからできたかは覚えていない))。前の版を開いているタブがあると書き出しはそのタブを待つので、待っていることを知らせる。保存したファイルは、別のブラウザや端末の期間の選択の「開く」で取り込める (下の「前の版の DB のファイルを開く」)。
- 前の版の DB のファイルを開く: 「開く」で選んだファイルが前の版の DB なら、ふつうの帳簿のファイルの読み方 (`splitBookFile`) ではなく、引っ越しと同じ切り出しを通す。見分けは形の版で、SQLite の `openkk_meta` の `schema_version` が 1〜5 (前の版が最後に書いた版 `LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES` まで) なら前の版の DB (`db-shared/src/memory/legacy/legacy-period-rows.ts` の `inspectLegacyDatabaseFile`。`.openkk` の帳簿は版 6 からなので取り違えない。期間を数えられなくても、形の版だけで前の版の DB とみなす。版と期間の数は、索引を通さずに表から読む (`NOT INDEXED`。索引のページだけ古い DB でも、見分けと数が変わらない))。`splitLegacyDatabaseFilePeriods` (`legacy-book-split.ts`) が大きさ (64MB) と期間の数 (100) を確かめてから `splitLegacyBookFilePeriods` で分け、`bundle-original/app/legacy/legacy-book.ts` の `splitLegacyDatabaseFile` が引っ越しと同じく、中身まで同じ期間をまとめ、古い利用者 ID の期間を入れ、決まりに合わない仕訳を外す。引っ越しと違うのは 1 つだけ: 同じファイルの中で、先に取り込む期間 (作られた順) と日付が重なる期間は取り込まず、移せなかった期間に入れる (引っ越しは前の版にあった物をそのまま移すので両方移す。取り込みは、日付が重なるだけの期間を足さない)。取り込みは指紋を使わないので、指紋 (前の版の変更の見張りのための物) は引っ越しと見張りの切り出し (`splitLegacyDatabaseIntoPeriods`) だけが作る。driver は `createInAppBookFiles` の `splitLegacyDatabaseFile` でこれを受け、`planLegacyDatabaseFileImport` (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`) が期間ごとに、ふつうの取り込みと同じ場合分けを出す。取り込むときは 1 期間ずつ、外した仕訳を先に覚えてから帳簿を入れる (覚えられなければその期間を入れない。入れられなかったら覚えた物を戻す)。途中で止まったら、そこまでの期間を残して「N 件のうち M 件を取り込みました」を返す。済んだら、ファイルが渡せなかった期間 (読めない・重なる) を移せなかった期間の一覧に足し (アプリが持っている期間と、もう一覧にある期間は足さない。取り込めた期間は一覧から外す。この端末の引っ越しで一度移した期間が一覧に入っても、前の版の変更の見張りは「読めるようになった期間」として出さない)、まとめた期間を覚え (`rememberLegacyMergedFiscalPeriods`。同じファイルをもう一度開いても数え直さない)、取り込んだ期間に移した日を付ける (バックアップした記録は付けない)。読める期間が 1 つもなければ「オープン会計の帳簿ではありません」として断る。
- 前の版のタブが開いていると DB のロック (`openkk-db:openkk.sqlite3`) が取れないので、そのタブを閉じるまで待つ。
- 書き出しは DB を開いてから `sqlite3_js_db_export` で行う。スキーマのページや先頭が壊れていて書き出せないときは、ファイルの中身をそのまま読み (`pool.exportFile`)、開けるかどうかはメモリの側で確かめる。前の版が書き込みの途中で落ちて journal が残っているときは、DB と journal の中身をメモリの側に写し、そこで SQLite に書きかけを戻させてから書き出す (この VFS (opfs-sahpool) は開くときに journal を戻さないため。前の版の DB と journal には書かない。戻せなければ、そのまま読む)。
- 前の版の DB と、取り込む帳簿のファイルは、読む前に `PRAGMA integrity_check` を流す。索引の指摘があれば (索引のページだけ古い、など) 写しの上で `REINDEX` し、索引の指摘が消えたらその写しを読む (使われていないページなど、索引と関係のない指摘が残っていても使う) (`bookFileWithSoundIndexes`。索引を通した読み出しが、誤りなしで行を落とすため。表そのものが壊れているときは直さず、今までどおり読めない期間として扱う)。アプリの中の帳簿は 1 冊まるごと書き直すので、起動のたびには流さない。

## PWA とオフラインキャッシュ

3 つの製品の `next.config.ts` は、`turbopack.resolveAlias` で `./sqlite3-worker1.mjs` を空のモジュールに差し替える。sqlite-wasm (3.54) の起点のファイルが、非推奨の Worker1 API の既定の worker としてこのファイルを参照し、その中の OPFS の worker は動的な URL で作るので、Turbopack が辿れず build が止まるため (openkk は Worker1 API を使わない。帳簿は db-shared がメモリの上で、前の版の置き場は browser-adapter の worker が opfs-sahpool で読む)。その worker は初期化の前に `globalThis.sqlite3ApiConfig` で「opfs」「opfs-wl」の VFS を止める。止めないと、sqlite-wasm が worker の中でふつうの OPFS の VFS を入れようとして補助の worker を起こし、Turbopack が書き換えたその URL に引数 (`vfs=opfs`) が付かず、補助の worker の例外が画面まで届いて起動が失敗する。

無印版のService Workerは静的エクスポートを事前保存する。正本は `scripts/service-worker.template.js` に置き、`gen-service-workers.mjs` が無印版の `public/sw.js` を生成する。Sim版とデモ版はService Workerを登録しないので作らない。

各アプリの `public/THIRD_PARTY_NOTICES.txt` は、ルートの `THIRD_PARTY_NOTICES.md` (使っている部品の一覧とライセンスの全文) をそのまま写した物で、`gen-third-party-notices.mjs` が書き、`check:generated` が食い違いを断る。配る Web 版の `/THIRD_PARTY_NOTICES.txt` で開ける (ページの読み込みはネットワークを先に見るので、Service Worker が動いていても返る)。事前保存はしない。

事前保存は2段階に分かれる。

- アプリシェル（テンプレートの `PRECACHE_URLS`）はビルド出力に必ず存在する。1つでも取得できなければインストールを完了させず、直前の完全なオフラインシェルを維持する。
- `/404.html` も先に貯める (なくてもインストールは止めない)。オフラインで、手元にもないページを開いたときは、ブラウザのエラーにせず `/404.html` を 404 で返す (前の版のアドレスは、そのページの中で移し先へ移る)。
- 本文の走査で発見した同一オリジンのアセットは推測なので、取得できなくてもインストールを続行する。Next.js が RSC ペイロードを HTML 内の JS 文字列として埋め込むため、走査結果には実在しないパス片が混ざる。

取得方針はドキュメントとmanifestがnetwork-first、静的アセットがcache-first。Worker スクリプトはキャッシュ済みの応答を URL なしで作り直して返す。Next.js の worker 起動スクリプトは自身の URL の `#params` から読み込む chunk を決めるが、キャッシュした応答は保存時の要求 URL を持つため、そのまま返すと別の worker の chunk を読んで起動が止まる。別オリジンとGET以外は対象外。実行時のキャッシュ保存失敗は取得済みの応答を妨げない。5xxとネットワーク障害だけ既存キャッシュへフォールバックし、4xxはそのまま返す。

各ビルドは `NEXT_PUBLIC_BUILD_ID` をService Worker URLの `v` クエリへ反映する。ページは自分のビルドを、受け持つ Service Worker に知らせる (`openkk-page-build`。受け持つ物が替わるたびに知らせ直す。`browser-adapter` の `browserOfflineCache`)。Service Worker は開いているページのビルドをキャッシュ `openkk-page-builds` に覚え、画面の移動で読む RSC の `.txt` (`/_next/` の外) は、そのページのビルドのキャッシュから返す (Service Worker と同じビルドなら cache-first。違うビルドでキャッシュになければネットワーク。ビルドの分からないページはネットワークを先に見て、どのビルドのキャッシュにも書かない)。版を配った直後に新しいページが古い Service Worker の下で動く間も、古いタブが新しい Service Worker に受け持たれた後も、ページと違うビルドの RSC を返して Next.js がページごと読み直すことはない。`/_next/static/` は名前に中身のハッシュを持つので、今のキャッシュになければほかのビルドのキャッシュからも返す。古いビルドのキャッシュは、有効化のときとページが知らせてきたときに消す。ただし、開いているページのビルドと、インストール中・待機中の Service Worker のビルドの物は残す。開いているページを調べられなかったときは何も消さず、有効化は止めない。古いビルドのキャッシュが残っている間も、オフラインで開くページ (HTML) は自分のビルドのキャッシュを先に見て (末尾に `/` のないアドレスは、`/` を付けたアドレスまで見る)、なければほかのビルドの物を返す。他用途のキャッシュは保持する。

`beforeinstallprompt` はインストール画面の描画前に発生し得るため、`browser-adapter` が読み込み時にイベントを購読し、単回利用のpromptをアプリ全体で保持する。`client-browser` はアダプタをファイルの先頭で import する。無印版はインストール画面に `BrowserStorageInstallPage` を使い、追加済みでないときだけ、ブラウザが帳簿のデータを消すことがあるので追加して使うよう 1 文で出し、ブラウザで使っていた帳簿を移す手順を、開いて読む形 (「ブラウザで使っていた帳簿を移すとき」) で添える。追加のボタンはいつも同じ場所に出し、追加できないときは押せない形にする。データを残さないデモ版・Sim版と、クラウドに置く版は `InstallPage`（注意書きなし）を使う。無印版のインストール画面は帳簿を開かずに出す (`OpenkkStartProviders`)。別のタブでアプリを開いていても待たない。

## テスト戦略

| レイヤー             | ツール     | 対象                                                                                                                                                                                                                                                       |
| -------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ユニット             | vitest     | ドメインロジック・パーサー・DB の実装                                                                                                                                                                                                                      |
| db ポートの契約適合  | vitest     | `OpenkkDbPort` 共有 conformance（`engine/test-support/db-port-conformance.ts`）を `db-shared` のメモリの上の db ポート・帳簿 1 冊・期間ごとの帳簿と `file-adapter` (`:memory:` とファイル)＋遅延非同期コアに通し、保存先が違っても挙動が一致することを保証 |
| E2E                  | Playwright | Sim版の操作フローと、無印版・デモ版の静的export・帳簿の置き場。締めフローでは仮帳票＝確定帳票＝概要図を実画面で検証                                                                                                                                        |
| パッケージ構造       | vitest     | workspace 整合性チェック (モジュールの種類・外部ごとの名前・エントリポイントごとの側・ポートを満たすエントリポイントの宣言)                                                                                                                                |
| backend ポートの契約 | vitest     | `BACKEND_CONTRACT_CASES` を、埋め込みの実装・期間ごとの帳簿・ファイルの上の帳簿に通す                                                                                                                                                                      |

`npm run test:e2e` は Sim版を専用 port 4306 で起動し、既存プロセスを再利用せず実行する。`npm run test:e2e:export` は無印版を静的exportして検査する。無印版のテスト (`tests-export`) は、初回の説明を見たことにしてから始める (`startApp`)。バックアップ・取り込み・前の版からの移行は `books.spec.ts` にあり、バックアップしたファイルや取り込むファイルは `file-adapter` (openkk-cli と同じ道) で読み書きして確かめる。前の版の帳簿は、前の版と同じスキーマ (5) と記録の形の DB を作り (`e2e/legacy-seed.ts` は 5 より新しい帳簿を置かない)、テストの中で SQLite Wasm を読み込んで、前の版と同じ開き方で OPFS に置いて試す。無印版の 1 年の流れ (前の版から移した期間に足して締め、次の期間を作り、バックアップを別のブラウザで開く) は `year-end-from-previous-version.spec.ts` にある。帳簿の置き場 (OPFS への保存と再読み込み・バックアップのダウンロード・2 つ目のタブの待ち・戻るで戻ったタブ) は、WebKit と Firefox でも `tests-other-browsers` で確かめる (プロジェクト `original-webkit`・`original-firefox`。WebKit は既定のコンテキストだと OPFS が使えないので、永続のコンテキストで開き、オリジンの OPFS がプロファイルの外に残るので、始めに空にする)。静的exportを配るテスト用のサーバー (`e2e/serve-export.mjs`) は、本番 (Firebase Hosting) と同じく末尾の `/` がないフォルダの URL を `/` 付きへ移し、本番と同じく無印版にだけ COOP・COEP を付ける。生成物・全workspace・全アプリ・E2Eをまとめた検査は `npm run check:full` で実行できる。
このリポジトリに `OpenkkDbPort` 実装を追加したら `runDbPortConformance` に通すこと。conformance は `engine/test-support/` にあり npm には公開しないので、外部の実装はこのリポジトリを参照する。
