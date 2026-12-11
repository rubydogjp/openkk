# 認証

オープン会計はユーザーをドメインの概念として扱う。種類は 2 つ。

| 種別           | 用途                                          | サインイン     | サインアウト              |
| -------------- | --------------------------------------------- | -------------- | ------------------------- |
| `EmbeddedUser` | この端末に固定の 1 名 (Sim版・デモ版・無印版) | 起動時に自動   | 不可 (常にサインイン状態) |
| `CustomUser`   | 派生製品の実際のユーザー (Google など)        | 認証フロー経由 | 可                        |

```ts
type OpenkkUser = EmbeddedUser | CustomUser;
type EmbeddedUser = { kind: "embedded"; id: string; displayName: string };
type CustomUser = {
  kind: "custom";
  id: string;
  displayName: string;
  email: string | null;
  iconUrl: string | null;
  authProvider: string;
};
```

ヘルパー: `userCanSignOut` / `userEmail` (`@rubydogjp/openkk/driver`。開発中は `@rubydogjp/openkk-driver`)。

## モード

`OpenkkConfig.authMode` で切り替える。

- `"embedded"` (既定): `config.embeddedUser` で自動でサインインする。サインアウトはできない。
- `"custom"`: 前回サインインした `CustomUser` を復元し、なければサインアウト状態で起動する。

このリポジトリの製品 (Sim版・デモ版・無印版) はすべて `authMode: "embedded"`。

## CustomUser の認証の実装

外部認証 (OAuth・トークンの検証・セッション管理) は派生製品が実装する。openkk は `AuthApi` とユーザーの型を提供する。

1. **`authMode: "custom"`** を `OpenkkConfig` に設定する。
2. **backend ポートの実装 (`OpenkkBackendPort.auth` を含む)** を用意し、独自のバックエンドに接続する。TypeScript のバックエンド側では `backend-api` の `OpenkkBackendApi.auth` が同じ契約を持つ。実装するメソッド:
   - `startSession(redirectUrl)` → 外部認証の URL を発行する (`{ authUrl }`)。
   - `completeSession(state, code)` → 認証を完了し `{ completionCode }` を返す。
   - `redeemCompletionCode(completionCode)` → `PostAuthTokenResponse` を返す。未設定の `displayName` / `email` / `iconUrl` / `authProvider` は `null` にする。
   - `signOut()` → サーバー側のセッションと Cookie を破棄する。
3. フロントエンド側のストア (`driver` の `app`) が次を行う。実装は不要。
   - サインイン: `startSignIn` → 外部 URL へリダイレクト → `/auth/result` で `completeSignIn` (= `completeSession` + `redeemCompletionCode`)→ `CustomUser` を保持。`/auth/result` には `AuthResultPage` を置く。
   - サインアウト: `auth.signOut()` を呼び、端末のユーザーを破棄する。
   - 戻り先: `startSignIn(redirectUrl, returnPath)` の `returnPath` に渡したパスへ、`/auth/result` がサインインの完了後に遷移する (`null` なら `/fiscal-periods`)。戻り先は同じサイト内のパスだけを受け付け、15 分で失効し、1 度使うと消える。独自の完了画面では `takeSignInReturnPath()` で受け取る。

所有者の確認は `engine` が行う。`backend-api` は期間と子リソースの関係・操作できる段階・入力形式も検証する ([`architecture.md`](./architecture.md))。

## マイページ

`OpenkkConfig.myPagePath` にアプリ内のパスを設定すると、アカウントメニューに「マイページ」が現れ、そのパスへ遷移する。`null` なら項目を出さない。
ページ自体 (プロフィール・外部連携の管理など) は派生製品が実装する。

## 復元とトークンの有効性 (CustomUser)

フロントエンド側は起動時に前回の `CustomUser` を `PlatformPort` の `storage` から復元し、有効かどうかは検証しない。バックエンドは保存されたユーザーを信頼せず、自身のトークンや Cookie で認可する。

- 外部接続はトークンの更新などで回復できなかったときだけ、`statusCode: 401` のエラーを投げる。
- `auth` 以外の呼び出しが 401 になると、手元の `CustomUser` を消してサインアウトの状態に戻す。`useBackend()` で受け取った backend の呼び出しも含む。
- それ以外の失敗では、再読み込みのボタン付きの通知を表示する (回復するまで表示する)。
