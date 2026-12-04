# オープン会計

個人事業主向け複式簿記 TypeScript ライブラリ / Open bookkeeping library for sole proprietors

- **公式サイト・ドキュメント**: https://rubydog.jp/openkk
- **開発者向け（アーキテクチャ・カスタマイズ）**: https://rubydog.jp/openkk/developer

## 使う

npm の `@rubydogjp/openkk` の 1 つに、モジュールごとのエントリポイントと `openkk` コマンドがあります ([説明](./resources/npm/README.md))。

```bash
npm install @rubydogjp/openkk
npx @rubydogjp/openkk --help
```

---

## コントリビューター向けクイックスタート

Node.js 24 以上が要ります (コマンドとテストが `node:sqlite` を使うため)。

```bash
npm install
npm run format     # Prettier で整形
npm run check      # 書式検査 + package build + tsc --noEmit + Vitest
npm run check:full # 生成物検査 + 上記 + 3アプリbuild + Playwright
```

用途別のリファレンスアプリを起動:

```bash
npm run dev:vscode:original  # 無印版（データはブラウザの中。「バックアップ」で .openkk に書き出す）— port 4322
npm run dev:vscode:sim    # Sim版（memory DB）— port 4303
npm run dev:vscode:demo   # デモ版（サンプルデータ・再読み込みで初期化）— port 4304
```

コマンド (ベータ) を動かす:

```bash
npx openkk init               # 今のフォルダに帳簿のファイル (book.openkk) を作る
npx openkk periods list       # 使い方は npx openkk --help
```

アイコンは、出来上がった画像をそのまま製品に置いています (このリポジトリでは作りません)。製品ごとの `app/` の `icon.svg`・`favicon.ico`・`apple-icon.png` と、`public/icons/`・`public/images/` の PNG です。

E2E テスト:

```bash
npm run test:e2e        # Sim版の操作シナリオ
npm run test:e2e:export # 無印版をビルドして静的exportを検証
npm run build:apps && npm run test:e2e:export:built # 無印版・デモ版の公開用ビルドを検証
```

ドキュメント:
[機能一覧](./docs/features.md) /
[アーキテクチャ](./docs/architecture.md) /
[API 契約](./docs/api-contract.md) /
[認証](./docs/authentication.md) /
[DB スキーマ](./docs/database-schema.md) /
[テーマ](./docs/theming.md) /
[リリース手順](./docs/release.md)

## ライセンス

[MIT License](./LICENSE) — Copyright 2026 Rubydog
