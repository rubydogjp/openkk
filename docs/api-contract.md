# API 契約

## パッケージ

| 境界                              | パッケージ                      | 型                                                                                             |
| --------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| フロントエンド側の backend ポート | `@rubydogjp/openkk/driver`      | `OpenkkBackendPort`, `*Request`, `*Response`, `*ApiRecord`, `*Input`, `OpenkkApiErrorResponse` |
| バックエンド側の受付              | `@rubydogjp/openkk/backend-api` | `OpenkkBackendApi`, `*Request`, `*Response`, `*ApiRecord`, `*Input`, `OpenkkApiErrorResponse`  |
| バックエンド側の保存先            | `@rubydogjp/openkk/engine`      | `OpenkkDbPort`, `*DbRecord`, `*Db*Input`                                                       |
| エラー                            | `driver`・`engine` の domain    | `AppError`, `AppErrorLike`                                                                     |

フロントエンド側 (`driver`) とバックエンド側 (`backend-api`) は契約を別々に定義する。`test/package-structure.test.ts` は、両側にある同じ名前の型を構文木で比較し、境界の型 (名前が `Request`・`Response`・`ApiRecord`・`Input` で終わる interface) の名前とエンドポイントの食い違いも検出する。片側にしかない型は比較しないので、追加するときは両側を揃える。

動作の契約は `@rubydogjp/openkk/driver/backend-contract` (開発中は `@rubydogjp/openkk-driver/backend-contract`) の `BACKEND_CONTRACT_CASES` にある。backend ポート (`OpenkkBackendPort`) の実装はこれで検証する。

## 型の名前

| 名前                     | 意味                    |
| ------------------------ | ----------------------- |
| `*Request`               | REST のリクエスト       |
| `*Response`              | REST のレスポンスの本文 |
| `*ApiRecord`             | API が返すレコード      |
| `*Input`                 | 操作の入力              |
| `*DbRecord`              | 保存するレコード        |
| `*Db*Input`              | 保存の入力              |
| `OpenkkApiErrorResponse` | エラーの JSON           |

`*Request` と `*Response` は「HTTP の動詞 + 対象 (+ 操作)」で名付ける。対象は 1 件なら単数、複数なら複数にする (`GetEntriesRequest`・`PostEntryRequest`)。動詞だけで言えない操作は最後に付ける (`PostEntriesImportRequest`・`PostFiscalPeriodStartRequest`・`PostAuthSignOutRequest`)。`OPENKK_HTTP_ENDPOINTS` のキー (`entryCreate` など) は backend ポートの操作の名前で、この規則には従わない。

## 値

| 値                   | ルール                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------- |
| 日付                 | `YYYY-MM-DD`                                                                           |
| `businessRate`       | `0..1`                                                                                 |
| 金額                 | 0 以上の safe integer                                                                  |
| `usefulLife`         | 整数、`2..100` (作成時と耐用年数の変更時。保存済みの記録は `1..100`)                   |
| `depreciationRate`   | 読み取り専用、1,000 分の 1 の単位、`0.001..1`                                          |
| `openingBookValue`   | 期間内に取得した資産は `null`、それ以外は `1..取得価額` (無形固定資産は `0..取得価額`) |
| 固定資産の処分の項目 | 売却: 日付と代金、廃棄: 日付、それ以外: `null`                                         |

