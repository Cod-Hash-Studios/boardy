"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { useFailure } from "@/components/page-banner";
import { toast } from "@/components/ui/toast";
import { resetStores } from "@/stores/lifetime";

/** One-shot notices a redirect carries in the query string. `ends` resets the stores that outlive a session. */
const FLASHES = {
  deleted: { kind: "success", key: "accountDeleted", ends: "account" },
  emailChanged: { kind: "success", key: "emailChanged" },
} as const;

type FlashName = keyof typeof FLASHES;
type Flash = {
  kind: "success" | "error";
  key: (typeof FLASHES)[FlashName]["key"] | NoticeKey;
  ends?: "account";
};
type NoticeKey = "emailChangeConfirmed" | "emailChangeSignIn" | "emailChangeFailed";

/**
 * Both links of an address change return with `flash=emailChanged`. The API marks the first
 * `emailChange=confirmed`. A refused link gets `error=<code>`, `UNAUTHORIZED` when opened outside its account.
 */
function flashOf(params: URLSearchParams): Flash | null {
  const name = params.get("flash");
  // `Object.hasOwn`, not `in`: `?flash=constructor` is `in` every object.
  if (!name || !Object.hasOwn(FLASHES, name)) return null;
  if (name === "emailChanged") {
    const error = params.get("error");
    if (error === "UNAUTHORIZED") return { kind: "error", key: "emailChangeSignIn" };
    if (error) return { kind: "error", key: "emailChangeFailed" };
    if (params.get("emailChange") === "confirmed") {
      return { kind: "success", key: "emailChangeConfirmed" };
    }
  }
  return FLASHES[name as FlashName];
}

/**
 * Shows `?flash=<name>` once, then strips its parameters so a reload or shared link does not repeat it.
 * `history.replaceState` rather than `router.replace`: no server round trip, and the rest of the URL stays.
 */
export function FlashToast() {
  const t = useTranslations("common.flash");
  const params = useSearchParams();
  const shown = useRef(false);
  const fail = useFailure();

  useEffect(() => {
    const flash = flashOf(new URLSearchParams(params.toString()));
    if (!flash || shown.current) return;
    // Next tick: lets the Toaster finish mounting on a fresh page load. Latched once it ran, not
    // when scheduled: a cleanup before the tick (StrictMode's, or new `params`, `t` or `fail`)
    // cancels it, and the next run schedules it again.
    const id = setTimeout(() => {
      shown.current = true;
      if (flash.ends) resetStores(flash.ends);
      if (flash.kind === "error") fail(t(flash.key));
      else toast.success(t(flash.key));
      const url = new URL(window.location.href);
      for (const name of ["flash", "emailChange", "error"]) url.searchParams.delete(name);
      window.history.replaceState(window.history.state, "", url);
    }, 0);
    return () => clearTimeout(id);
  }, [params, t, fail]);

  return null;
}
