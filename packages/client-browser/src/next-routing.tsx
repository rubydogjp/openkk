"use client";

import { useMemo } from "react";
import NextLink from "next/link.js";
import { usePathname, useRouter, useSearchParams } from "next/navigation.js";
import type {
  OpenkkLinkProps,
  OpenkkRouter,
  OpenkkRouting,
} from "@rubydogjp/openkk-frontend-ui";
import { leaveNextBackStep, useNextBackStep } from "./next-back-steps.js";

function useNextRouter(): OpenkkRouter {
  const router = useRouter();
  return useMemo(
    () => ({
      push: (path) => router.push(path),
      replace: (path) => router.replace(path),
      replaceKeepingScroll: (path) => router.replace(path, { scroll: false }),
      back: () => router.back(),
      backOrCloseWindow: () => {
        if (window.history.length <= 1 || window.opener != null) {
          window.close();
        } else {
          router.back();
        }
      },
      leaveBackStep: leaveNextBackStep,
    }),
    [router],
  );
}

function NextRoutedLink(props: OpenkkLinkProps) {
  const className =
    props.className == null ? {} : { className: props.className };
  return (
    <NextLink
      href={props.href}
      style={props.style}
      aria-current={props.ariaCurrent ?? undefined}
      {...className}
    >
      {props.children}
    </NextLink>
  );
}

export const nextRouting: OpenkkRouting = {
  useRouter: useNextRouter,
  usePathname,
  useSearchParams,
  Link: NextRoutedLink,
  useBackStep: useNextBackStep,
};
