"use client";

import NextLink from "next/link.js";
import { usePathname, useRouter } from "next/navigation.js";
import { useEffect } from "react";

const MOVED_PAGES: ReadonlyArray<{ from: string; to: string }> = [
  { from: "/assist/opening-carryover", to: "/steps/opening-bs/" },
];

function movedPageOf(pathname: string | null): string | null {
  if (pathname == null) return null;
  const path = pathname.replace(/\/+$/, "");
  return MOVED_PAGES.find(({ from }) => from === path)?.to ?? null;
}

export function OpenkkNotFoundPage() {
  const pathname = usePathname();
  const router = useRouter();
  const movedTo = movedPageOf(pathname);

  useEffect(() => {
    if (movedTo != null) router.replace(movedTo);
  }, [movedTo, router]);

  if (movedTo != null) return null;
  return (
    <main style={{ padding: 24, fontSize: 14, lineHeight: 1.8 }}>
      <h1 style={{ fontSize: 16, margin: "0 0 8px" }}>
        このページはありません
      </h1>
      <p style={{ margin: "0 0 16px" }}>
        アドレスが変わったか、なくなったページです。
      </p>
      <NextLink href="/">ホームへ</NextLink>
    </main>
  );
}