- **省略**: 内部データのプロパティは必須とし、値がなければ `null`、配列は空配列にする。PATCH の入力だけは「省略 = 変更しない」を表すために省略できる。PATCH に未知のキーがあれば、期間も固定資産も `400` で何も変更しない
- **テキストの上限**: 名称・摘要・取引先・独自の区分などの自由入力は 400 文字まで。長さは UTF-16 の単位 (JavaScript の `length`) で数える (絵文字などは 1 文字で 2)。ID・日付・認証の値は対象外。保存済みの文字列は、復元・本締め・翌期への引き継ぎ・変更しない項目の再保存では上限にかかわらず保持する
- **使えない文字**: `backend-api` の全ての呼び出し (`importArchived`・`applyCarryoverFromArchive` を含む) で、引数のどこか (キーも含む) に U+0000 があれば `400`「使えない文字が含まれています」。ブラウザの SQLite Wasm が U+0000 で文字列を切り詰めるため。組み込みの db ポートの実装 (`db-shared` で作るもの) も、受付を通らない書き込みに備えて同じルールで `400` にする。保存済みのデータの読み込みには適用しない
- **取引先と区分**: `entries.create`・`update`・`importMany` で、1 つの仕訳の行 (`lines[]`) の `partnerName`・`taxCategoryId`・`businessCategoryId` は全て同じ値にする。違えば `400`。保存済みの仕訳は、行ごとに値が違っても読み込み・本締め・引き継ぎ・復元で拒否しない
- **仕訳番号**: `localId` は期間内で一意 (`null` は除く) で、100 文字まで (変更しない番号は長くても受け付ける)。`entries.create`・`update` で使用中の番号は `409`。`entries.importMany` は、使用中の番号と、同じ入力の中で 2 回目以降の番号の仕訳をスキップし、追加した件数を `importedCount` で返す。`virtual:` で始まる番号は本締めだけが作り、利用者の仕訳には使えない (`400`)
- **期首の行**: `openingBalanceLines[]` は `id`・`accountId`・`amount` だけを保存し、レスポンスもその 3 つだけを返す

## HTTP

- フロントエンド側の実装は `remote-backend-adapter` (`createRemoteBackendAdapter`) にあり、この節のとおりにリクエストを組み立てて応答を検証する。製品は通信 (`RemoteBackendTransport`: 接続先・認証・`requiresSession` が真の呼び出しの `401` の扱い) だけを渡す
- メソッド・パス・成功時のステータスは `OPENKK_HTTP_ENDPOINTS` を使う。通信の詳細は外部接続が、検証と `OpenkkApiErrorResponse` はバックエンドが持つ
- レスポンスのステータスとエラーの本文は `resolveOpenkkHttpResponse` で検証する。レスポンスを受け取れなかったときは `openkkHttpTransportError` を使う。`204` は本文がないので `body: null` を渡す
- リクエストの本文: `path` にある値 (`{fiscalPeriodId}`・`{id}`) はパスだけに入れる。`*Request` のほかの値は JSON の本文に入れる。ほかの値が `input` か `changes` だけのときは、その値自体を本文にする (`PostEntryRequest` は `EntryUpsertInput`、`PostEntryChangesRequest` は `EntryChangesInput`、`PutClosingRequest` は `{ "entries": [...] }`)。`GET` と `DELETE` は本文なし。ほかの値がないリクエスト (`PutPreClosingRequest`・`PostFiscalPeriodStartRequest`・`PostAuthSignOutRequest`) は本文なしか `{}` で、バックエンドはどちらも同じに扱う
- 日時 (`createdAt`・`updatedAt`・`archivedAt`・メンテナンスの `updatedAt`) は、`Date.prototype.toISOString()` と同じミリ秒付きの UTC ISO 8601 (`2026-01-01T00:00:00.000Z`)。それ以外の形式は不正なレスポンスとして扱う

## エラーの JSON

```ts
type OpenkkApiErrorResponse = {
  messageForDeveloper: string;
  messageForUser: string;
  originalMessage: string | null;
  statusCode: number | null;
  code: string | null;
};
```

- 主なステータスは `400`・`401`・`404`・`409`・`null`
- `401` はサインインの期限切れだけに使う。`auth` 以外の呼び出しが `401` で失敗すると、クライアントはセッションを終えてサインイン画面を表示する (`wrapWithSessionExpiry`)。「許可されていない」には `404` か `409` を使う
- メンテナンス中は `code: MAINTENANCE_MODE_ERROR_CODE` (`isMaintenanceModeError` が判定する)
- 利用者向けのメッセージを持たない `400` は、`code: INVALID_REQUEST_ERROR_CODE` (`"invalid_request"`) と一般的な `messageForUser`「入力内容を確認してください」にする。クライアントは状況に合わせた独自のメッセージを表示してよい (帳簿ファイルの取り込みは「帳簿のファイルを取り込めませんでした」)。利用者向けのメッセージを持つ拒否は `code: null`
- HTTP のエラーでは、HTTP のステータスが `OpenkkApiErrorResponse.statusCode` より優先される。本文がないか不正なときは、クライアント側で安全な `OpenkkApiErrorResponse` を作る
- 本締めの照合が合わないときの `409` は、`messageForDeveloper` に送られた件数と期待した件数、片方にしかない仕訳の `localId` (10 件まで) を入れる (`assertClosingEntriesMatch`)

