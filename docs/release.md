# リリース手順

npm に公開するのは `@rubydogjp/openkk` の 1 つだけ。モジュール (`packages/` のライブラリと、コマンドの `bundle-cli`) は開発用に分けたまま `private: true` にしておき、リリース時に `scripts/assemble-npm-package.mjs` が 1 つのパッケージに組み立てる (出力は `dist-npm/`)。

- モジュールごとのエントリポイントを持つ: `@rubydogjp/openkk/driver`・`@rubydogjp/openkk/engine`・`@rubydogjp/openkk/frontend-ui/styles.css` など。エントリポイント名はモジュール名で、モジュールの `exports` をそのままコピーする。モジュール間の参照 (`@rubydogjp/openkk-<モジュール>`) は、組み立て時にパッケージ内の相対パスに書き換える。
- 製品 (`bundle-*`) は公開しない。ただし `openkk` コマンド (`bundle-cli`) は含め、`bin` で `npx @rubydogjp/openkk` から実行できるようにする。
- 外部の依存はモジュールの `dependencies` をまとめたもの (今は SQLite Wasm だけ)。React・React DOM・Next.js は、画面のモジュール (`frontend-ui`・`client-browser`) を使うときだけ必要なので、optional な peer dependency にする。
- `test/npm-package.test.ts` が、組み立てたパッケージを利用者の立場で検証する (すべてのエントリポイントを Node から import できる・型を TypeScript で解決できる・モジュールのパッケージ名 (`@rubydogjp/openkk-<モジュール>`) が残っていない・コマンドが動作する・新しいモジュールにエントリポイントがある)。
- 説明は `resources/npm/README.md`。

26.3.1 まで公開していた 18 のパッケージ (`@rubydogjp/openkk-client`・`@rubydogjp/openkk-server` など) には、26.4.0 (`@rubydogjp/openkk` の最初の版) のあとに、移行先のエントリポイントを案内する deprecate のメッセージを付けた (`scripts/deprecate-old-packages.mjs`。付け直すときは、実行されるコマンドを確認してから `--yes` を付けて実行する。npm login と 2FA が必要)。

publish の認証は Trusted Publishing (OIDC) で行い、npm のトークンは使わない。

## バージョン

全 workspace が同じバージョンを持ち、リリースタグ `vX.Y.Z` と一致させる。組み立てた `@rubydogjp/openkk` もこのバージョンになる。
一致していないと `Release` workflow が publish の前に止まる。

## 手順

1. develop の変更を main へ squash で取り込む。
2. main で `npm run version:set X.Y.Z` を実行し、`release: X.Y.Z` としてコミットして push する。
   内部依存 (`@rubydogjp/openkk-*`) の範囲と `package-lock.json` も一緒に更新される。
3. Trusted Publishing の設定がまだ一度も publish に使われていなければ、タグの前に作り直す (下の「Trusted Publishing の設定」)。
4. main にタグ `vX.Y.Z` を打って push する。`Release` workflow は、検証とテストの job (`verify`) が通ったあとに、publish の権限 (`id-token: write`) を持つ別の job (`publish`) で publish する。ブランチで手動実行したときは、dry run を外すと止まる (publish はタグからだけ)。
5. develop は main から作り直す。develop に main をマージしない。

npm に同じバージョンがあれば publish をスキップするので、workflow を再実行できる。
publish の直後は、npm に反映されるまでの数分、`npm view` が 404 を返す。
publish せずに配布物だけ確認したいときは、`Release` workflow を手動で実行する (既定で dry run)。

## Trusted Publishing の設定

`@rubydogjp/openkk` には、publish を許す repository と workflow を npm に登録する (Trusted Publishing は npm にすでにあるパッケージにしか設定できないので、初めの版は手元から publish した)。

npm は、作成から 48 時間以内に一度も publish に使われなかった設定を無効にする。無効になった設定は `npm trust list` に表示されたままで、タグの workflow の publish は OIDC の交換で 404 (`OIDC token exchange error - package not found`) になる。一度 publish が通った設定は、それ以降は無効にならない。

まだ一度も workflow から publish できていないうちは、タグを push する前 (48 時間以内) に作り直す。

```
npm login
npm run setup-trusted-publishing -- --recreate
npm trust list @rubydogjp/openkk
```

`--recreate` は、今の設定の一覧を出して、この repository と `release.yml` の設定の id を聞き、それを削除してから作る。`--recreate` を付けなければ、設定済みのときは何もしない。`npm trust` にはアカウントの 2FA が必要で、npm はブラウザでの認証をターミナルで求める (npm の出力をターミナルに出さないと、認証を求めずに `EOTP` で止まる)。

## 配布物

- 公開するのは、組み立てた `dist-npm/` (モジュールごとのフォルダ・`package.json`・`README.md`・`LICENSE`・`THIRD_PARTY_NOTICES.md`)。source map は含めない。
- `LICENSE` は root の `LICENSE` をコピーする。
- 手動の `Release` workflow (既定で dry run) で、publish せずに内容の一覧を確認できる。
