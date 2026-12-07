# API Contract

## Packages

| Boundary                          | Package                         | Types                                                                                     |
| --------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------- |
| フロントエンド側の backend ポート | `@rubydogjp/openkk/driver`      | `OpenkkBackendPort`, `*Request`, `*Response`, `*ApiRecord`, `*Input`, `OpenkkApiErrorDto` |
| バックエンド側の受付              | `@rubydogjp/openkk/backend-api` | `OpenkkBackendApi`, `*Request`, `*Response`, `*ApiRecord`, `*Input`, `OpenkkApiErrorDto`  |
| バックエンド側の保存先            | `@rubydogjp/openkk/engine`      | `OpenkkDbPort`, `*DbRecord`, `*Db*Input`                                                  |
| Errors                            | `driver`・`engine` の domain    | `AppError`, `AppErrorLike`                                                                |

フロントエンド側 (`driver`) とバックエンド側 (`backend-api`) は、契約を独立に定義する。`test/package-structure.test.ts` が見つけるのは、境界の型 (名前が `Request`・`Response`・`ApiRecord`・`Input`・`ApiErrorDto` で終わるものと決めた interface) の名前と本文、エンドポイントの食い違いまで。選べる値の型 (`FiscalPeriodApiPhase` など) は比べないので、両側を手で合わせる。

振る舞いの契約は `@rubydogjp/openkk/driver/backend-contract` (開発の中では `@rubydogjp/openkk-driver/backend-contract`) の `BACKEND_CONTRACT_CASES` にある。backend ポート (`OpenkkBackendPort`) の実装は、これに通す。

## テキスト項目の上限

名称、摘要、取引先、独自カテゴリなどの自由入力は400文字まで。長さは UTF-16 の単位で数える (JavaScript の `length`。絵文字などは 1 文字で 2 と数えるので、200 文字まで)。符号位置で数えるとこれより長い文字列を通してしまう。ID、日付、認証値は対象外。
保存済みの文字列は、復元・本締め・翌期繰越・変更しない項目の再保存では入力上限にかかわらず保持する。

## 使えない文字

受付 (`backend-api`) が受ける全部の呼び出し (会計期間・仕訳・固定資産・仮締め・本締め。圧縮済みファイルの取り込み `importArchived` と、別の帳簿からの引き継ぎ `applyCarryoverFromArchive` を含む) で、引数のどこかの文字列 (キーも) に U+0000 があれば 400 (「使えない文字が含まれています」) で断る。ブラウザの SQLite Wasm は U+0000 を含む文字列を読むときにそこで切り詰めるので、1 件の仕訳で期間全体が読めなくなるのを防ぐため。保存済みのデータを読むときの決まりには入れない。db ポートの組み込みの実装 (`browser-adapter/books`・`db-shared/memory`・`file-adapter`。どれも `db-shared` で作る) も、受付を通らない書き込みに備えて、受け取った値を同じ決まりで 400 にする (種のデータを受け取る `createMemoryDb`・`openBookFile` は、種のデータも)。

## 仕訳の取引先と区分

仕訳の作成 (`entries.create`)・変更 (`entries.update`)・まとめての取り込み (`entries.importMany`) では、1 つの仕訳の明細の行 (`lines[]`) の `partnerName`・`taxCategoryId`・`businessCategoryId` を、どの行も同じ値にする。違う行があれば 400 で断る。
保存済みの仕訳は、行どうしの値が違っていても読み取り・本締め・翌期繰越・復元で断らない。

## 仕訳番号

`localId` は期間の中で一意 (`null` は数えない)。`entries.create`・`update` で使われている番号は `409`。`entries.importMany` は、期間にもうある番号と、同じ入力の中で 2 回目以降の番号の仕訳を飛ばし、足した件数を `importedCount` で返す。`virtual:` で始まる番号は本締めだけが作り、利用者の仕訳には使えない (`400`)。

## 値の省略

内部データのプロパティは必須とし、値がない場合は `null`、配列には空配列を使う。
PATCH 入力だけは「未指定 = 変更しない」を表すため省略可能にする。PATCH に知らないキー (書き間違いなど) があれば、期間も固定資産も `400` で断り、何も変えない。期首の行 (`openingBalanceLines[]`) は `id`・`accountId`・`amount` だけを保存し、応答もその 3 つだけを返す。

## Naming

| Suffix              | Meaning              |
| ------------------- | -------------------- |
| `*Request`          | REST request payload |
| `*Response`         | REST response body   |
| `*ApiRecord`        | API result record    |
| `*Input`            | operation input      |
| `*DbRecord`         | storage record       |
| `*Db*Input`         | storage input        |
| `OpenkkApiErrorDto` | error JSON           |

## HTTP Metadata

Use `OPENKK_HTTP_ENDPOINTS` for method, path, and success status.
Adapters own transport details. Backends own validation and `OpenkkApiErrorDto`.
Use `resolveOpenkkHttpResponse` to validate status and error bodies.
Use `openkkHttpTransportError` when no HTTP response was received.
A `204` response has no body: pass `body: null` to `resolveOpenkkHttpResponse`.
Timestamps (`createdAt`, `updatedAt`, `archivedAt`, and the maintenance `updatedAt`) are UTC ISO 8601 with milliseconds, exactly as `Date.prototype.toISOString()` writes them (`2026-01-01T00:00:00.000Z`). Any other form makes the success response malformed.

## Error JSON

```ts
type OpenkkApiErrorDto = {
  messageForDeveloper: string;
  messageForUser: string;
  originalMessage: string | null;
  statusCode: number | null;
  code: string | null;
};
```

Typical status codes: `400`, `401`, `404`, `409`, or `null`.
`401` means the sign-in has expired: when any call other than `auth` fails with `401`, the client ends the session and shows the sign-in again (`wrapWithSessionExpiry`). Use it only for that, not for "not allowed" (use `404` or `409`).
Maintenance mode uses `code: MAINTENANCE_MODE_ERROR_CODE`; `isMaintenanceModeError` reads that `code`.
A `400` that refuses the input without a message written for the user carries `code: INVALID_REQUEST_ERROR_CODE` (`"invalid_request"`) and the general `messageForUser` 「入力内容を確認してください」. The client may show its own message for the situation instead (the book file import does). A refusal whose `messageForUser` was written for the user carries `code: null`.
For HTTP errors, the HTTP status overrides `OpenkkApiErrorDto.statusCode`.
Missing or malformed error bodies become a safe client-side `OpenkkApiErrorDto`.