## backend ポート

バックエンドを差し替えるときは `OpenkkBackendPort` を実装する。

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

`OpenkkBackendApi` は `maintenance` を除いた同じ形。

- `fiscalPeriods.start` は `pre_opening` の期間を `journalizing` にする
- `importArchived` (`FiscalPeriodArchiveImportInput`) は、新しい ID で新しい `active` の期間を、記録された `phase` (たとえば `post_closing`) のまま作る。前の版の zip と、帳簿ファイルを持たないバックエンド (Sim版・デモ版・クラウド版) への `.openkk` の取り込みに使う
- `fiscalPeriods.createNext` は、本締めと書類の受け取りが済んだ期間から、翌期を 1 つのトランザクションで作る。保存済みのデータから、残高・選んだ再振替・保有中の固定資産 (`active` と、備忘価額の `retired`) を引き継ぐ。翌期は引き継ぎ元の終了日の翌日に始まる
- `fiscalPeriods.applyCarryover`・`applyCarryoverFromArchive` は、既存の期間の選んだ項目を上書きする (下の「引き継ぎ」)
- `fiscalPeriods.remove` (`DELETE /fiscal-periods/{id}`) は、どの `phase` の期間も削除でき、仕訳・固定資産・期首も一緒に削除する (26.3.1 は `pre_opening` 以外を `409` にしていた)

### 期間の設定

`OpenkkConfig.fiscalPeriodPolicy` は 2 つの設定を持つ。

| 項目                            | 既定値  | 意味                                                                                                                                  |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `allowLegacyArchiveImport`      | `true`  | 前の版の圧縮済みファイル (zip) の取り込みを許可する                                                                                   |
| `nextFiscalPeriodRemovesSource` | `false` | `createNext` で翌期を作るとき、バックエンドが引き継ぎ元の期間を記録ごと削除する。手順 6 は作成前に確認を表示し、driver は一覧から除く |

### 期首

`opening` は常にある (期首残高のない期間は空)。前の期間から受け取ったもので、`balanceLines` (期末の貸借対照表の行と金額) と `journals` (期首の再振替) を持つ。

- `PATCH /fiscal-periods/{id}` は `openingBalanceLines` で期首残高だけを書き、今の再振替は残す。`opening` を送る PATCH は `400` で何も変更しない
- 再振替は、引き継ぎ (`createNext`・`applyCarryover`・`applyCarryoverFromArchive`) がそのとき選んだ仕訳から全体を作り直して書く。ほかには圧縮済みファイルと帳簿ファイルの取り込みだけが書く
- `accountId` は `a:<名前>` / `l:<名前>` で、バックエンドは名前を検証しない。名前は貸借対照表の行の名前 (`a:その他の預金`・`a:棚卸資産` など。どの行にも入らない科目は科目名)
- マイナスの元入金は `accountId: "a:元入金"` とその絶対値で表す (金額は 0 以上のまま)。貸借の一致は `a:` と `l:` の合計で検証できる。フロントエンド側は貸借対照表の元入金に「△」で表示し、総勘定元帳では元入金の期首を借方に置く

## 26.3.1 からの変更

26.3.1 の契約で動作するバックエンド (クラウド版のサーバーなど) が、この版のフロントエンド側と接続するために対応すること。

### 追加したエンドポイント

| backend ポートのメソッド                  | HTTP                                                     | 入力                                         |
| ----------------------------------------- | -------------------------------------------------------- | -------------------------------------------- |
| `fiscalPeriods.applyCarryover`            | `POST /fiscal-periods/{id}/apply-carryover`              | `FiscalPeriodCarryoverApplyInput`            |
| `fiscalPeriods.applyCarryoverFromArchive` | `POST /fiscal-periods/{id}/apply-carryover-from-archive` | `FiscalPeriodCarryoverFromArchiveApplyInput` |
| `entries.applyChanges`                    | `POST /fiscal-periods/{fiscalPeriodId}/entries/changes`  | `EntryChangesInput`                          |
| `masterData.getMasterSets`                | `GET /master/sets`                                       | なし                                         |

