# オープン会計

個人事業主向けの複式簿記ライブラリと、帳簿をつける `openkk` コマンド / Open bookkeeping library and CLI for sole proprietors

- 公式サイト: https://rubydog.jp/openkk
- 開発者向けドキュメント: https://rubydog.jp/openkk/developer

## openkk コマンド

期首残高の入力から日々の仕訳、固定資産、仮締め・本締め、帳票の出力、翌年への引き継ぎまで、1 年分の帳簿をターミナルで扱えます。帳簿は 1 つのファイル (`.openkk`) で、無印版 (ブラウザアプリ) と同じ形式です。Node.js 24 以上が必要です。

```bash
npx @rubydogjp/openkk --help   # コマンドの一覧と 1 年の流れ
npx @rubydogjp/openkk init     # カレントフォルダに帳簿ファイル (book.openkk) を作成
```

詳しくは [openkk コマンドの使い方](./docs/cli.md) を参照してください。

## ライブラリ

```bash
npm install @rubydogjp/openkk
```

モジュールごとにエントリポイントがあります。一覧は [パッケージの説明](./resources/npm/README.md) にあります。

## 開発

Node.js 24 以上が必要です (コマンドとテストで `node:sqlite` を使います)。

```bash
npm install
npx playwright install --with-deps chromium webkit firefox   # E2E 用のブラウザ (初回だけ)
npm run format       # Prettier で整形
npm run check        # 書式・パッケージのビルド・型・単体テスト
npm run check:full   # check に加えて生成物の検査・3 アプリのビルド・E2E
```

アプリの開発サーバー:

```bash
npm run dev:vscode:original   # 無印版 (データはブラウザ内。「バックアップ」で .openkk に書き出す) port 4322
npm run dev:vscode:sim        # Sim版 (メモリ DB) port 4303
npm run dev:vscode:demo       # デモ版 (サンプルデータ。再読み込みで初期化) port 4304
```

手元でビルドしたコマンドを実行する (`npm run build:packages` のあと):

```bash
node packages/bundle-cli/dist/bin.js init
node packages/bundle-cli/dist/bin.js --help
```

E2E テスト:

```bash
npm run test:e2e                                      # Sim版の操作シナリオ
npm run test:e2e:export                               # 無印版をビルドして静的 export を検証
npm run build:apps && npm run test:e2e:export:built   # 無印版・デモ版の公開用ビルドを検証
```

## ドキュメント

- [openkk コマンドの使い方](./docs/cli.md)・[openkk コマンドの設計](./docs/cli-design.md)
- [機能一覧](./docs/features.md)
- [アーキテクチャ](./docs/architecture.md)・[依存関係の図](./docs/dependency-graph.md)
- [API 契約](./docs/api-contract.md)・[認証](./docs/authentication.md)・[DB スキーマ](./docs/database-schema.md)
- [テーマ](./docs/theming.md)
- [リリース手順](./docs/release.md)・[以前の版との互換](./docs/legacy.md)

## ライセンス

[MIT License](./LICENSE) Copyright 2026 Rubydog
