"use client";

import { FISCAL_PERIOD_PICKER_PATH } from "../../shell/shell-paths.js";
import { Suspense, useEffect, useRef, useState } from "react";

import { AppError } from "@rubydogjp/openkk-driver";
import { usePlatformAdapter, useOpenkkAppState } from "../../bindings/index.js";
import { AppErrorText } from "../../shared/app-error-text.js";
import {
  startOnceAfterMount,
  type StartOnceState,
} from "../../shared/start-once-after-mount.js";
import {
  fontSize,
  fontWeight,
  palette,
  shadows,
} from "../../shared/design-tokens.js";
import { useSearchParams } from "../../routing/routing.js";

export function AuthResultPage() {
  return (
    <Suspense fallback={<AuthResultView screenError={null} onRetry={null} />}>
      <AuthResultContent />
    </Suspense>
  );
}

function AuthResultContent() {
  const appState = useOpenkkAppState();
  const navigation = usePlatformAdapter().navigation;
  const searchParams = useSearchParams();
  const [screenError, setScreenError] = useState<unknown>(null);
  const startRef = useRef<StartOnceState>({ started: false });

  useEffect(
    () =>
      startOnceAfterMount(startRef.current, () => {
        const state = searchParams.get("state");
        const code = searchParams.get("code");
        if (
          state == null ||
          state.trim() === "" ||
          code == null ||
          code.trim() === ""
        ) {
          setScreenError(
            new AppError({
              messageForUser: "サインイン結果を確認できませんでした",
              messageForDeveloper: "auth-result: state or code missing",
              originalMessage: null,
              statusCode: null,
              code: null,
            }),
          );
          return;
        }

        void (async () => {
          try {
            await appState.completeSignIn(state, code);
            navigation.reloadAt(
              appState.takeSignInReturnPath() ?? FISCAL_PERIOD_PICKER_PATH,
            );
          } catch (error) {
            setScreenError(
              AppError.from(error, {
                fallbackUserMessage: "サインインの完了に失敗しました",
                fallbackDeveloperMessage: "auth-result: completeSignIn failed",
                statusCode: null,
              }),
            );
          }
        })();
      }),
    [appState, navigation, searchParams],
  );

  return (
    <AuthResultView
      screenError={screenError}
      onRetry={() => navigation.reloadAt(SIGN_IN_PATH)}
    />
  );
}

const SIGN_IN_PATH = "/";

function AuthResultView(props: {
  screenError: unknown;
  onRetry: (() => void) | null;
}) {
  const failed = props.screenError != null;
  return (
    <main
      style={{
        minHeight: "100%",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background: palette.pageBg,
      }}
    >
      <section
        style={{
          width: "min(100%, 440px)",
          padding: 28,
          borderRadius: 12,
          background: palette.surface,
          border: `1px solid ${palette.borderSubtle}`,
          boxShadow: shadows.card,
        }}
      >
        <h1
          style={{
            margin: 0,
            color: palette.text,
            fontSize: fontSize.lg,
            fontWeight: fontWeight.bold,
            lineHeight: 1.4,
          }}
        >
          {failed ? "サインインできませんでした" : "サインインを完了しています"}
        </h1>
        <p
          style={{
            margin: "10px 0 0",
            color: palette.textSoft,
            fontSize: fontSize.base,
            lineHeight: 1.7,
          }}
        >
          {failed
            ? "下のボタンから、もう一度サインインしてください。"
            : "画面が切り替わるまでお待ちください。"}
        </p>
        {failed ? (
          <div style={{ marginTop: 16 }}>
            <AppErrorText
              error={props.screenError}
              style={null}
              fallbackUserMessage={null}
            />
          </div>
        ) : null}
        {failed && props.onRetry != null ? (
          <button
            type="button"
            onClick={props.onRetry}
            style={{
              marginTop: 20,
              minHeight: 40,
              padding: "0 16px",
              border: "none",
              borderRadius: 8,
              background: palette.brand,
              color: palette.surface,
              fontSize: fontSize.base,
              fontWeight: fontWeight.bold,
              cursor: "pointer",
            }}
          >
            サインインの画面へ
          </button>
        ) : null}
      </section>
    </main>
  );
}