### 引き継ぎ (`applyCarryover`・`applyCarryoverFromArchive`)

成功すると `200` で `{ fiscalPeriod }` を返す。1 つのトランザクションで行い、途中で失敗したら何も変更しない。

- 引き継ぎ先 (`{id}`) は `active` で `pre_opening` か `journalizing` の期間だけ。それ以外は `409`
- 引き継ぎ元は、本締め (`post_closing`) と書類の受け取り (`documentsReceivedCompleted`) が済んでいて `purged` でなく、引き継ぎ先がその終了日の翌日に始まること。違えば `409` (日付は `400`)。`createNext` も同じ (26.3.1 は「終了日より後」なら間が空いていても受け付けていた)
- `applyCarryover` の引き継ぎ元は同じ利用者の別の期間 (`sourceFiscalPeriodId`。引き継ぎ先と同じなら `400`)。`applyCarryoverFromArchive` の引き継ぎ元は入力の `archive` (別の帳簿から読んだ期間) で、`importArchived` と同じルールで検証する
- `carryBalances: true` なら期首残高を引き継ぎ元の期末の残高で置き換え、`openingBalancesCompleted` を `true` にする。`false` なら今の期首残高を残す
- `carryFixedAssets: true` なら、取得日が引き継ぎ先の開始日より前の固定資産を削除してから、引き継ぎ元の引き継げる資産 (`active` と、備忘価額の `retired`。`CARRIED_FIXED_ASSET_STATUSES`) を入れる。自動で計算しない資産 (2007 年 3 月 31 日以前の取得と、減価償却しない科目) は引き継ぎ元から入れず、引き継ぎ先にあるものは残す。取得日が引き継ぎ先の期間内の資産も残す (`keepsFixedAssetOnCarryover`)。削除する資産に売却・廃棄の記録 (`sold`・`disposed`) があれば `409` で何も変更しない (`assertFixedAssetsReplaceableByCarryover`)
- `reversalEntryIds` は `null` と `[]` で意味が違う。`null` は今の再振替を残す、`[]` は再振替を削除する、要素があればその仕訳から作り直す。`applyCarryoverFromArchive` では省略できず、ID は `archive.entries` の `id` で、ない ID は `404`、重複と配列でない値は `400`。`createNext` の `reversalEntryIds` は配列だけ
- `carryBalances`・`carryFixedAssets` がどちらも `false` で `reversalEntryIds` も `null` なら `400` (引き継ぐものがない)
- 再振替に使える科目は、未収入金・未収収益・前払金・前払費用・貯蔵品・未払金・未払費用・前受金・前受収益だけ。26.3.1 にあった在庫の科目 (棚卸資産・商品・製品・原材料・仕掛品) は外した。本締めで作った仕訳 (`virtual:`) を選ぶと `400` (`buildCarryoverOpeningJournals`)
- 再振替の摘要は「再振替: 元の摘要」で、400 文字 (UTF-16 の単位) を超える分を切る。サロゲートペアが割れるときはその前で切る (`reversalDescription`)
- 期首残高は、引き継ぎ元の期末の貸借対照表の行と金額をそのまま置く (`buildCarryoverOpeningBalances`)。引き継ぎ元の版 (`masterSetId`) の `balanceSheetRows` で科目を行に集め、借方なら `a:<行の名前>`、貸方なら `l:<行の名前>` にする ([`features.md`](./features.md) の「貸借対照表の行」)。再振替できる科目 (版のデータの `accountsReversedAtOpening`) は科目名のまま置く (`isCarriedUnderItsOwnName`)。元入金にまとめる科目も版のデータに持つ (`accountsCarriedIntoCapital`。2026年版は事業主貸・事業主借・元入金)。元入金がマイナスなら `a:元入金` にする (26.3.1 は `a:事業主貸`)。26.3.1 は科目名ごとに置いていた。保存済みの期首は書き換えない
- 固定資産は、引き継ぎ元の期末の未償却残高を `openingBookValue` に書き、`depreciationRate` はそのまま写す。`acquisitionPaidFrom` は `null` にする

### 仕訳の一括変更 (`entries.applyChanges`)

