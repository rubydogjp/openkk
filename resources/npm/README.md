# オープン会計 (@rubydogjp/openkk)

個人事業主向けの複式簿記・決算の TypeScript ライブラリと、帳簿のファイルを扱う `openkk` コマンド (ベータ)。

- 公式サイト・ドキュメント: https://rubydog.jp/openkk
- 開発者向け: https://rubydog.jp/openkk/developer
- ソース: https://github.com/rubydogjp/openkk

## エントリポイント

このパッケージは、中のモジュールごとにエントリポイントを持ちます。使うモジュールのエントリポイントから読み込みます。

```ts
import { createOpenkkDriver } from "@rubydogjp/openkk/driver";
import { createOpenkkBackendApi } from "@rubydogjp/openkk/backend-api";
```

| エントリポイント                                                                                            | 内容                                                                        |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `@rubydogjp/openkk/driver`                                                                                  | フロントエンド側の処理 (仕訳・期首・固定資産・帳票の手続きと、ポートの型)   |
| `@rubydogjp/openkk/driver/backend-contract`                                                                 | backend ポートの実装を確かめる契約テスト                                    |
| `@rubydogjp/openkk/engine`                                                                                  | バックエンド側の処理 (帳簿の決まり・本締めの照合・db ポート)                |
| `@rubydogjp/openkk/backend-api`                                                                             | バックエンド側の受付                                                        |
| `@rubydogjp/openkk/frontend-ui`・`/frontend-ui/styles.css`                                                  | 画面 (React 19)                                                             |
| `@rubydogjp/openkk/frontend-ui/debug`                                                                       | 帳票の見本などを見る開発用の画面                                            |
| `@rubydogjp/openkk/client-browser`                                                                          | ブラウザの動作環境 (React 19・Next.js)                                      |
| `@rubydogjp/openkk/frontend-cli`・`/client-terminal`                                                        | コマンドの受付と動作環境                                                    |
| `@rubydogjp/openkk/browser-adapter`・`/browser-adapter/books`・`/embedded-backend-adapter`・`/file-adapter` | 外部接続 (つなぐ外部ごと: ブラウザ・同じプロセスのバックエンド側・ファイル) |
| `@rubydogjp/openkk/db-shared`・`/db-shared/memory`                                                          | 外部接続の共通部品 (帳簿の SQL・ファイルの形・メモリの上の DB)              |

モジュールの分け方は [アーキテクチャ](https://github.com/rubydogjp/openkk/blob/main/docs/architecture.md)、backend ポートの約束は [API 契約](https://github.com/rubydogjp/openkk/blob/main/docs/api-contract.md) にあります。

React・React DOM・Next.js は、画面のモジュール (`frontend-ui`・`client-browser`) を使うときだけ要ります (省略できる peer dependency)。

## openkk コマンド (ベータ)

Node.js 24 以上で動きます。

```bash
npx @rubydogjp/openkk init            # 今のフォルダに帳簿のファイル (book.openkk) を作る
npx @rubydogjp/openkk periods list    # 使い方は npx @rubydogjp/openkk --help
```

## 26.3.1 までのパッケージから

26.3.1 まで分けて出していた `@rubydogjp/openkk-client`・`@rubydogjp/openkk-server` などは、このパッケージにまとめました。前の名前は非推奨です。26.3.1 の `createMemoryDbAdapter` は `@rubydogjp/openkk/db-shared/memory` の `createMemoryDb` になり、db ポートそのものではなく `{ db, close }` を返します (db ポートは `.db`)。

## ライセンス

MIT License — Copyright 2026 Rubydog
