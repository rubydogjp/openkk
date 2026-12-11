# レガシー

前の版のデータやファイルを読むためだけに残しているコードの一覧。新しい機能では使わない。

レガシーなコードは、名前と置き場所で区別する (コードにコメントは書かない)。

- モジュール全体がレガシーなら、モジュール名を `legacy-` で始める。
- モジュールの中にあるなら、`legacy/` フォルダに置き、ファイル名を `legacy-` で始める。
- 関数・型・設定の名前に `Legacy` を含める。

構造のテスト (`test/package-structure.test.ts`) は、次のときに失敗する。

- `legacy-` で始まるファイルが、`legacy/` フォルダか `legacy-*` モジュールの外にある
- 名前に legacy (大文字・小文字を問わない) を含む関数・クラス・定数を、`legacy/` フォルダか `legacy-*` モジュールの外から export している (`export { … }`・`export * as`・`export default`、legacy を含まない別名での export も含む)

例外は、型、モジュールのエントリポイントが自分の `legacy/` から同じ名前で re-export するもの、`bookFiles.saveTracking` (`OpenkkBookSaveTracking`) のレガシーなメンバーを画面に渡す `frontend-ui/src/bindings` のフック (`use…`)。

## 一覧

各項目の「削除できる時期」は、その条件を満たしたらコードを消してよいという目安。

### 26.3 までの無印版の DB を読む

- 場所: `browser-adapter/src/books/legacy/legacy-db.ts`・`legacy-db.worker.ts` とテスト (`exportLegacyDbBytes`。書き出すだけで DB はマイグレーションしない。`readLegacyDbFileAsStored` は SQLite を読み込めないとき、保存領域のファイルをそのまま読む)、保存領域の場所と読み方の `browser-adapter/src/books/legacy/legacy-database-storage.ts` (`hasLegacyDatabaseStorage`・`exportLegacyDatabase`・`readLegacyDatabaseToSave`)。このためだけの直接依存 `@sqlite.org/sqlite-wasm` (`browser-adapter/package.json`。`db-shared` も同じパッケージに依存するので、パッケージ自体は残る) と、`THIRD_PARTY_NOTICES.md` の「無印版が前の版のデータを読むブラウザ用の外部接続」
- 理由: 26.3 までの無印版は全期間を OPFS の 1 つの DB に保存していた。新しい版の起動時に読み出す
- 削除できる時期: 26.3 以前から更新していない利用者のサポートを打ち切ると決めたとき

### 前の版の帳簿を期間ごとの帳簿へ移す

- 場所: `bundle-original/app/legacy/legacy-book.ts`、前の版の保存領域に置く移行済みの印 (`openkk-legacy-book-moved`) の `browser-adapter/src/books/legacy/legacy-database-storage.ts` (`legacyBookMovedMarker`)、`db-shared/src/memory/legacy/legacy-book-split.ts` (`splitLegacyBookFilePeriods`)
  - `splitLegacyBookFilePeriods` は読める期間だけを 1 期間の帳簿に切り出し、読めない期間は名前を付けて返す
  - `splitLegacyDatabaseFilePeriods` は、「開く」で選んだファイルが前の版の DB のときだけ同じ切り出しをし、`bundle-original/app/legacy/legacy-book.ts` の `splitLegacyDatabaseFile` と driver の `planLegacyDatabaseFileImport` (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`) が取り込む
  - 前の版の DB かどうかは `legacy-period-rows.ts` の `inspectLegacyDatabaseFile` がスキーマのバージョンで判定する。26.1.0〜26.1.5 の利用者 ID の期間は、所有者を今の利用者に書き換える
  - `readStoredBookNamesForLegacyMove` は、途中で止まった移行が書いた帳簿を見つける
- 理由: 上の DB を、期間ごとの帳簿 (`.openkk`) に分けてブラウザ内に置き直す
- 削除できる時期: 上と同じ

### 前の版の期間で、今のルールに合わない仕訳・固定資産を除いて移し、除いた仕訳を CSV で渡す

- 場所: `db-shared/src/memory/legacy/legacy-set-aside.ts` (`readLegacyPeriodSettingAside`。`legacy-book-split.ts` が本締め前の期間を読めないときに使う)、`bundle-original/app/legacy/legacy-book.ts` (`createLegacySetAsideFiscalPeriodsRecord`)、`OpenkkBookSaveTracking.getLegacySetAsideFiscalPeriods`・`forgetLegacySetAsideFiscalPeriod`・`closeLegacySetAsideNotice` (通知を閉じた印 `noticeClosed` を記録に付ける。除いた仕訳は残す) とその実装 (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`)、`driver/src/usecases/book-files/legacy/legacy-set-aside-journal.ts` (`legacySetAsideJournal`)、`frontend-ui/src/legacy/legacy-set-aside-entries.tsx` (通知と、期間の行のメニューの「外した仕訳の CSV を保存」)
- 理由: 前の版は、会計期間外の日付・空の摘要・合計 0 円・1 円未満の金額・取得価額 0 (26.1 は固定資産の取得日・処分日と期間の照合・耐用年数の範囲・期首の再振替の日付も) を検証せずに保存できた。1 件でもあると期間ごと移せず、ほかの正しい仕訳まで開けなくなる
- 削除できる時期: 上と同じ