- 入力は `EntryChangesInput` = `{ updates: { id, input }[], creates: EntryUpsertInput[], removeIds: string[] }`。成功すると `204`
- 削除・変更・追加を 1 つのトランザクションで、削除 → 変更 → 追加の順に適用し、1 件でも拒否されたら何も変更しない
- 期間は `journalizing`。追加だけ (`updates` と `removeIds` が空) なら `pre_opening` でもよい。それ以外は `409`
- 形式 (違えば `400`): 3 つとも配列。`updates` の要素は `id` (空でない文字列) と `input` (オブジェクト) を持つ。`updates` の `id` と `removeIds` を合わせて、同じ ID は 1 回だけ
- `updates` と `removeIds` の ID は、その期間の仕訳であること (違えば `404`)。`updates` と `creates` は `entries.create`・`update` と同じルールで検証する (`400`)。`creates` の `localId` は、削除後の既存の仕訳とも `creates` どうしとも重複しないこと (`409`)。`updates` で 2 件の `localId` を入れ替えることはできない (`409`)
- 件数の上限は `creates` だけに、`entries.importMany` と同じ件数と行数でかける
- サーバーにこのエンドポイントがない間は、HTTP の backend ポートの実装で 1 件ずつ送ってよい。順序は変更 (`entries.update`) → 追加 (`entries.importMany`。`importedCount` が合わなければ削除せずに止める) → 削除 (`entries.remove`)。エンドポイントの有無は `404` ではなくサーバーのバージョンなどで判定する (`404` は「その期間の仕訳でない」にも使う)

### 科目と区分の版 (`masterSetId`)

- `GET /master/sets` は `200` で `{ masterSets: MasterSetApiRecord[] }` を返す。`MasterSetApiRecord` は `{ id, name, effectiveFrom, bookAccounts, taxCategories, businessCategories }` で、内容の形式は既存の 3 つのエンドポイント (`/master/book-accounts` など) と同じ。古い順に並べ、`effectiveFrom` (`YYYY-MM-DD`) は後の版ほど大きい。最初の版は `jp-2026` で、必ず返す (版を持たない期間をこの版として読むため)
- 既存の 3 つのエンドポイントは最新の版の内容を返すまま残す。フロントエンド側は `/master/sets` が `404` のときだけ、3 つのエンドポイントから `jp-2026` の 1 版を作る
- 科目の `kana` は 5 文字程度の半角カナの検索キーで、フロントエンド側は読みの先頭での検索に使う。`description`・`sortOrder` はフロントエンド側では読まず、返された順序をそのまま使う
- `FiscalPeriodApiRecord` に `masterSetId: string` を追加した。フロントエンド側は `resolveOpenkkHttpResponse` で、欠けた・`null`・空の値を `jp-2026` で補う
- `create`・`createNext` で作る期間の `masterSetId` は、サーバーが開始日で決める (`effectiveFrom` が開始日以前の版のうち最新。`masterSetForStartDate`)。入力には含まれない。開始日を変えても版は変えない
- `importArchived`・`applyCarryoverFromArchive` の `archive.fiscalPeriod.masterSetId` は、あればそのまま保持し (サーバーの知らない版でも)、なければ `jp-2026` にする。空や前後に空白のある文字列は `400`
- `PATCH /fiscal-periods/{id}` の入力に `masterSetId` を追加した。`pre_opening` と `journalizing` の期間だけ変更でき、それ以外は `409`。サーバーの知らない版は `400`。切り替えても仕訳・固定資産・期首は書き換えない
- 仕訳・固定資産の `bookAccountId` は、サーバーの知っているどれかの版にある ID なら受け付ける
- 科目・区分の ID は不透明な文字列で、正規化 (Unicode の NFC など) をせずにそのまま比較する

### 固定資産

- `FixedAssetApiRecord` に `depreciationRate` と `openingBookValue` を追加した (上の「値」)
  - `depreciationRate` はバックエンドが決める。資産の作成時と耐用年数の変更時に、期間の版の `straightLineDepreciationRates` (`ratePerMille` は 1,000 分の 1 の単位の整数) から引いて保持する (`straightLineDepreciationRateOfMasterSet`)。あとで表が変わっても保持した率は変えない。フロントエンド側が送ったら `400`
  - `openingBookValue` は `FixedAssetCreateInput` で必須 (期間内に取得した資産は `null`)。`FixedAssetPatchInput` でも変更できる。取得日と期首に合わない値は `400`
  - 期間の開始日の変更で、ある資産の取得日が期首の前後で入れ替わるなら `400`