## Backend Port

Implement `OpenkkBackendPort` to replace the backend.

```ts
type OpenkkBackendPort = {
  auth: AuthApi;
  preClosings: PreClosingsApi;
  closings: ClosingsApi;
  entries: EntriesApi;
  fiscalPeriods: FiscalPeriodsApi;
  fixedAssets: FixedAssetsApi;
  masterData: MasterDataApi;
  maintenance: MaintenanceApi;
};
```

`OpenkkBackendApi` is the same shape without `maintenance`.

## Value Rules

| Value                       | Rule                                                                       |
| --------------------------- | -------------------------------------------------------------------------- |
| date                        | `YYYY-MM-DD`                                                               |
| `businessRate`              | `0..1`                                                                     |
| amount                      | non-negative safe integer                                                  |
| `usefulLife`                | integer, `2..100` (作成と耐用年数の変更。保存済みの記録は `1..100`)        |
| `depreciationRate`          | read only, thousandths, `0.001..1`                                         |
| `openingBookValue`          | `null` if bought in the period, else `1..cost` (`0..cost` for intangibles) |
| fixed-asset disposal fields | sold: date and price; disposed: date; otherwise `null`                     |

`fiscalPeriods.start` moves a `pre_opening` period to `journalizing`.

`FiscalPeriodArchiveImportInput` creates a new active period with a new ID, in the `phase` the archive records (for example `post_closing`). It is used both for an archive zip from an earlier version and for a `.openkk` book file imported into a backend that does not keep book files (Sim, demo and the cloud version).

`fiscalPeriods.createNext` creates the next period atomically from a closed period with completed document receipt. It carries balances, selected reversals and the fixed assets that are still held (`active`, and `retired` ones kept at their memorandum value) from stored data. The source may already be archived but not purged, and the next period must start on the day after the source ends.

`fiscalPeriods.applyCarryover` and `fiscalPeriods.applyCarryoverFromArchive` overwrite the chosen items of a period that already exists. See "26.3.1 からの変更".

## Fiscal Period Policy

`OpenkkConfig.fiscalPeriodPolicy` holds two switches.

