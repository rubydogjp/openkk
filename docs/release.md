# リリース手順

npm に出すのは `@rubydogjp/openkk` の 1 つだけ。中のモジュール (`packages/` のライブラリと、コマンドの `bundle-cli`) は開発のために分けたまま `private: true` にしておき、リリースのときに `scripts/assemble-npm-package.mjs` が 1 つのパッケージに組み立てる (出力は `dist-npm/`)。

- モジュールごとのエントリポイントを持つ: `@rubydogjp/openkk/driver`・`@rubydogjp/openkk/engine`・`@rubydogjp/openkk/frontend-ui/styles.css` など。エントリポイントの名前はモジュールの名前で、モジュールの `exports` をそのまま写す。モジュールどうしの参照 (`@rubydogjp/openkk-<モジュール>`) は、組み立てるときにパッケージの中の相対の参照に書き換える。
- 製品 (`bundle-*`) は出さない。ただし `openkk` コマンド (`bundle-cli`) は中に入れ、`bin` で `npx @rubydogjp/openkk` から動かす。
- 外の依存はモジュールの `dependencies` を合わせた物 (今は SQLite Wasm だけ)。React・React DOM・Next.js は、画面のモジュール (`frontend-ui`・`client-browser`) を使うときだけ要るので、省略できる peer dependency にする。
- `test/npm-package.test.ts` が、組み立てた物を、パッケージを使う人の目で確かめる (全部のエントリポイントを Node から読み込める・型を TypeScript で解決できる・中のモジュールのパッケージ名 (`@rubydogjp/openkk-<モジュール>`) が残っていない・コマンドが動く・新しいモジュールにエントリポイントがある)。
- 説明は `resources/npm/README.md`。

26.3.1 まで出していた 18 の名前 (`@rubydogjp/openkk-client`・`@rubydogjp/openkk-server` など) には、26.4.0 (`@rubydogjp/openkk` を初めて出した版) のあとに、移り先のエントリポイントを案内する非推奨の知らせを付けた (`scripts/deprecate-old-packages.mjs`。付け直すときは、付けるコマンドを見てから `--yes` を付けて流す。npm login と 2FA が要る)。

publish の認証は Trusted Publishing (OIDC) で行い、npm のトークンは使わない。

## バージョン

全 workspace が同じバージョンを持ち、リリースタグ `vX.Y.Z` と一致させる。組み立てた `@rubydogjp/openkk` の版もこの版になる。
ずれていると `Release` workflow が publish の前に止まる。

## 手順

1. develop の変更を main へ squash で取り込む。
2. main で `npm run version:set X.Y.Z` を実行し、`release: X.Y.Z` としてコミットして push する。
   内部依存 (`@rubydogjp/openkk-*`) の範囲と `package-lock.json` も一緒に更新される。
3. main にタグ `vX.Y.Z` を打って push する。`Release` workflow は、検証とテストの job (`verify`) が通ったあとに、npm に出す権限 (`id-token: write`) を持つ別の job (`publish`) で publish する。ブランチで手動実行したときは、dry run を外すと止まる (publish はタグからだけ)。
4. develop は main から作り直す。develop に main をマージしない。

npm に同じバージョンがあれば publish を飛ばすので、workflow を再実行できる。
publish の直後は、npm に反映されるまでの数分、`npm view` が 404 を返す。
publish せずに配布物だけ確かめたいときは、`Release` workflow を手動で実行する（既定で dry run）。

## Trusted Publishing の設定

`@rubydogjp/openkk` には、publish を許す repository と workflow を npm に登録してある (26.4.0 を手元から publish したあとに設定した。Trusted Publishing は npm にすでにあるパッケージにしか設定できない)。設定し直すときは次を流す。

```
npm login
npm run setup-trusted-publishing
npm trust list @rubydogjp/openkk
```

`npm trust` にはアカウントの 2FA が要る。設定済みなら飛ばすので、何度実行してもよい。

## 配布物

- 公開するのは、組み立てた `dist-npm/` (モジュールごとのフォルダ・`package.json`・`README.md`・`LICENSE`・`THIRD_PARTY_NOTICES.md`)。source map は入れない。
- `LICENSE` は root の `LICENSE` を写す。
- 手動の `Release` workflow (既定で dry run) で、publish せずに中身の一覧を確かめられる。