- `disposalProceedsTo: "bank" | "cash" | "owner" | "receivable" | null` (売却の代金の入金先) を追加した。売却 (`status: "sold"`) のときだけ値を持てる。売却以外で `null` でない値と未知の値は `400`。売却で `null` は普通預金として扱う (26.3.1 までに保存した売却と同じ)。`receivable` は後から追加した値なので、サーバーも受け付けて照合に含めること
- `acquisitionPaidFrom: "bank" | "cash" | "payable" | "owner" | null` (購入の支払元) を追加した。`FixedAssetCreateInput` では省略できない (`null` は購入の仕訳を作らない)。未知の値は `400`。取得日が期首より前の資産で `null` でない値は `400`。この項目を知らないサーバーは PATCH を未知のキーとして `400` にするので、サーバーを先に更新する
- `importArchived`・`applyCarryoverFromArchive` の `archive.fixedAssets[]` の `disposalProceedsTo`・`acquisitionPaidFrom` は、あれば保持し、なければ `null` にする。フロントエンド側も、欠けていれば `null` として読む
- `status: "retired"` にできるのは、期末の帳簿価額が備忘価額 (有形は 1 円、無形は 0 円) まで下がる資産だけ。それ以外は作成・変更・`importArchived` で `400` (`assertFixedAssetMatchesRules`)
- 作成時と耐用年数の変更時は、耐用年数を 2 年以上にする (`400`「耐用年数は 2 年以上にしてください」)
- 作成時と科目の変更時は、減価償却する科目 (建物・建物附属設備・構築物・機械装置・車両運搬具・工具器具備品・その他の有形固定資産・ソフトウエア・その他の無形固定資産) だけを受け付ける (`assertDepreciableFixedAssetAccount`)
- 取得日が 2007 年 3 月 31 日以前の資産 (旧定額法) は、作成時も取得日の変更時も `400` (`assertDepreciatedByTheLedger`)
- 自動で計算しない資産 (2007 年 3 月 31 日以前の取得か、減価償却しない科目。前の版から読んだもの) は、どの変更も `400` で、削除だけ受け付ける (`assertAssetInTheLedger`)。本締めで照合する自動の仕訳に、その資産の減価償却・売却・廃棄の仕訳を入れず、引き継ぎでも翌期に入れない。自動で計算するかどうかは取得日と科目の両方で決める (`isDepreciatedByTheLedger`)
- 上のルールは、保存済みの記録の読み込みと取り込み (`importArchived`・帳簿の取り込み・引き継ぎ) には適用しない。値を変えない変更 (名前だけなど) も受け付ける
- 2 つの値 (`depreciationRate`・`openingBookValue`) を持たない記録 (26.3.1 の DB の行・前の版の zip) は、読むときに耐用年数から率を引き、取得日から毎年法定の計算で償却してきたものとして期首の未償却残高を求める (`legacyFixedAssetTerms`)。26.3.1 で `retired` にした資産のうち、処分日がなく、この計算で期末に備忘価額より多く残るものは `active` として読む

### 本締めで照合する自動の仕訳

本締めでは、サーバーも同じ計算で自動の仕訳を作って照合すること (`buildExpectedClosingEntries`)。違うと、その期間の本締めが `409` になる。照合は `localId`・日付・`businessRate`・税区分も比較する。本締め済みの期間に保存されている仕訳は書き換えない。

