"use client";

import { useCallback, useSyncExternalStore } from "react";

export const NARROW_SCREEN_QUERY = "(max-width: 640px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function mediaQueryList(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || window.matchMedia == null) return null;
  return window.matchMedia(query);
}

function matchesNothingOnTheServer(): boolean {
  return false;
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = mediaQueryList(query);
      if (list == null) return () => {};
      list.addEventListener("change", listener);
      return () => list.removeEventListener("change", listener);
    },
    [query],
  );
  const matches = useCallback(
    () => mediaQueryList(query)?.matches ?? false,
    [query],
  );
  return useSyncExternalStore(subscribe, matches, matchesNothingOnTheServer);
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery(REDUCED_MOTION_QUERY);
}
