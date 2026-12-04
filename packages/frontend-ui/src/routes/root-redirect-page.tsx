"use client";

import { useEffect } from "react";

import { StartingScreen } from "../shell/boot-screens.js";
import { useRouter } from "../routing/routing.js";

export function RootRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/steps");
  }, [router]);
  return <StartingScreen />;
}