- **減価償却** (`computeFixedAssetPeriodDepreciation`): 法定の定額法。取得価額 × 償却率 × その期間に使った月数 ÷ 12 を、式全体を計算してから 1 回だけ 1 円未満で切り上げる (国税庁の確定申告書等作成コーナーと同じ)。期首の未償却残高 (期間内に取得した資産は取得価額) から備忘価額 (有形は 1 円、無形は 0 円。`memorandumBookValueOf`) を残す額までにする。使った月数は、取得日と期首の遅い方から期末 (売却・廃棄は処分日) までを暦に従って数え、1 か月未満の端数は 1 か月にする (`monthsUsedInPeriod`)。26.3.1 は「(取得価額 − 1) × 取得からの月数 ÷ 耐用年数の月数」で、法定の率と額が違っていた
- **購入**: `acquisitionPaidFrom` があれば、取得日に「資産の科目 / 支払元」を取得価額で (`tax_10`)。支払元は `bank` → 普通預金 `acct_bank`、`cash` → 現金 `acct_cash`、`payable` → 未払金 `acct_accrued_expense`、`owner` → 事業主借 `acct_proprietor_loan`。摘要は「<名称>の購入」、`localId` は `virtual:virtual-fixed-asset-purchase-<資産の id>`、事業割合は資産の値。売却・廃棄しても残る
- **売却** (`localId` は `virtual:virtual-fixed-asset-sale-<資産の id>`): 借方に代金 (`bank` と `null` → `acct_bank`、`cash` → `acct_cash`、`owner` → 事業主貸 `acct_proprietor_withdrawal`、`receivable` → 未収入金 `acct_accrued_revenue`)、貸方に処分日の帳簿価額 (資産の科目)。差額は益なら貸方 事業主借、損なら借方 事業主貸 (固定資産売却益・売却損は使わない。個人の事業用資産の売却は譲渡所得のため)。代金があれば `tax_10`。損が出るときは「代金 / 資産 (代金と同じ額)」と、差額の別の仕訳 (`virtual:virtual-fixed-asset-sale-difference-<資産の id>`、摘要「<名前>の売却 (帳簿価額との差)」、「事業主貸 / 資産」、`tax_out_of_scope`) に分ける。代金 0 円の売却は 1 本の「事業主貸 / 資産」(`tax_out_of_scope`。帳簿価額も 0 円なら作らない)
- **廃棄**: 固定資産除却損 (`tax_out_of_scope`)
- **家事按分** (`buildBusinessRateTransfer`): 事業の分は「金額 × 事業割合」を 1 円未満で四捨五入した額 (`businessShareOfAmount`)。事業割合を 100 万分の 1 の単位の整数 (`Math.round(事業割合 × 1,000,000)`) に直してから整数で計算する。26.3.1 は浮動小数で計算していて、1 円ずれることがあった (1,450 円・29% は、今は事業の分 421 円、26.3.1 は 420 円)。振替の科目の種類は、その期間の版 (`masterSetId`) の科目から引き、版にない科目はその科目を持つ版から引く (`bookAccountsOfMasterSet`)
- 本締めで保存する仕訳の `localId` は、フロントエンド側が送った文字列のまま保存して返すこと。フロントエンド側は `virtual:business-rate-transfer` を家事按分の振替として、月ごとの推移と分析から除く

事業割合の単位は 100 万分の 1 (`BUSINESS_RATE_UNITS_PER_ONE`。engine と driver に 1 つずつ置き、`test/shared-limits.test.ts` で一致を検証する)。仕訳・固定資産の作成と変更・取り込みは、受け取った割合をこの単位に四捨五入してから保存する (`businessRateOnTheUnit`)。

### 期間の日付

- `pre_opening` の期間の `startDate`・`endDate` を変えると、期首の再振替のうち新しい日付の外になるものを削除する (`openingJournalsWithinDates`)。26.3.1 は `400` にしていた
- 期首残高に 0 でない行があるか、`openingBookValue` を持つ固定資産がある期間は、`startDate` を変えると `409` (`assertFiscalPeriodStartKeepsItsOpening`)。`endDate` は変更できる。フロントエンド側は手順 1 で開始日を読み取り専用にする (`holdsTheOpeningOfItsStart`)
- 会計期間の作成時 (`create`・`createNext`) と日付の変更時は、期間を 1 年以内にする (`400`「期間は 1 年以内にしてください」)

### 読み方を変えたもの

