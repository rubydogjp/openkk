# Database Schema

標準実装の SQLite スキーマ。DDL の正本は `packages/db-shared/src/sql/schema.ts`。

```mermaid
erDiagram
  fiscal_periods ||--o{ entries : "foreign key"
  entries ||--o{ entry_lines : "foreign key"
  fiscal_periods ||--o{ fixed_assets : "foreign key"
  fiscal_periods ||--o{ opening_balance_lines : "foreign key"
  fiscal_periods ||--o{ opening_journals : "foreign key"
  opening_journals ||--o{ opening_journal_lines : "foreign key"

  openkk_meta {
    TEXT key PK
    TEXT value
  }
  fiscal_periods {
    TEXT id PK
    TEXT user_id
    TEXT data "JSON: FiscalPeriodDbData"
    INTEGER created_at
    INTEGER updated_at
  }
  opening_balance_lines {
    TEXT fiscal_period_id PK,FK
    TEXT id PK
    TEXT account_id
    REAL amount
    INTEGER position
  }
  opening_journals {
    TEXT fiscal_period_id PK,FK
    TEXT id PK
    TEXT date
    TEXT description
    REAL business_rate
    INTEGER position
  }
  opening_journal_lines {
    TEXT fiscal_period_id PK,FK
    TEXT opening_journal_id PK,FK
    TEXT id PK
    TEXT side
    TEXT book_account_id
    REAL amount
    TEXT partner_name
    TEXT tax_category_id
    TEXT business_category_id
    INTEGER position
  }
  entries {
    TEXT id PK
    TEXT fiscal_period_id FK
    TEXT date
    TEXT local_id
    TEXT description
    REAL business_rate
    INTEGER created_at
    INTEGER updated_at
  }
  entry_lines {
    TEXT entry_id PK,FK
    TEXT id
    TEXT side
    TEXT book_account_id
    REAL amount
    TEXT partner_name
    TEXT tax_category_id
    TEXT business_category_id
    INTEGER position PK
  }
  fixed_assets {
    TEXT id PK
    TEXT fiscal_period_id FK
    TEXT data "JSON: FixedAssetDbData"
    INTEGER created_at
    INTEGER updated_at
  }
```

期首データと仕訳明細は子テーブルへ正規化する。締めの状態は `fiscal_periods.data` の `phase` で表す。科目と区分の版は `fiscal_periods.data` の `masterSetId` に持つ (CHECK 制約には入れていない)。版を足す前の行には無く、スキーマの版 6 への移行で `jp-2026` を書く。売却の代金の入った先は `fixed_assets.data` の `disposalProceedsTo` (`"bank" | "cash" | "owner" | "receivable" | null`) に持つ (CHECK 制約には入れていない)。足す前の行には無く、スキーマの版 6 への移行で `null` を書く。償却率と期首の未償却残高は `fixed_assets.data` の `depreciationRate` と `openingBookValue` に持つ。足す前の行には無く、読むときに償却率を耐用年数から期間の版の表で引き、期首の未償却残高を取得日から毎年法定の計算で償却してきた値にする (期間の中に取得した資産は `null`。償却済みでも期末にまだ備忘価額 (有形は 1 円、無形は 0 円) より多く残る物は償却中として読む。`legacyFixedAssetTerms`)。26.3.1 の DB から期間ごとの帳簿へ移すときは、その期間を記録から作り直して、出した値を書く (`db-shared/src/memory/legacy/legacy-book-split.ts` の `splitLegacyBookFilePeriods`。値のない行を持つ期間は、DB の写しから切り出さない)。

子テーブルは親の削除時に `ON DELETE CASCADE` で削除される。残る `data` 列は `json_valid` と主要列との一致をCHECK制約で検証する。

Indexes: `fiscal_periods(user_id, created_at, id)`, 期首データ各行の表示順、`entries(fiscal_period_id, date, created_at)`, `fixed_assets(fiscal_period_id, created_at)` (どちらも索引の最後に `rowid` が付くので、登録した順に並べて読む並べ方 `ORDER BY …, rowid` をそのまま満たす)。`entries.local_id` は `null` 以外なら期間内で一意。`opening_balance_lines` は `(fiscal_period_id, account_id)` で一意 (1 期間に同じ科目の行は 1 つまで)。

`openkk_meta` は `schema_version` と `last_changed_at` を持つ。`last_changed_at` は帳簿の中身を最後に変えた時刻 (ミリ秒) で、行を変えたトランザクションの中で `db-shared` の `runInTransaction` が更新する。前の値より必ず大きくするので、時計がずれた端末で変えても順序が戻らない (日時で表せる上限の 8,640,000,000,000,000 で止まる)。値は 10 進の数字だけで書き、ほかの書き方の帳簿と上限より後の値の帳簿は開かない。上限に着いた帳簿は開けるが、変更は断る (時刻が進まないと変更を見分けられないため)。無印版はこの値で、ファイルに保存したあとに変更があったかと、取り込むファイルがアプリの外で変わったかを見分ける。版 6 への移行は、移行した時刻で作る。それより後の移行では変えない。

帳簿の期間は `fiscal_periods.user_id` が開く人の ID のものだけが見える (無印版と openkk-cli は `openkk-original-user`)。

## マイグレーション

`SCHEMA_VERSION` は 6。起動時に不足分を順に適用する。

公開済みのマイグレーションは書き換えず、修正は新しいバージョンに分離する。
未公開のバージョンは追加せず、次に公開するバージョンへまとめる。
`data` のキー・選べる値・科目と区分の版を足すときも、表を変えなくても `SCHEMA_VERSION` を上げる (中身のないマイグレーションでよい)。前の版のアプリは新しい版の帳簿を開かずに「新しい版で作られた」と断るので、知らない形を読み違えて書き戻すことがない。`db-shared/src/sql/stored-shape.test.ts` が、今の版の形を固定している。

| version | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | 初期スキーマ                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2       | Opening・仕訳明細・締め状態を子テーブルへ正規化                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 3       | `entry_lines` に明細IDを追加                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 4       | 税区分・事業区分をID化する (未設定は空の文字 `''` のまま。列は NOT NULL)。仕訳番号・処分の欄・`archivedAt` の未設定を `null` に統一。期首データを会計期間へ直結し、`archiveDataAvailable`・`settingsCompleted` を `archiveStatus`・`phase` へ統合                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 5       | 仮締め・本締めのテーブルを廃止し `phase` に統合                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 6       | `openkk_meta` に `last_changed_at` (最後に中身を変えた時刻、ミリ秒) を足す。26.3.1 までの形の行を今の形にそろえる (`archived` の期間を `active` に、版のない期間に `masterSetId: "jp-2026"` を、代金の入った先のない固定資産に `disposalProceedsTo: null` を書く)。どの行も 0 円の期首の再振替 (26.1 までの画面が保存した下書き) を消す。仕訳・期首の再振替・固定資産の事業割合を 100 万分の 1 の単位に四捨五入する (この移行の中の単位は 1,000,000 に固定。単位を変えるときは新しい移行を足す)。入力済みの期首で貸借が合わないもの (26.1 の引き継ぎが元入金を書かなかった・違う額を書いた) は、元入金を資産 − 負債にそろえる (マイナスなら `a:元入金`)。仕訳と固定資産の索引の最後の `id` を外し、読む並べ方 (同じ日時は登録した順) と同じにする。行を書き換える文は、表の決まり (CHECK) に反する行を飛ばす (`UPDATE OR IGNORE`)。前の版が書く行は決まりを通るので、飛ばすのは壊れた行だけで、その期間だけが読めない期間になる |
