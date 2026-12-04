"use client";

import { useCallback } from "react";
import { usePlatformAdapter } from "../shared/platform-adapter-context.js";

export function usePrintDocument(): (html: string) => void {
  const print = usePlatformAdapter().print;
  return useCallback((html: string) => print.open(html), [print]);
}
