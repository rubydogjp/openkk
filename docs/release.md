# リリース手順

npm に出すのは `@rubydogjp/openkk` の 1 つだけ。中のモジュール (`packages/` のライブラリと、コマンドの `bundle-cli`) は開発のために分けたまま `private: true` にしておき、リリースのときに `scripts/assemble-npm-package.mjs` が 1 つのパッケージに組み立てる (出力は `dist-npm/`)。

- モジュールごとのエントリポイントを持つ: `@rubydogjp/openkk/driver`・`@rubydogjp/openkk/engine`・`@rubydogjp/openkk/frontend-ui/styles.css` など。エントリポイントの名前はモジュールの名前で、モジュールの `exports` をそのまま写す。モジュールどうしの参照 (`@rubydogjp/openkk-<モジュール>`) は、組み立てるときにパッケージの中の相対の参照に書き換える。
- 製品 (`bundle-*`) は出さない。ただし `openkk` コマンド (`bundle-cli`) は中に入れ、`bin` で `npx @rubydogjp/openkk` から動かす。
- 外の依存はモジュールの `dependencies` を合わせた物 (今は SQLite Wasm だけ)。React・React DOM・Next.js は、画面のモジュール (`frontend-ui`・`client-browser`) を使うときだけ要るので、省略できる peer dependency にする。
- `test/npm-package.test.ts` が、組み立てた物を、パッケージを使う人の目で確かめる (全部のエントリポイントを Node から読み込める・型を TypeScript で解決できる・中のモジュールのパッケージ名 (`@rubydogjp/openkk-<モジュール>`) が残っていない・コマンドが動く・新しいモジュールにエントリポイントがある)。
- 説明は `resources/npm/README.md`。

26.3.1 まで出していた 18 の名前 (`@rubydogjp/openkk-client`・`@rubydogjp/openkk-server` など) には、初めて `@rubydogjp/openkk` を出したあとに、移り先のエントリポイントを案内する非推奨の知らせを付ける (`node scripts/deprecate-old-packages.mjs` で付けるコマンドを見て、`--yes` を付けて流す。npm login と 2FA が要る)。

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
publish せずに配布物だけ確かめたいときは、`Release` workflow を手動で実行する（既定で dry run）。

## Trusted Publishing の設定

`@rubydogjp/openkk` に、publish を許す repository と workflow を npm に登録する。

```
npm login
npm run setup-trusted-publishing
```

`npm trust` にはアカウントの 2FA が要る。設定済みのパッケージは飛ばすので、何度実行してもよい。

Trusted Publishing は npm にすでにあるパッケージにしか設定できない。
`@rubydogjp/openkk` は初回だけ手元から publish してから設定する。上の手順 2 (main で `npm run version:set X.Y.Z` をしてコミット) のあと、タグを打つ前に、その main で次を流す。今の版 (26.3.1) のまま出すと、前の 18 パッケージのリリースと同じ番号で別の中身が残るので、必ず版を上げてから出す。そのあとタグを打つと、workflow は同じ版を飛ばす。

npm は同じ版を二度と受けず、手で出す版はタグの workflow の確かめを通らないので、流す前に、`release: X.Y.Z` の push の CI が通っていることと、`git status` に何もないこと (追跡していないファイルも build に入る) を確かめる。依存は `npm ci` で入れ直す。

```
npm ci --ignore-scripts
npm run build:packages
node scripts/assemble-npm-package.mjs
npm publish ./dist-npm --access public
npm run setup-trusted-publishing
npm trust list @rubydogjp/openkk
node scripts/deprecate-old-packages.mjs --yes
```

`npm trust list` で、publish を許す repository と workflow が登録されたことを見てから、前の名前に知らせを付ける。初めて OIDC で出すのは次の版 (タグの workflow) になる。

## 配布物

- 公開するのは、組み立てた `dist-npm/` (モジュールごとのフォルダ・`package.json`・`README.md`・`LICENSE`・`THIRD_PARTY_NOTICES.md`)。source map は入れない。
- `LICENSE` は root の `LICENSE` を写す。
- 手動の `Release` workflow (既定で dry run) で、publish せずに中身の一覧を確かめられる。
