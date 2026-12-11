# DB スキーマ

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

期首データと仕訳明細は子テーブルに正規化する。子テーブルは親の削除時に `ON DELETE CASCADE` で削除される。`data` 列 (JSON) は `json_valid` と主要な列との一致を CHECK 制約で検証する。

`data` 列の主な値 (どれも CHECK 制約には含めない):

- `fiscal_periods.data` の `phase`: 締めの状態
- `fiscal_periods.data` の `masterSetId`: 科目と区分の版。追加前の行にはなく、バージョン 6 のマイグレーションで `jp-2026` を書く
- `fixed_assets.data` の `disposalProceedsTo` (`"bank" | "cash" | "owner" | "receivable" | null`): 売却の代金の入金先。バージョン 6 のマイグレーションで `null` を書く
- `fixed_assets.data` の `acquisitionPaidFrom` (`"bank" | "cash" | "payable" | "owner" | null`): 購入の支払元。`null` は購入の仕訳を作らない。バージョン 7 のマイグレーションで `null` を書く
- `fixed_assets.data` の `depreciationRate`・`openingBookValue`: 償却率と期首の未償却残高。追加前の行にはなく、読むときに求める (`legacyFixedAssetTerms`。[`legacy.md`](./legacy.md))

インデックス: `fiscal_periods(user_id, created_at, id)`、期首データの各行の表示順、`entries(fiscal_period_id, date, created_at)`、`fixed_assets(fiscal_period_id, created_at)`。後の 2 つは末尾に `rowid` が付くので、`ORDER BY …, rowid` (同じ日時は挿入順) をそのまま満たす。`entries.local_id` は `null` 以外なら期間内で一意。`opening_balance_lines` は `(fiscal_period_id, account_id)` で一意。

`openkk_meta` は `schema_version` と `last_changed_at` を持つ。`last_changed_at` は帳簿の最終更新時刻 (ミリ秒) で、行を変更したトランザクションの中で `db-shared` の `runInTransaction` が更新する。

- 前の値より必ず大きくするので、時計がずれた端末で変更しても順序が戻らない。日時で表せる上限 (8,640,000,000,000,000) に達した帳簿は開けるが、変更は拒否する
- 値は 10 進の数字だけで書き、それ以外の形式と上限を超える値の帳簿は開かない
- 無印版はこの値で、バックアップのあとの変更の有無と、取り込むファイルがアプリの外で変更されたかを判定する
- バージョン 6 のマイグレーションは、マイグレーションの時刻で作る。それ以降のマイグレーションでは変えない

帳簿の期間は、`fiscal_periods.user_id` が開く人の ID のものだけが見える (無印版と openkk-cli は `openkk-original-user`)。

## マイグレーション

`SCHEMA_VERSION` は 7。開くときに不足分を順に適用する。

公開済みのマイグレーションは書き換えず、修正は新しいバージョンに分離する。
未公開のバージョンは追加せず、次に公開するバージョンへまとめる。
`data` のキー・選べる値・科目と区分の版を追加するときも、テーブルを変えなくても `SCHEMA_VERSION` を上げる (空のマイグレーションでよい)。前の版のアプリは新しいバージョンの帳簿を「新しい版で作られた」として開かないので、未知の形式を誤って書き戻すことがない。`db-shared/src/sql/stored-shape.test.ts` が今のバージョンの形式を固定している。

| バージョン | 内容                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| 1          | 初期スキーマ                                                                         |
| 2          | 期首・仕訳明細・締めの状態を子テーブルに正規化                                       |
| 3          | `entry_lines` に明細の ID を追加                                                     |
| 4          | 税区分・事業区分を ID にする・未設定の値を `null` に統一・期首データを会計期間に直結 |
| 5          | 仮締め・本締めのテーブルを廃止し `phase` に統合                                      |
| 6          | `last_changed_at` を追加・26.3.1 までの行を今の形式に揃える (下記)                   |
| 7          | 支払元のない固定資産に `acquisitionPaidFrom: null` を書く (`UPDATE OR IGNORE`)       |

バージョン 4 の詳細: 未設定の税区分・事業区分は空文字 `''` のまま (列は NOT NULL)。仕訳番号・処分の項目・`archivedAt` の未設定を `null` に統一し、`archiveDataAvailable`・`settingsCompleted` を `archiveStatus`・`phase` に統合する。

バージョン 6 の詳細:

- `openkk_meta` に `last_changed_at` を追加する
- `archived` の期間を `active` に、版のない期間に `masterSetId: "jp-2026"` を、入金先のない固定資産に `disposalProceedsTo: null` を書く
- 全ての行が 0 円の期首の再振替 (26.1 までの画面が保存した下書き) を削除する
- 仕訳・期首の再振替・固定資産の事業割合を 100 万分の 1 の単位に四捨五入する (このマイグレーションの中の単位は 1,000,000 に固定)
- 入力済みの期首で貸借が合わないものは、元入金を資産 − 負債に揃える (マイナスなら `a:元入金`)
- 仕訳と固定資産のインデックスの末尾の `id` を外し、読み込みの順序 (同じ日時は挿入順) と揃える
- 行を書き換える文は、CHECK 制約に反する行をスキップする (`UPDATE OR IGNORE`)。前の版が書く行は制約を満たすので、スキップするのは壊れた行だけで、その期間だけが読めない期間になる