### 移行のあとで前の版が変更した期間を移し直す

- 場所: `bundle-original/app/legacy/legacy-book.ts` (`detectChanges`・`createLegacyBookWatchRecordStore`)、`bundle-original/app/legacy/legacy-fingerprint.ts`、`db-shared/src/memory/legacy/legacy-period-rows.ts` (`readLegacyPeriodRows`。前の版が最後に書いたスキーマ 5 までマイグレーションして、期間ごとの行を読む)、`OpenkkBookSaveTracking.getLegacyBookChanges`・`legacyChangesOverwritingApp`・`moveLegacyBookChanges` とその実装 (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`)、`frontend-ui/src/legacy/legacy-book-changes.tsx`
- 理由: 配信の直後に古い版のページが残っていたり、26.3.1 に戻したりすると、前の版の DB に入力した仕訳が新しい版に出てこない。起動のたびに前の版の DB を読み直し、変更された期間を確認してから移し直す

### 前の版から移せなかった期間を記録して表示する

- 場所: `bundle-original/app/legacy/legacy-book.ts` (`createLegacyUnmovedFiscalPeriodsRecord`)、`OpenkkBookSaveTracking.getLegacyUnmovedFiscalPeriods`・`forgetLegacyUnmovedFiscalPeriod` とその実装 (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`)、`frontend-ui/src/legacy/legacy-unmoved-fiscal-periods.tsx`、閉じるまで表示する通知の `frontend-ui/src/legacy/legacy-notice-until-seen.tsx` (まとめた期間の通知も使う)
- 理由: 前の版の DB に読めない期間があっても、ほかの期間を移して起動する。スキップした期間を黙って捨てず、期間選択の行と通知で分かるようにする
- 削除できる時期: 上と同じ

### 前の版から移した期間のバックアップの催促を、移行日から数える

- 場所: `driver/src/usecases/book-files/legacy/legacy-moved-records.ts` (`createLegacyBookMovedRecords`・`recordWhenLegacyPeriodsWereMoved`。移行日を localStorage の `openkk.book-moved-at:<期間の ID>` に保存する)
- 理由: 移した期間は前の版での作成日が古いので、作成日から数えると移行の直後に催促が出る
- 削除できる時期: 上と同じ

### 前の版の DB をそのまま 1 つのファイルに保存する

