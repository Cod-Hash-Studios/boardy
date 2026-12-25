"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { timeZoneCookie } from "@/i18n/time-zone";

/** Sends the browser's time zone in a cookie so both sides format dates alike. The first visit rerenders once. */
export function TimeZoneSync({ current }: { current: string }) {
  const router = useRouter();

  useEffect(() => {
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!browser || browser === current) return;
    // biome-ignore lint/suspicious/noDocumentCookie: not every supported browser has the Cookie Store API.
    document.cookie = timeZoneCookie(browser, window.location.protocol);
    router.refresh();
  }, [current, router]);

  return null;
}
