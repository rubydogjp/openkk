# オープン会計 (@rubydogjp/openkk)

個人事業主向けの、帳簿をつける `openkk` コマンドと、複式簿記・決算の TypeScript ライブラリです。

- 公式サイト: https://rubydog.jp/openkk
- 開発者向けドキュメント: https://rubydog.jp/openkk/developer
- ソース: https://github.com/rubydogjp/openkk

## openkk コマンド

期首残高の入力から日々の仕訳、固定資産、仮締め・本締め、帳票の出力、翌年への引き継ぎまで、1 年分の帳簿をターミナルで扱えます。帳簿は 1 つのファイル (`.openkk`) で、オープン会計の無印版 (ブラウザアプリ) と同じ形式です。Node.js 24 以上が必要です。

```bash
npx @rubydogjp/openkk --help       # コマンドの一覧と 1 年の流れ
npx @rubydogjp/openkk init         # カレントフォルダに帳簿ファイル (book.openkk) を作成
npm install -g @rubydogjp/openkk   # インストールすると openkk で実行できる
```

詳しくは [openkk コマンドの使い方](https://github.com/rubydogjp/openkk/blob/main/docs/cli.md) を参照してください。

## エントリポイント

モジュールごとにエントリポイントがあります。使うモジュールのエントリポイントから import します。

```ts
import { createOpenkkDriver } from "@rubydogjp/openkk/driver";
import { createOpenkkBackendApi } from "@rubydogjp/openkk/backend-api";
```

| エントリポイント                                                                                                                       | 内容                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@rubydogjp/openkk/driver`                                                                                                             | フロントエンド側の処理 (仕訳・期首・固定資産・帳票の手続きと、ポートの型)                             |
| `@rubydogjp/openkk/driver/backend-contract`                                                                                            | backend ポートの実装を検証する契約テスト                                                              |
| `@rubydogjp/openkk/engine`                                                                                                             | バックエンド側の処理 (帳簿のルール・本締めの照合・db ポート)                                          |
| `@rubydogjp/openkk/backend-api`                                                                                                        | バックエンド側の受付                                                                                  |
| `@rubydogjp/openkk/frontend-ui`・`/frontend-ui/styles.css`                                                                             | 画面 (React 19)                                                                                       |
| `@rubydogjp/openkk/frontend-ui/debug`                                                                                                  | 帳票のサンプルなどを見る開発用の画面                                                                  |
| `@rubydogjp/openkk/client-browser`                                                                                                     | ブラウザの動作環境 (React 19・Next.js)                                                                |
| `@rubydogjp/openkk/frontend-cli`・`/client-terminal`                                                                                   | コマンドの受付と動作環境                                                                              |
| `@rubydogjp/openkk/browser-adapter`・`/browser-adapter/books`・`/embedded-backend-adapter`・`/remote-backend-adapter`・`/file-adapter` | 外部接続 (接続先ごと: ブラウザ・同じプロセスのバックエンド側・別のプロセスのバックエンド側・ファイル) |
| `@rubydogjp/openkk/db-shared`・`/db-shared/memory`                                                                                     | 外部接続の共通部品 (帳簿の SQL・ファイル形式・インメモリ DB)                                          |

モジュールの分け方は [アーキテクチャ](https://github.com/rubydogjp/openkk/blob/main/docs/architecture.md)、backend ポートの仕様は [API 契約](https://github.com/rubydogjp/openkk/blob/main/docs/api-contract.md) にあります。

React・React DOM・Next.js は、画面のモジュール (`frontend-ui`・`client-browser`) を使うときだけ必要です (optional な peer dependency)。

## 26.3.1 までのパッケージから

26.3.1 まで分けて出していた `@rubydogjp/openkk-client`・`@rubydogjp/openkk-server` などは、このパッケージにまとめました。前の名前は非推奨です。26.3.1 の `createMemoryDbAdapter` は `@rubydogjp/openkk/db-shared/memory` の `createMemoryDb` になり、db ポートそのものではなく `{ db, close }` を返します (db ポートは `.db`)。

## ライセンス

MIT License Copyright 2026 Rubydog