- 場所: `bundle-original/app/legacy/legacy-database-file.ts` (ファイル名 `前の版のデータ.openkk` と保存。読むのは `browser-adapter/books` の `readLegacyDatabaseToSave` で、DB として書き出せないときは保存領域のファイルをそのまま読む)、`OpenkkBookSaveTracking.legacyDatabaseSave` とその実装 (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`)、行のメニューの項目と待機中の通知の `frontend-ui/src/legacy/legacy-database-save.tsx`、起動に失敗した画面の項目 (`bundle-original/app/providers.tsx` の `findBootRescues`。表示するかは `legacy-book.ts` の `mayHoldDataNotMoved`)
- 理由: 移せなかった期間や、まだ移していない前の版のデータを、利用者が端末の外に残せるようにする (起動に失敗したときも)
- 削除できる時期: 上と同じ

### 前の版で同じ期間が 2 つあれば 1 つにまとめる

- 場所: `bundle-original/app/legacy/legacy-duplicate-periods.ts` (`mergeLegacyDuplicatePeriods`・`isSameLegacyPeriodContent`)、`bundle-original/app/legacy/legacy-book.ts` (`createLegacyMergedFiscalPeriodsRecord`)、`OpenkkBookSaveTracking.getLegacyMergedFiscalPeriods` とその実装 (`driver/src/usecases/book-files/legacy/legacy-book-tracking.ts`)、通知の `frontend-ui/src/legacy/legacy-merged-fiscal-periods.tsx`
- 理由: 26.3 までは、圧縮保存した期間の zip を取り込み直すと、同じ日付で内容も同じ期間が 2 つできた。移行時に圧縮保存した元の期間 (両方通常なら古い方) だけを残し、まとめた期間を記録しておく。ID・作成日時と更新日時・圧縮保存の印以外が違えば両方移す。前の DB には両方残る
- 削除できる時期: 上と同じ

### 圧縮済みファイル (zip) を読む

- 場所: `driver/src/domain/legacy/legacy-archive-zip.ts` (`readLegacyArchiveZip`・`looksLikeLegacyArchiveZip`)、`frontend-ui/src/legacy/legacy-archive-import.ts`、`frontend-cli/src/legacy/legacy-archive.ts`
- 理由: 以前の「圧縮保存」で利用者が手元に持っている zip を、新しい期間として取り込めるようにする
- 削除できる時期: 利用者の手元の zip を取り込めなくしてよいと決めたとき

### 圧縮済みファイルを取り込むかどうかの設定

- 場所: `OpenkkConfig.fiscalPeriodPolicy.allowLegacyArchiveImport`
- 理由: zip の取り込みを出さない製品のため
- 削除できる時期: zip の読み込みをなくすとき

### 以前の版の仕訳ファイル (CSV・JSON) で負債と書かれた事業主借を純資産の科目として読む

- 場所: `driver/src/domain/legacy/legacy-proprietor-loan.ts` (`withLegacyProprietorLoanAsEquity`。以前の版の仕訳ファイルを読む `legacy-journal-files.ts` だけが使う)
- 理由: 以前の版は事業主借を負債の科目として書き出していた
- 削除できる時期: 以前の版が書いた仕訳ファイルを取り込まなくなったとき

### バージョン 1 の圧縮済みファイルを今の形式に変換する

- 場所: `engine/src/usecases/legacy/legacy-archive-import-v1.ts` (`migrateLegacyArchiveV1`)
- 理由: バージョン 1 の zip (固定資産が別の形式) も取り込めるようにする。26.1.1 (1 日だけ公開した版) の zip は manifest がバージョン 1 なのに内容が 26.1.0 の形式 (締めの記録が `isProvisional`、期間が `stage`・`archived`) なので取り込めない (26.1.2〜26.3.1 も読めなかった)
- 削除できる時期: zip の読み込みをなくすとき

### 以前に圧縮保存した期間 (`archived`) を通常の期間として読む

- 場所: `driver/src/domain/legacy/legacy-archive-status.ts` (`readLegacyFiscalPeriodArchiveStatus`)、契約の `archiveStatus`・`archivedAt` (`driver/src/ports/backend/types.ts`)
- 理由: 26.3 までに圧縮保存した期間が、クラウド版のサーバーと前の版の zip に `archived` として残っている。圧縮保存の操作と管理はなくしたので、読んだ時点で `active` として扱う。ブラウザ内の帳簿と openkk-cli の帳簿は、スキーマのバージョン 6 へのマイグレーションで `active` に書き換える
- 削除できる時期: どの保存先にも `archived` の期間がなくなり、クラウド版のサーバーが `archived` を返さなくなったとき

### 版 (`masterSetId`) のない期間を `jp-2026` の期間として読む

- 場所: `engine/src/domain/legacy/legacy-records-master-set.ts`・`driver/src/domain/legacy/legacy-records-master-set.ts` (`LEGACY_RECORDS_MASTER_SET_ID`)、`driver/src/ports/backend/legacy/legacy-response-fields.ts` (`fillLegacyResponseFields`)
  - `LEGACY_RECORDS_MASTER_SET_ID` を使うのは、`engine/src/usecases/archive-import.ts` の取り込み、backend ポートの契約 (`driver/src/contract/backend-contract.ts`。サーバーがこの版を配ること)、版のデータのルール (`scripts/master-set-rules.mjs`。最初の版はこの版)
  - `fillLegacyResponseFields` は、HTTP の応答を読む `resolveOpenkkHttpResponse` で、期間を返すエンドポイントの応答の、欠けた・`null`・空の `masterSetId` を補い、欠けた `archivedAt` を `null` にする。固定資産を返すエンドポイントの応答の、欠けた `disposalProceedsTo`・`acquisitionPaidFrom` も `null` にする。エンドポイントの一覧は応答の検証と同じものを使う
- 理由: 26.3 までの圧縮済みファイルとクラウド版のサーバーの期間は版を持たない (帳簿の中の期間には、スキーマのバージョン 6 へのマイグレーションで書く)
- 削除できる時期: どの保存先にも版のない期間がなくなり、クラウド版のサーバーが `masterSetId` を返すようになったとき

### 版の一覧のエンドポイント (`GET /master/sets`) がないサーバーから、科目・税区分・事業区分の 3 つの一覧で版を 1 つ作る

- 場所: `driver/src/usecases/records/legacy/legacy-master-sets.ts` (`legacyMasterSetsFromSeparateLists`。`loadMasterSets` が 404 のときに呼ぶ)
- 理由: 26.3 までのクラウド版のサーバーには版の一覧のエンドポイントがない
- 削除できる時期: クラウド版のサーバーが `/master/sets` を返すようになったとき

### 期間の状態 `purged`

- 場所: 契約の `archiveStatus` (`engine` と `db-shared` は `active`・`purged` だけを扱う)。状態として拒否・スキップする箇所:
  - `engine` の引き継ぎ元と日付の重複 (`fiscal-period-carryover.ts`)
  - `db-shared` の状態遷移と記録の検証・初期データの受け入れ (`fiscal-period-transition.ts`・`record-validation.ts`・`seed-store.ts`)
  - `backend-api` のデータを削除した期間の仕訳・固定資産の読み書き (`assertPeriodDataAvailable`)
  - 画面の引き継ぎ元の扱い (`opening-bs-carryover.tsx`)
  - `driver` の期間のロックと一覧 (`period-lock.ts`・`next-fiscal-period.ts`・各 store)、帳簿ファイル (`records-book-files.ts`・`in-app-book-files.ts`)
  - 画面の期間一覧 (`fiscal-periods-content.tsx`・`shell-content-mode.ts`)
  - backend ポートの契約 (`PURGED_PERIOD_CONTRACT_CASES`)
- 理由: 以前にデータを削除した期間が残っている。データがないので、通常の期間としては扱えない (日付の重複に数えない・引き継ぎ元にしない・変更を拒否する)。`purged` にする操作はもうない
- 削除できる時期: どの保存先にも `purged` の期間がなくなったとき

### データ削除済み (`purged`) の期間の通知

- 場所: `frontend-ui/src/legacy/legacy-purged-fiscal-period-screen.tsx`、`frontend-ui/src/legacy/legacy-purged-fiscal-period-route.ts` (その期間の画面を通知の画面へリダイレクトする)
- 理由: 以前にデータを削除した期間を選んだときに、保存してあるファイルを取り込むよう案内する
- 削除できる時期: `purged` の期間がなくなったとき

### 以前の形式の仕訳の CSV (localId の列) と JSON

- 場所: `driver/src/domain/legacy/legacy-journal-files.ts` (`importEntriesFromLegacyCsv`・`importEntriesFromLegacyJson`・`exportEntriesAsLegacyJson`)
- 理由: 以前に書き出した CSV・JSON を取り込めるようにする。JSON の書き出しは非推奨として残している
- 削除できる時期: 以前の形式のファイルを取り込めなくしてよいと決めたとき

### 償却率と期首の未償却残高を持たない固定資産を読む

- 場所: `engine/src/domain/legacy/legacy-fixed-asset-terms.ts` (`legacyFixedAssetTerms`。率は版の表から、期首の未償却残高は取得日から毎年法定の計算で償却してきた値。償却済みでも残高が残るものは償却中)。使うのは `db-shared` の固定資産の読み込みと、`engine` の圧縮済みファイル・帳簿の取り込み。無印版の移行では、求めた値を期間ごとの帳簿に書く (帳簿を期間ごとに分けるとき、値のない資産があれば作り直す。`db-shared/src/memory/legacy/legacy-fixed-asset-terms.ts` の `holdsLegacyFixedAssetsWithoutTerms`)
- 理由: 26.3.1 までの固定資産 (26.3.1 の DB の行・以前の版の zip・その値のない帳簿ファイル) は、償却率と期首の未償却残高を持たない
- 削除できる時期: 値のない行がどの保存先にもなくなり、以前の版の zip を取り込まなくてよいと決めたとき (無印版の移行は値を書いて移すので、移行済みの帳簿はこれに依存しない)

### 26.1 の引き継ぎが書かなかった・違う額を書いた元入金を、資産 − 負債に合わせる

- 場所: `db-shared` のスキーマのバージョン 6 へのマイグレーション (入力済みの期首で貸借が合わないものの元入金を、ほかの行の資産 − 負債に置き換える。マイナスなら `a:元入金`)、`engine/src/domain/legacy/legacy-opening-capital.ts` (`withLegacyBalancingCapital`。バージョン 1 の圧縮済みファイルの取り込みで同じことをする)
- 理由: 26.1 の無印版の「次期を作成」は期首に元入金を書かず、2 回目からは前の年の元入金が抜けた額を書いた。26.2 からは読むときに期首の貸借を検証するので、そのままでは読めない
- 削除できる時期: どの保存先にも 26.1 で引き継いだ期間がなくなり、26.1 の圧縮済みファイルを取り込まなくなったとき

### 26.1 までの 0 円の再振替の下書きを削除する

- 場所: `db-shared` のスキーマのバージョン 6 へのマイグレーション (保存済みの行を削除する)、`engine/src/domain/legacy/legacy-draft-opening-journal.ts` (`withoutLegacyDraftOpeningJournals`。圧縮済みファイルの取り込みで除く)
- 理由: 26.1 までの「補助 → 再振替」は、「追加」を押した時点で 0 円の下書きを保存していた。再振替を編集する画面はもうなく、残っていると期首のBSを完了できない
- 削除できる時期: 圧縮済みファイルの読み込みをなくすとき (マイグレーションの中の分は、ほかのマイグレーションと同じく残す)

### 26.3.1 のページのアドレスを今のページへリダイレクトする

- 場所: `client-browser/src/not-found-page.tsx` (`OpenkkNotFoundPage` の `MOVED_PAGES`。今は `/assist/opening-carryover` → `/steps/opening-bs/`)。それ以外の存在しないアドレスは「このページはありません」とホームへのリンク
- 理由: 26.3.1 の「期首の繰越」を開いたままのタブ・ブックマーク・ホーム画面のアプリから来た人が、英語の 404 だけの画面で止まらないように
- 削除できる時期: 26.3.1 のアドレスを持つ人がいないとみなせるとき

## レガシーではないもの

名前に archive が付くが、今も使っているもの。

- 圧縮保存と同じ形式の受け渡し (`FiscalPeriodArchivePayload`・`fiscalPeriods.importArchived`・`fiscalPeriods.applyCarryoverFromArchive`): 会計期間をまるごと別の保存先へ渡すときの形式。帳簿をまたいだ引き継ぎ、openkk-cli の `periods export`・`opening carry`、帳簿でない製品への `.openkk` の取り込みが使う。zip には包まず、値のまま渡す。