| Field                           | Default | Meaning                                                                                                                                                                                                                                                          |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allowLegacyArchiveImport`      | `true`  | Allow importing an archive zip made by an earlier version (legacy import).                                                                                                                                                                                       |
| `nextFiscalPeriodRemovesSource` | `false` | The backend removes the source period, with its records, when `fiscalPeriods.createNext` creates the next one. Step 6 asks before creating ("the source goes away and cannot be brought back; back it up first"), and the driver drops the source from its list. |

`opening` is always present: a period without opening balances carries an empty one.

`opening` holds what the period received from the period before it: `balanceLines` (the closing balance sheet, as rows and amounts) and `journals` (the opening reversals). `PATCH /fiscal-periods/{id}` writes only the balances, through `openingBalanceLines`. The reversals are written only by the carryover (`createNext`, `applyCarryover`, `applyCarryoverFromArchive`), which computes the whole set from the entries chosen at that time and replaces it, and by importing an archive or book file. A patch that sends `opening` is `400` and changes nothing.

## 26.3.1 からの変更

26.3.1 の契約で動くバックエンド (クラウド版の Go のサーバーなど) が、この版のフロントエンド側とつなぐために合わせること。

- 本締めの照合 (`buildExpectedClosingEntries`) で家事按分の振替を作るときの科目の種類は、その期間の版 (`masterSetId`) の科目から引く。版にない科目 (ほかの版にだけある科目) は、その科目を持つ版から引く (`bookAccountsOfMasterSet`)。サーバーも同じにすること (前は最新の版の科目の種類で作っていたので、版で科目の種類が変わると照合が合わなくなる)
- `PATCH /fiscal-periods/{id}` の入力の `opening` (期首の残高と再振替をまとめて置き換える) をやめ、期首の残高だけの `openingBalanceLines` にした。再振替 (`opening.journals`) は引き継ぎ (`createNext`・`applyCarryover`・`applyCarryoverFromArchive`) と、バックアップ・帳簿のファイルの取り込みだけが書く。`opening` を送る PATCH は `400` で、何も変えない。`openingBalanceLines` を送る PATCH は、今の再振替をそのまま残す。サーバーも同じにすること (26.3.1 の画面の「補助 → 再振替」で 1 件ずつ直すと期首を丸ごと送っていたので、2 台で直すと後の保存が先の保存を消していた)

### 足したエンドポイント

| backend ポートのメソッド                  | HTTP                                                     | 入力                                         |
| ----------------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| `fiscalPeriods.applyCarryover`            | `POST /fiscal-periods/{id}/apply-carryover`              | `FiscalPeriodCarryoverApplyInput`            |
| `fiscalPeriods.applyCarryoverFromArchive` | `POST /fiscal-periods/{id}/apply-carryover-from-archive` | `FiscalPeriodCarryoverFromArchiveApplyInput` |
| `entries.applyChanges`                    | `POST /fiscal-periods/{fiscalPeriodId}/entries/changes`  | `EntryChangesInput`                          |
| `masterData.getMasterSets`                | `GET /master/sets`                                       | なし                                         |

引き継ぎの 2 つ (`applyCarryover`・`applyCarryoverFromArchive`) は、成功すると `200` で `{ fiscalPeriod }` を返す。決まり:

- 引き継ぎ先 (`{id}`) は `active` で、`pre_opening` か `journalizing` の期間だけ。それ以外は `409`
- 引き継ぎ元は本締め (`post_closing`) と書類の受け取り (`documentsReceivedCompleted`) を終えていて、`purged` でなく、引き継ぎ先の開始日が引き継ぎ元の終了日の翌日であること (すぐ前の期間からだけ引き継げる。26.3.1 は「終了日より後」なら間が空いていても通した。`createNext` も同じ)。違えば `409` (日付は `400`)。`applyCarryover` の元は同じ利用者の別の期間 (`sourceFiscalPeriodId`。引き継ぎ先と同じなら `400`)、`applyCarryoverFromArchive` の元は入力の `archive` (別の帳簿ファイルから読んだ期間) で、`archive` は `importArchived` と同じ決まりで確かめる
- `carryBalances: true` なら期首の残高を元の期末の残高で置き換え、`openingBalancesCompleted` を `true` にする。`false` なら今の期首の残高をそのまま残す。`carryBalances` と `carryFixedAssets` がどちらも `false` なら `400` (引き継ぐ物がない。`applyCarryover` は `reversalEntryIds` も `null` のときだけ)
- `carryFixedAssets: true` なら、引き継ぎ先の固定資産のうち取得日が引き継ぎ先の開始日より前のものを消してから、元の固定資産のうち引き継げるもの (`status` が `active` と、償却が済んで帳簿価額が備忘価額 (有形は 1 円、無形は 0 円) の `retired`。`CARRIED_FIXED_ASSET_STATUSES`。取得日が 2007 年 3 月 31 日以前の旧定額法の資産と、減価償却しない科目 (土地など) の資産は除く) を入れる。取得日が引き継ぎ先の期間の中にあるもの (その期間に買って登録したもの) と、引き継ぎ先にある台帳の外の資産 (旧定額法の資産・減価償却しない科目の資産。元からは入らないので、消すと代わりがない) は残す (`keepsFixedAssetOnCarryover`)。`false` なら触らない
- `carryFixedAssets: true` で、消すはずの固定資産 (取得日が引き継ぎ先の開始日より前のもの) に、引き継ぎ先で売却・廃棄を記録したもの (`status` が `sold`・`disposed`) があれば `409` で断り、何も変えない (`assertFixedAssetsReplaceableByCarryover`)。入れ替えると、その期間に記録した売却・廃棄が黙って消え、本締めで売った資産に償却が付くため
- 再振替に使う勘定科目は、未収入金・未収収益・前払金・前払費用・貯蔵品・未払金・未払費用・前受金・前受収益だけ。26.3.1 にあった在庫の科目 (棚卸資産・商品・製品・原材料・仕掛品) は外した (期末のしーくりくりしーと二重になるため)
- 再振替: `applyCarryover` の `reversalEntryIds` (元の期間の仕訳の ID) は、`null` と `[]` で意味が違う。`null` は「今の期首の再振替仕訳を残す」、`[]` は「再振替仕訳を消す」、要素があれば「その仕訳から作り直す」。`null` を `[]` と同じに扱うと、利用者が入れた再振替仕訳を消してしまう。`applyCarryoverFromArchive` は再振替を選ばず、いつも今の期首の再振替仕訳を残す (フロントエンド側に別の帳簿ファイルから再振替を選ぶ場面がないため)。`fiscalPeriods.createNext` の `reversalEntryIds` は、今までどおり配列だけ (`null` は来ない)
- 1 つのトランザクションで行い、途中で失敗したら何も変えない

### 仕訳をまとめて変える (`entries.applyChanges`、`POST /fiscal-periods/{fiscalPeriodId}/entries/changes`)

- 入力は `EntryChangesInput` = `{ updates: { id, input }[], creates: EntryUpsertInput[], removeIds: string[] }`。成功すると `204`
- 消す・変える・足すを 1 つのトランザクションで行い、どれか 1 つでも断られたら何も変えない (CSV での上書きが途中で止まって、仕訳帳が半分だけ書き換わらないため)。中では、消す → 変える → 足すの順に当てる
- 期間は `journalizing`。足すだけ (`updates` と `removeIds` が空) なら `pre_opening` でもよい。ほかは `409`
- 形の決まり (違えば `400`): 3 つとも配列。`updates` の要素は `id` (空でない文字列) と `input` (オブジェクト) を持つ。`updates` の `id` と `removeIds` を合わせて、同じ ID は 1 回だけ
- `updates` と `removeIds` の ID は、その期間の仕訳であること (違えば `404`)。`updates` と `creates` の仕訳は、`entries.create`・`entries.update` と同じ決まりで確かめる (取引先と区分・文字数・U+0000 など。違えば `400`)。`creates` の `localId` は、ほかの仕訳 (消したあと) とも、`creates` どうしでも重ならないこと (重なれば `409`)。`updates` で 2 件の `localId` を入れ替えることはできない (1 件ずつ当てるので `409`)
- 上限は足す分 (`creates`) だけに `entries.importMany` と同じ件数と明細数をかける。変える・消す件数には上限をかけない (全部の行を直した CSV を通すため。分けて取り込むと、ファイルにない仕訳が消えるので、分けるよう案内しない)
- フロントエンド側 (`applyJournalTableChanges`) は、CSV での上書きをこの 1 回で送る
- サーバーにこのエンドポイントがないうちは、フロントエンド側の HTTP の backend ポートの実装で 1 件ずつに分けて送ってよい。そのときは仕訳を失わない順にする: 変える (`entries.update`) → 足す (`entries.importMany`。返った `importedCount` が足した件数と違えば、消さずに止める) → 消す (`entries.remove`)。途中で止まると一部だけ反映されるので、番号のない行がもう足されていることがあると知らせる。エンドポイントがあるかどうかは、`404` の数字ではなく、サーバーの版などで見分ける (`404` は「その期間の仕訳でない」にも使う)

### 科目と区分の版 (`masterSetId`)

- `GET /master/sets` は `200` で `{ masterSets: MasterSetApiRecord[] }` を返す。`MasterSetApiRecord` は `{ id, name, effectiveFrom, bookAccounts, taxCategories, businessCategories }` で、中身の形は今の 3 つのエンドポイント (`/master/book-accounts` など) と同じ。古いものから順に並べ、`effectiveFrom` (`YYYY-MM-DD`) は後の版ほど大きい。最初の版は `jp-2026` (版を持たない期間をこの版と読むため、必ず返す)。今の 3 つのエンドポイントは最新の版の中身を返すまま残す。フロントエンド側は `/master/sets` が `404` のときだけ 3 つのエンドポイントから `jp-2026` の 1 版を作るので、サーバーの更新が後になっても動くが、版ごとの一覧は使えない。科目の `kana` は 5 文字ほどの半角カナの検索キーで、フロントエンド側は仕訳の科目の検索で読みの頭を引くのに使う (ひらがな・カタカナのどちらで打っても当てる)。`description`・`sortOrder` は参考の値で、フロントエンド側は読まない。並びは返した順をそのまま使う (版のファイルでは `sortOrder` をファイルの順に増やし、`kana` を空にしない。`npm run check:master-data` が確かめる)
- `FiscalPeriodApiRecord` に `masterSetId: string` を足した。フロントエンド側は、HTTP の応答を読むところ (`resolveOpenkkHttpResponse`) で、来ない・`null`・空なら `jp-2026` で埋める (それより内側は、どの期間にも版があるものとして読む)
- `create`・`createNext` で作る期間の `masterSetId` は、サーバーが開始日で決める (`effectiveFrom` が開始日以前の版のうち最新。`masterSetForStartDate`)。入力には来ない。開始日を変えても版は変えない
- `importArchived`・`applyCarryoverFromArchive` の `archive.fiscalPeriod.masterSetId` は、あればそのまま保ち (サーバーの知らない版でも)、なければ `jp-2026` にする。空や前後に空白のある文字列は `400`
- `PATCH /fiscal-periods/{id}` の入力に `masterSetId` を足した (`FiscalPeriodPatchInput`)。`pre_opening` と `journalizing` の期間だけ変えられ、`pre_closing` は今までどおり `409`、`post_closing` も `409` (書類の受け取り以外は変えられない)。サーバーの知らない版 ID は `400`。切り替えても仕訳・固定資産・期首は書き換えない
- 仕訳・固定資産の `bookAccountId` は、サーバーの知っているどれかの版にある ID なら受け付ける (期間の版にあるかは問わない)
- 科目・区分の ID は中身を読まない文字列で、正規化 (Unicode の NFC など) をせずにそのまま比べる

### 固定資産の売却の代金の入った先 (`disposalProceedsTo`)

- `FixedAssetApiRecord` に `disposalProceedsTo: "bank" | "cash" | "owner" | "receivable" | null` を足した。売却 (`status: "sold"`) のときだけ値を持てる。`FixedAssetPatchInput` でも送れる。売却以外で `null` でない値、または知らない値は `400`。売却で `null` は「普通預金」として扱う (26.3.1 までに保存した売却と同じ)。フロントエンド側は、来なければ `null` と読む
- 本締めで照合する売却の自動仕訳 (`buildExpectedClosingEntries`) を変えた。借方に代金 (`bank` と `null` → 普通預金 `acct_bank`、`cash` → 現金 `acct_cash`、`owner` → 事業主貸 `acct_proprietor_withdrawal`、`receivable` → 未収入金 `acct_accrued_revenue`)、貸方に処分日の帳簿価額 (資産の科目)。差額は、益なら貸方 事業主借 (`acct_proprietor_loan`)、損なら借方 事業主貸 (`acct_proprietor_withdrawal`)。固定資産売却益・売却損 (`acct_revenue_固定資産売却益`・`acct_expense_固定資産売却損`) は使わない (個人の事業用資産の売却は譲渡所得で、事業所得に入れないため)。廃棄 (`disposed`) は今までどおり固定資産除却損。サーバーは同じ計算で照合すること。本締め済みの期間に保存されている仕訳は書き換えない
- `importArchived`・`applyCarryoverFromArchive` の `archive.fixedAssets[].disposalProceedsTo` は、あれば保ち、なければ `null` にする
- `receivable` (まだ受け取っていない・下取り) はあとから足した値。サーバーも受け、照合の計算に入れること。足す前のサーバーはこの値を `400` で断る

### マイナスの元入金 (`a:元入金`)

- 期首の行 (`OpeningBalanceLineApiRecord`) の金額は今までどおり 0 以上。マイナスの元入金は `accountId: "a:元入金"` (資産の側の元入金) と、その絶対値で表す。期首の資産合計と負債・純資産合計の一致は、`a:` と `l:` の合計で今までどおり確かめられる
- 引き継ぎ (`createNext`・`applyCarryover`・`applyCarryoverFromArchive`) で元入金がマイナスになったら `a:元入金` を出す。26.3.1 は `a:事業主貸` を出していたが、青色申告決算書では期首の事業主貸・事業主借の欄は書かない (斜線) ため改めた。サーバーも同じ計算にすること。保存済みの期首 (前に `a:事業主貸` として入った物) は書き換えない。次の引き継ぎでは、事業主貸・事業主借・元入金をまとめて元入金に入れる (`buildCarryoverOpeningBalances`)
- フロントエンド側は `a:元入金` を、貸借対照表の元入金の欄にマイナス (「△」) で出し、総勘定元帳では元入金の口座の期首を借方に置く

### 期間の削除 (`DELETE /fiscal-periods/{id}`)

- どの `phase` の期間も消せる。今までの「`pre_opening` 以外は `409`」をなくした。期間の仕訳・固定資産・期首も一緒に消す
- フロントエンド側は、期間の選択の行の「…」→「リストから削除」で呼ぶ (確認のあと)

### 開始前の期間の日付 (`PATCH /fiscal-periods/{id}`)

- `pre_opening` の期間の `startDate`・`endDate` を変えると、期首の再振替 (`opening.journals`) のうち新しい日付の外になるものを消す (`openingJournalsWithinDates`)。26.3.1 は「期首仕訳の日付を会計期間内にしてください」で `400` にしていたが、再振替は引き継ぎだけが書くので、利用者には直す手がなかった。期首の残高と、中に残る再振替はそのまま
- フロントエンド側は、日付を「開始する」のときに保存するので、開始の確かめで「期間外のデータ (再振替 N 件) は破棄されます。引き継いだデータに注意してください。」と知らせる。サーバーも同じにすること
- 期首の残高に 0 でない行があるか、`openingBookValue` を持つ固定資産 (期首より前に取得した資産) がある期間は、`startDate` を変えると `409` (「期首の残高や、期首より前に取得した固定資産があるため、開始日は変えられません …」。`assertFiscalPeriodStartKeepsItsOpening`)。どちらも今の開始日の時点の値で、開始日を動かしても直らないため (開始日を前へ動かすと重なった月の償却が二重に入り、後ろへ動かすとあいだの月を償却しないまま残る)。別の帳簿から引き継いだ期間は、引き継ぎ元の期間が同じ帳簿にないので、日付の重なりの確かめでは止まらない。`endDate` は今までどおり変えられる。別の開始日にするときは、期間を消して作り直し、引き継ぎ直す。引き継いだ再振替は期首の日付で書くので、この決まりのもとでは、日付を変えて期間の外になることはない (期首の残高のない期間に残る再振替だけが、上の「消す」に当たる)
- フロントエンド側は、そういう期間の手順 1 で開始日を読み取り専用にし、この文を出す (`holdsTheOpeningOfItsStart`)。サーバーも同じにすること

### なくしたエンドポイントと設定

- `POST /fiscal-periods/{id}/archive` と `POST /fiscal-periods/{id}/purge-archived-data` (圧縮保存と、圧縮保存したデータの削除) はもう呼ばない。サーバーに残しておいてもよいが、フロントエンド側からは来ない
- `OpenkkConfig.fiscalPeriodPolicy` の `maxActivePeriods`・`archiveRetention`・`ephemeralArchiveWarning` をなくした。残っているのは `allowLegacyArchiveImport` だけ。期間の数を上限で絞る使い方 (「圧縮保存するまで次の期間を作れない」) はできなくなったので、それに頼っていたバックエンドは上限を外すこと。外さないと、利用者は次の期間へ進めない

### 読み方を変えたもの

- `archiveStatus: "archived"` の期間は、ふつうの (`active`) 期間として扱う。フロントエンド側は HTTP のバックエンドから来た `archived` を `active` と読む。バックエンドも、日付の重なり・変更・引き継ぎ元で `active` と同じ決まりを当てる (下の「Archived periods (legacy)」)
- `importArchived` は、以前の版の zip だけでなく、`.openkk` の帳簿ファイルの取り込みにも使う (Sim版・デモ版・クラウド版)。届く `archive.fiscalPeriod.archiveStatus` は、帳簿のファイルと帳簿をまたぐ引き継ぎ (openkk-cli) では `"active"`、前の版の zip では `"archived"`。どちらでも、作る期間は `active` にする
- 期首の再振替 (`opening.journals`) のうち、どの行の金額も 0 の物 (行のない物も) はなくす。組み込みの保存先は、保存してある物をスキーマの版 6 への移行で消し、圧縮済みファイルの取り込みでも落とす (`withoutLegacyDraftOpeningJournals`)。26.1 までの「補助 → 再振替」は「追加」を押した時点で 0 円の下書きを保存していて、再振替を直す画面をなくした今は消す手段がなく、残っていると期首のBSを完了できない (完了のときは再振替に正の金額と摘要を求めるため)。圧縮済みファイル・帳簿のファイルの取り込みでも落とす。サーバーも同じにすること (応答の `opening.journals` に出さない・期首の完了の確かめに入れない・本締めの照合に入れない)
- 入力済み (`openingBalancesCompleted: true`) の期首の残高で貸借が合わない物は、元入金を「ほかの行の資産 − 負債」にそろえる (マイナスなら `a:元入金`。`l:元入金` と `a:元入金` の行は置き換える)。26.1 の「次期を作成」は期首に元入金を書かず、2 回目からは前の年の元入金が抜けた額を書いていたため、26.2 からは読めなかった。組み込みの保存先はスキーマの版 6 への移行で、版 1 の圧縮済みファイルの取り込みは `withLegacyBalancingCapital` でそろえる。バックエンドも同じにすること
- `importArchived`・`applyCarryoverFromArchive` で、本締め済みでない期間 (`phase` が `post_closing` でない) の仕訳のうち `localId` が `virtual:` で始まるもの (本締めで作る仕訳) は、取り込まずに落とす (`withoutClosingGeneratedEntriesBeforeClosing`。無印版の .openkk の取り込みも同じ)。26.3.1 はそのまま入れていた。この仕訳は本締めでしか作らず、仮締めの取り消しと本締めで消して作り直すので、本締めの前の期間には要らない。v26.1 の本締めは「自動の仕訳を保存する → 本締めを呼ぶ」の 2 回で、間で止まると仮締め中の期間にこの仕訳が残っている。サーバーも同じにすること
- 期首の残高 (`opening.balanceLines`) の `accountId` は今までどおり `a:<名前>` / `l:<名前>` で、バックエンドは名前を確かめない。名前は貸借対照表の行の名前 (`a:その他の預金`・`a:棚卸資産` など。どの行にも入らない科目は科目の名前)。
- 引き継ぎ (`createNext`・`applyCarryover`・`applyCarryoverFromArchive`) は、引き継ぎ元の期末の貸借対照表の行と金額を、そのまま引き継ぎ先の期首に置く。引き継ぎ元の期首の残高と仕訳を、引き継ぎ元の版 (`masterSetId`) の `balanceSheetRows` で行に集める (普通預金・貯蓄預金 → その他の預金、商品・製品 → 棚卸資産、長期借入金 → 借入金 など。[`features.md`](./features.md) の「貸借対照表の行」の表。どの行にも入らない科目は科目の名前のまま)。集めた残高が借方なら `a:<行の名前>`、貸方なら `l:<行の名前>`。ただし、再振替できる科目 (版のデータの `accountsReversedAtOpening`。2026年版は未収入金・未収収益・前払金・前払費用・貯蔵品・未払金・未払費用・前受金・前受収益) は行に集めず、科目の名前のまま置く (`isCarriedUnderItsOwnName`)。元入金にまとめる科目も版のデータに持つ (`accountsCarriedIntoCapital`。2026年版は事業主貸・事業主借・元入金)。どちらも、同じ科目はどの版でも同じ扱いにする (生成のときに確かめる)。在庫の科目 (商品・製品・原材料・仕掛品) は棚卸資産の行に集める (簡単入力ガイドのしーくりくりしーは棚卸資産の科目を動かす)。26.3.1 は科目の名前ごとに置いていた。サーバーも同じ計算にすること (`buildCarryoverOpeningBalances`。行の定義は `resources/gen/master-sets/<版>.json`)。保存済みの期首は書き換えない

### 計算を変えたもの

- 家事按分の振替 (`buildBusinessRateTransfer`) で、行の金額のうち事業の分は「金額 × 事業割合」を 1 円未満で四捨五入した額 (`businessShareOfAmount`)。事業割合を 100 万分の 1 の単位の整数に直してから整数で計算する (整数に直すときは四捨五入 = `Math.round(事業割合 × 1,000,000)`。切り捨てると、小数 2 桁の % の約 13% の組み合わせで整数がずれ、本締めの照合が合わなくなる)。26.3.1 は浮動小数のまま `Math.round(金額 × 事業割合)` にしていて、金額と割合の組み合わせによって 1 円ずれていた (例: 1,450 円・29% は、今は事業の分 421 円・個人の分 1,029 円、26.3.1 は 420 円・1,030 円)。サーバーは同じ計算で照合すること。違うと、その仕訳のある期間の本締めが `409` になる
- 事業割合の単位は 100 万分の 1 (`BUSINESS_RATE_UNITS_PER_ONE`。engine と driver に 1 つずつ置き、同じ値であることを `test/shared-limits.test.ts` で確かめる。桁を変えるときはこの定数を変え、保存済みの割合を新しい単位にそろえる移行を足す。版 6 の移行の中の単位は 1,000,000 に固定)。仕訳・固定資産の作成と変更・取り込み (`importMany`・`applyChanges`)・圧縮済みファイルの取り込み・前の版の仕訳ファイルの読み込みは、受けた割合をこの単位に四捨五入してから保存する (`businessRateOnTheUnit`)。前の版の帳簿に残っている細かい割合は、帳簿の版 6 への移行で同じ単位にそろえる。画面と書き出しは保存した割合をこの単位の桁まで出す (1/3 は 33.3333%。3,000,000 円の事業の分は 999,999 円)
- 引き継ぎで作る再振替の摘要は「再振替: 元の摘要」で、400 文字 (UTF-16 の単位) を超える分を切る。切る位置でサロゲートペアが割れるときは、その前で切る (`reversalDescription`)。26.3.1 は切らずに 400 文字を超える摘要を書いていた
- 減価償却は法定の定額法にした。その期間の償却費は「取得価額 × 償却率 × その期間に使った月数 ÷ 12」を 1 円未満で切り上げた額 (式の全体を計算してから 1 回だけ切り上げる。国税庁の確定申告書等作成コーナーと同じ) で、期首の未償却残高 (期間の中に取得した資産は取得価額) から備忘価額を残す額までにする。備忘価額は有形の資産が 1 円、無形固定資産 (科目がソフトウエア・その他の無形固定資産) が 0 円 (法定どおり 0 円まで償却する。`memorandumBookValueOf`)。使った月数は、取得日と期首の遅い方の日から期末 (売却・廃棄は処分日) までを暦に従って数え、1 か月に満たない端数は 1 か月にする (`monthsUsedInPeriod`)。暦年の期間では、取得した月と処分した月を含めて数えた月数と同じになる (同じ年に取得して処分し、処分の日の日付が取得の日の日付より前なら、それより 1 か月少ない)。月の途中から始まる 1 年の期間で期首より前に取得した資産は 12 か月。償却率は資産に持つ `depreciationRate` で、期首の未償却残高は資産に持つ `openingBookValue` (下の「固定資産に足した値」)。どちらも過去の期間を遡って計算し直さない。26.3.1 は「(取得価額 − 1) × 取得からの月数 ÷ 耐用年数の月数」の累計から帳簿価額を出していて、法定の償却率 (減価償却資産の耐用年数等に関する省令 別表第八。耐用年数 3 年は 0.334、6 年は 0.167 など) と額が違い、前の期間の数字を毎年計算し直していた。サーバーは同じ計算で照合すること (`computeFixedAssetPeriodDepreciation`・`buildExpectedClosingEntries`)

- 本締めが作る売却の仕訳 (`localId` は `virtual:virtual-fixed-asset-sale-<資産の id>`) は、代金があれば行の税区分を `tax_10` (課税 10%) にする (事業用の資産の売却は課税取引)。代金が帳簿価額より少ない (損が出る) ときは、売却の仕訳を「代金 / 資産 (代金と同じ額)」にし、帳簿価額との差を別の仕訳 (`localId` は `virtual:virtual-fixed-asset-sale-difference-<資産の id>`、日付は売却の仕訳と同じ処分日、`businessRate` は資産の事業割合、摘要「<名前>の売却 (帳簿価額との差)」、「事業主貸 / 資産」、`tax_out_of_scope`) に分ける。本締めの照合は `localId`・日付・`businessRate` も比べる。税区分は 1 つの仕訳で 1 つなので、課税 10% の仕訳の借方の合計がいつも代金になるようにするため。益が出るときは 1 本 (「代金 / 資産・事業主借」)。代金が 0 円の売却は分けず、売却の仕訳 1 本を「事業主貸 / 資産 (処分日の帳簿価額)」にする (帳簿価額も 0 円なら作らない)。代金が 0 円の売却・除却・減価償却・家事按分の振替は今までどおり `tax_out_of_scope`。26.3.1 は売却を 1 本の `tax_out_of_scope` にしていた。本締めの照合は税区分も比べるので、サーバーも同じにすること

### 固定資産に足した値

- `FixedAssetApiRecord` に `depreciationRate` (償却率。1,000 分の 1 の単位の `0.001..1`) と `openingBookValue` (その期間の期首の未償却残高。期首より前に取得した資産だけ `1..acquisitionCost` (無形固定資産は `0..acquisitionCost`) の整数、期間の中に取得した資産は `null`) を足した
- `depreciationRate` はバックエンドが決める。資産を作るとき、または耐用年数を変えるときに、その期間の版 (`masterSetId`) の `straightLineDepreciationRates` (耐用年数ごとの率。`ratePerMille` は 1,000 分の 1 の単位の整数。`resources/gen/master-sets/<版>.json`) から引いて持つ (`straightLineDepreciationRateOfMasterSet`)。あとで表が変わっても、持っている率は変えない。フロントエンド側が `depreciationRate` を送ったら `400`
- `FixedAssetCreateInput` は `openingBookValue` が要る (期間の中に取得した資産は `null`)。`FixedAssetPatchInput` でも変えられる。期首より前に取得した資産で、`null`・備忘価額 (有形は 1 円、無形は 0 円) より小さい値・取得価額より大きい値なら `400`。期間の中に取得した資産で `null` 以外も `400`。送らなければ `400`
- 引き継ぎ (`createNext`・`applyCarryover`・`applyCarryoverFromArchive`) は、引き継ぎ元の期末の未償却残高 (引き継ぎ元の期首の未償却残高からその期間の償却費を引いた額) を、引き継ぎ先の `openingBookValue` に書き、`depreciationRate` はそのまま写す
- 期間の開始日を変えて、ある資産の取得日が期首の前と後で入れ替わるなら `400` (`openingBookValue` の有無が合わなくなるため。取得日を直してから変える)。`openingBookValue` を持つ資産があるときは、その前に開始日の変更そのものを `409` で断る (上の「開始前の期間の日付」)
- この 2 つの値を持たない記録 (26.3.1 の DB の行・以前の版の zip・`depreciationRate` のない帳簿のファイル) は、読むときに `depreciationRate` を耐用年数から表で引き、`openingBookValue` を、取得日から毎年この計算で償却してきたものとして出す (前の年までの期間は、期首と同じ月日から始まる 1 年ずつとみなす。`legacyFixedAssetTerms`)。26.3.1 の資産は利用者が前年の確定申告 (法定の計算) を見て入れた物で、利用者が 26.3.1 で本締めした期間はないため (本締め済みの期間は見本のデータにしかない)。26.3.1 で `retired` (償却済み) にした資産のうち、処分日がなく、この計算で期末にまだ備忘価額 (有形は 1 円、無形は 0 円) より多く残る物は `active` として読む (26.3.1 の計算では、どの資産も期末に 1 円になっていた)。スキーマの版 6 への移行ではこの 2 つの値を書かず、読むときに埋める。無印版は 26.3.1 の DB から期間ごとの帳簿へ移すときに、こうして出した値を帳簿に書く (そのあとは保存した値を読み、計算し直さない)

### 受付で断るようにしたもの

- `status: "retired"` (償却済み) にできるのは、期末の帳簿価額が備忘価額 (有形は 1 円、無形は 0 円) まで下がる資産だけ。下がらない資産を `retired` にする作成・変更 (`fixedAssets.create`・`patch`) と `importArchived` は `400` (「期末時点で償却が終わっていない固定資産は償却済みにできません」。`assertFixedAssetMatchesRules`)。26.3.1 は期中でも償却済みにできた。引き継ぎは `retired` を備忘価額のままの資産として扱うので、サーバーも同じにすること
- 再振替に選んだ仕訳 (`reversalEntryIds`) が、本締めで作った仕訳 (`localId` が `virtual:` で始まる。期首の再振替から作ったものなど) なら `400` (`buildCarryoverOpeningJournals`)。26.3.1 は受け付けていて、前の年の再振替をもう一度戻すと費用が 2 重になり、ない未払金が残っていた。フロントエンド側も候補に出さない
- 仕訳の取引先・税区分・事業区分は 1 つの仕訳で 1 つ。行どうしで違えば `400` (上の「仕訳の取引先と区分」)
- 文字列に U+0000 があれば `400` (上の「使えない文字」)
- 自由入力は 400 文字まで (上の「テキスト項目の上限」)。保存済みのデータの読み込みには当てない
- 仕訳番号 (`localId`) は 100 文字まで。作成・変更・まとめての取り込み・`applyChanges` で、長ければ `400`「仕訳番号は100文字までです」(変えない番号は通す)
- `401` は「サインインが切れた」だけに使う (上の「Error JSON」)
- 利用者向けの文を持たない `400` (`messageForUser` は「入力内容を確認してください」) には `code: "invalid_request"` を付ける (上の「Error JSON」)。フロントエンド側は、帳簿のファイルの取り込みでこの `code` を見て、自分の文 (「帳簿のファイルを取り込めませんでした」) を出す。26.3.1 は `code` を付けていなかった
- 本締めの照合が合わないときの `409` は、`messageForDeveloper` に、送られた件数と期待した件数、片方にしかない仕訳の番号 (`localId`。10 件まで) を入れる (`assertClosingEntriesMatch`)。利用者向けの文は今までどおり
- 固定資産を作るとき、または耐用年数を変えるときは、耐用年数を 2 年以上にする (税法の表は 2 年から。違えば `400`「耐用年数は 2 年以上にしてください」)。会計期間を作るとき (`create`・`createNext`)、または開始日・終了日を変えるときは、期間を 1 年以内にする (終了日は開始日の 1 年後の前日まで。違えば `400`「期間は 1 年以内にしてください」)。どちらも、前からある記録の読み込み・取り込み (`importArchived`・帳簿の取り込み・引き継ぎ) には当てない。値を変えない直し (名前だけ など) も通す
- 固定資産の `depreciationRate` を送ったら `400`。`openingBookValue` が取得日と期首に合わなければ `400` (上の「固定資産に足した値」)
- 固定資産を作るとき、または勘定科目を変えるときは、減価償却する科目 (建物・建物附属設備・構築物・機械装置・車両運搬具・工具器具備品・その他の有形固定資産・ソフトウエア・その他の無形固定資産) だけを受け付ける。ほかは `400` (`assertDepreciableFixedAssetAccount`)。保存済みの資産の読み込みには当てない。台帳の外の資産 (2007 年 3 月 31 日以前の取得、または減価償却しない科目。前の版から読んだ物) は、どの変更も `400` (`assertAssetInTheLedger`。理由ごとの文) で、削除だけは受け付ける
- 取得日が 2007 年 3 月 31 日以前の固定資産 (旧定額法) は、作るときも、取得日をそこへ変えるときも `400` (「2007 年 3 月 31 日以前に取得した資産 (旧定額法) は台帳に入れられません。償却費は仕訳で入れてください。」 `assertDepreciatedByTheLedger`)。保存済みのその資産 (前の版から読んだもの) の変更も、名前だけの直しを含めて `400`。消すことはできる。読み込み・取り込み (`importArchived`・帳簿の取り込み) は断らない。その資産と、減価償却しない科目 (土地など) の資産は台帳の計算の外に置く: 本締めで照合する自動仕訳 (`buildExpectedClosingEntries`) に、その資産の減価償却・売却・廃棄の仕訳を入れない。引き継ぎ (`carryFixedAssets: true`) でも次の期間へ入れない。台帳の物かどうかは取得日と科目の両方で決める (`isDepreciatedByTheLedger`)。本締め済みの期間に保存されている仕訳は書き換えない。サーバーも同じにすること。違うと、その資産のある期間の本締めが `409` になる

### 本締めで作る仕訳の番号

本締めで保存する仕訳の `localId` (`virtual:` で始まる) は、フロントエンド側が送った文字のまま保存し、そのまま返すこと。フロントエンド側は `virtual:business-rate-transfer` と完全に一致する仕訳を家事按分の振替と見て、月ごとの推移と分析から外す (各仕訳に按分を当てて数えるので、振替を足すと二重になる)。番号を付け替えたり書き換えたりするサーバーでは、本締めのあとの推移の数字がずれる。

### 契約テストで確かめていること

`BACKEND_CONTRACT_CASES` は `applyCarryover` の `reversalEntryIds` の `null` と `[]` の違い、月の途中から始まる期間の売却・廃棄・家事按分・期首の再振替を含む本締め、開いた期間への固定資産の引き継ぎ直しの断り、本締めで作った仕訳の再振替の断り、減価償却しない科目の固定資産の断り、引き継いだ固定資産の償却率と期首の未償却残高 (引き継ぎ元の期末の未償却残高)、期首より前に取得した資産の期首の未償却残高からの本締め、`applyCarryoverFromArchive` (別の帳簿の期間から引き継いだ期首が、同じ帳簿の `createNext` と同じになること) を試している。取り込み (`importArchived`) では、行の金額が全部 0 の期首の再振替と、本締めの前の期間の `virtual:` の仕訳を落とすこと、版 1 の入力済みで貸借の合わない期首を元入金でそろえること、`archived` をふつうの期間として受けること、知らない `masterSetId` を保ち空や前後の空白を `400` にすることを試す。ほかに、仮締め中の期間への仕訳の追加・変更・削除の断り、貸借の合わない期首を完了にする断り、期首より前の日付の仕訳の断り、行ごとに違う取引先を持つ仕訳への変更の断り、文字数を UTF-16 の単位で数えること、PATCH の知らないキーの断り、`createNext` が本締めと書類の受け取りの済んだ期間からだけ、翌日から始まる期間だけを作ること、引き継いだ残高で期首が完了すること、再振替の摘要を文字を割らずに上限で切ること、仕訳番号は 100 文字まで、開始前の期間の `applyChanges` は追加だけ、固定資産の `depreciationRate` はバックエンドが決めること、`openingBookValue` の決まり、開始前の期間の日付の変更で資産の取得日が期首の前後を入れ替わる断り、期首の残高か期首より前に取得した固定資産のある期間の開始日の断り (終了日は変えられること)、日付の変更でほかの期間と重なる・中の仕訳が期間の外に出るときの断りと、ほかの期間と重なる次の期間の断り、期首より前に取得した資産を期首より前の日付で売却・廃棄する断りを試す。`purged` の期間は backend ポートからは作れないので、`PURGED_PERIOD_CONTRACT_CASES` に分けた (中身の読み書きと変更が `409`、日付の重なりに数えない、引き継ぎ元にできない、削除はできる)。流すには、`purged` の期間を 1 つ置いた帳簿を開く `OpenBackendWithPurgedPeriod` を渡す (組み込みの backend は種のデータで置いている。サーバーなら DB に直接置く。26.3.1 でデータを消せたのは本締めと書類の受け取りを済ませた期間だけなので、そういう期間として置く)。

## Archived periods (legacy)

OpenKK no longer archives a period. A period is backed up as a `.openkk` book file instead, and a period stays readable after closing.
The contract has no archive or purge operation. Only the states that earlier versions wrote are still read.

- `archiveStatus` in a response is `active`, `archived`, or `purged`. `archivedAt` is `null` while `active`. Clients do not read `archivedAt`. They accept a period without it, and `resolveOpenkkHttpResponse` fills it with `null`.
- An `archived` period keeps its data. OpenKK reads it as an ordinary (`active`) period: the embedded backend never returns `archived`, and the driver reads `archived` from an HTTP backend as `active`. A backend that still stores `archived` should apply the same rules as for `active` (date overlap, patches, carryover source).
- A `purged` period has no entries, fixed assets or opening. The screens show a notice, and its data comes back only by importing the file that was saved before the purge (as a new period). Mutations and child-data reads must fail with `OpenkkApiErrorDto` and `statusCode: 409`, except `fiscalPeriods.remove`: a purged period can be removed in any phase (since the version after 26.3.1; 26.3.1 refused it). A purged period does not count for date overlap and cannot be a carryover source.

## Archive Zip Format

The `openkk.fiscal-period-archive` zip (`version: 2`, written by 26.3.1 and earlier) is a legacy format: OpenKK no longer writes it, but a zip that any backend exported then can still be imported.
A zip contains `manifest.json`, `fiscal-period.json`, `entries.json`, `fixed-assets.json`, `closings.json` (stored, UTF-8, CRC32-checked).
Read it via `readLegacyArchiveZip`.
Version 2 represents nullable fields as JSON `null`; imports also accept version 1.
`closings.json` lists the closing steps that `phase` has passed, each with the fiscal period end year.
Imports reject records that disagree with `phase`.