- `archiveStatus: "archived"` の期間は通常の (`active`) 期間として扱う (下の「前の版の期間の状態」)
- `importArchived` は、前の版の zip だけでなく、`.openkk` の帳簿ファイルの取り込みにも使う (Sim版・デモ版・クラウド版)。`archive.fiscalPeriod.archiveStatus` は、帳簿ファイルと openkk-cli の引き継ぎでは `"active"`、前の版の zip では `"archived"`。どちらでも作る期間は `active` にする
- 期首の再振替 (`opening.journals`) のうち、全ての行の金額が 0 のもの (行のないものも) は削除する。組み込みの保存先はスキーマのバージョン 6 へのマイグレーションで、取り込みでは `withoutLegacyDraftOpeningJournals` で除く。サーバーも、レスポンス・期首の完了の検証・本締めの照合から除く
- 入力済み (`openingBalancesCompleted: true`) の期首残高で貸借が合わないものは、元入金を「ほかの行の資産 − 負債」に揃える (マイナスなら `a:元入金`)。26.1 の「次期を作成」が元入金を正しく書かなかったため。バックエンドも同じにすること
- `importArchived`・`applyCarryoverFromArchive` で、本締め前の期間 (`phase` が `post_closing` でない) の `virtual:` の仕訳は取り込まずに除く (`withoutClosingGeneratedEntriesBeforeClosing`)
- 利用者向けのメッセージを持たない `400` に `code: "invalid_request"` を付けた (26.3.1 は付けていなかった。上の「エラーの JSON」)

### 削除したエンドポイントと設定

- `POST /fiscal-periods/{id}/archive` と `POST /fiscal-periods/{id}/purge-archived-data` は呼ばない。サーバーに残してもよい
- `OpenkkConfig.fiscalPeriodPolicy` の `maxActivePeriods`・`archiveRetention`・`ephemeralArchiveWarning` を削除した。期間の数の上限に頼っていたバックエンドは上限を外すこと (外さないと翌期に進めない)

### 契約テストで検証していること

`BACKEND_CONTRACT_CASES` は、上の変更点の多く (引き継ぎの `reversalEntryIds` の `null` と `[]`、固定資産の引き継ぎと償却率・期首の未償却残高、月の途中から始まる期間の本締め、`applyCarryoverFromArchive` が `createNext` と同じ期首を作ること、取り込みで除くもの、PATCH の未知のキー、文字数、期間と日付のルールなど) を検証する。`purged` の期間は backend ポートからは作れないので `PURGED_PERIOD_CONTRACT_CASES` に分けてあり、`purged` の期間を 1 つ置いた帳簿を開く `OpenBackendWithPurgedPeriod` を渡して実行する (サーバーなら DB に直接置く。26.3.1 でデータを削除できたのは本締めと書類の受け取りが済んだ期間だけなので、そういう期間として置く)。

## 前の版の期間の状態

OpenKK は期間を圧縮保存しなくなった。期間は `.openkk` の帳簿ファイルとしてバックアップし、本締めのあとも読める。契約に圧縮保存と削除の操作はなく、前の版が書いた状態だけを読む。

- レスポンスの `archiveStatus` は `active`・`archived`・`purged` のどれか。`archivedAt` は `active` の間は `null`。クライアントは `archivedAt` を読まず、欠けていれば `resolveOpenkkHttpResponse` が `null` で補う
- `archived` の期間はデータを保持していて、通常の (`active`) 期間として読む。組み込みのバックエンドは `archived` を返さず、driver は HTTP のバックエンドの `archived` を `active` として読む。`archived` を保存しているバックエンドは、日付の重複・変更・引き継ぎ元で `active` と同じルールを適用すること
- `purged` の期間には仕訳・固定資産・期首がない。画面は通知を表示し、データは削除前に保存したファイルを取り込んだときだけ (新しい期間として) 戻る。変更と子データの読み込みは `statusCode: 409` の `OpenkkApiErrorResponse` で失敗すること。`fiscalPeriods.remove` だけはどの段階でも受け付ける。日付の重複に数えず、引き継ぎ元にできない

## 圧縮済みファイル (zip) の形式

`openkk.fiscal-period-archive` の zip (`version: 2`、26.3.1 以前が書いたもの) はレガシーな形式で、OpenKK はもう書かないが、取り込みはできる。

- zip は `manifest.json`・`fiscal-period.json`・`entries.json`・`fixed-assets.json`・`closings.json` を含む (無圧縮、UTF-8、CRC32 を検証)
- `readLegacyArchiveZip` で読む
- バージョン 2 は null を許す項目を JSON の `null` で表す。取り込みはバージョン 1 も受け付ける
- `closings.json` は、`phase` が通過した締めの段階を、会計期間の終了年とともに並べる。`phase` と合わない記録は拒否する
