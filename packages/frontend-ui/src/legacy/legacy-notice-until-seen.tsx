"use client";

import { useState } from "react";

import { usePlatformAdapter } from "../bindings/index.js";

import {
  useOpenkkStandingNotice,
  type OpenkkStandingNotice,
} from "../shared/notices/notices.js";

export type LegacyNoticeUntilSeenPlace = {
  name: string;
  seenStorageKey: string;
};

export type LegacyNoticeUntilSeen = {
  tone: OpenkkStandingNotice["tone"];
  message: string;
  valueOnceSeen: string;
  isSeen: (seenValue: string | null) => boolean;
};

export function legacyNoticeKeyUntilSeen(
  name: string,
  seenValue: string | null,
): string {
  return `${name}:${seenValue ?? ""}`;
}

export function useLegacyNoticeUntilSeen(
  place: LegacyNoticeUntilSeenPlace,
  notice: LegacyNoticeUntilSeen | null,
): void {
  const { storage } = usePlatformAdapter();
  const [seenValue, setSeenValue] = useState(() =>
    storage.getItem(place.seenStorageKey),
  );
  useOpenkkStandingNotice(
    legacyNoticeKeyUntilSeen(place.name, seenValue),
    notice != null && !notice.isSeen(seenValue)
      ? {
          tone: notice.tone,
          message: notice.message,
          action: null,
          closable: true,
          onClose: () => {
            storage.setItem(place.seenStorageKey, notice.valueOnceSeen);
            setSeenValue(notice.valueOnceSeen);
          },
        }
      : null,
  );
}
