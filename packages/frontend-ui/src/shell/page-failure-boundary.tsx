"use client";

import { Component, useLayoutEffect, type ReactNode } from "react";

import {
  fontSize,
  fontWeight,
  palette,
  spacing,
} from "../shared/design-tokens.js";
import { FormSecondaryButton } from "../shared/form-fields.js";
import { Link } from "../routing/routing.js";

type PageFailureBoundaryProps = {
  address: string;
  onFailureShownChange: (shown: boolean) => void;
  children: ReactNode;
};
type PageFailureBoundaryState = { address: string; failed: boolean };

export class PageFailureBoundary extends Component<
  PageFailureBoundaryProps,
  PageFailureBoundaryState
> {
  override state: PageFailureBoundaryState = {
    address: this.props.address,
    failed: false,
  };

  static getDerivedStateFromError(): Pick<PageFailureBoundaryState, "failed"> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: PageFailureBoundaryProps,
    state: PageFailureBoundaryState,
  ): PageFailureBoundaryState | null {
    return props.address === state.address
      ? null
      : { address: props.address, failed: false };
  }

  override render(): ReactNode {
    return this.state.failed ? (
      <PageFailedScreen
        onShownChange={this.props.onFailureShownChange}
        onRetry={() => this.setState({ failed: false })}
      />
    ) : (
      this.props.children
    );
  }
}

function PageFailedScreen({
  onShownChange,
  onRetry,
}: {
  onShownChange: (shown: boolean) => void;
  onRetry: () => void;
}) {
  useLayoutEffect(() => {
    onShownChange(true);
    return () => onShownChange(false);
  }, [onShownChange]);

  return (
    <section role="alert" style={{ padding: spacing.s24 }}>
      <h1
        style={{
          margin: 0,
          fontSize: fontSize.xl,
          fontWeight: fontWeight.bold,
          color: palette.text,
        }}
      >
        この画面を表示できませんでした
      </h1>
      <p
        style={{
          margin: "10px 0 18px",
          fontSize: fontSize.base,
          lineHeight: 1.8,
          color: palette.textSoft,
        }}
      >
        保存したデータは消えていません。もう一度表示しても直らないときは、画面を再読み込みしてください。
      </p>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: spacing.s16,
        }}
      >
        <FormSecondaryButton onClick={onRetry} disabled={false}>
          もう一度表示する
        </FormSecondaryButton>
        <Link
          href="/"
          className={null}
          style={{ color: palette.action, fontSize: fontSize.base }}
          ariaCurrent={null}
        >
          ホームへ
        </Link>
      </div>
    </section>
  );
}
