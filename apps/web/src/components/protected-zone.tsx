"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useOncePer } from "@/hooks/use-once-per";
import { useRouter } from "@/i18n/navigation";
import { registerUnauthorizedHandler } from "@/lib/api/client";
import { clearClientState, currentSession, renewSession } from "@/lib/auth/client";
import { sessionIsGone } from "@/lib/auth/errors";

/**
 * Mounted by the `(app)` layout only, so public pages never bounce an anonymous visitor.
 * A confirmed 401 wipes the client state, as at sign-out, and redirects to login with the path to return to.
 * Once per page load it also renews the session cookie when the rolling refresh is due.
 */
export function ProtectedZone() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const redirecting = useRef(false);

  useEffect(() => {
    return registerUnauthorizedHandler(async () => {
      if (redirecting.current) return;
      redirecting.current = true;
      // A 401 does not prove the session is gone: a replaced cookie gets one, and Better Auth's
      // plugin routes answer one on a database fault (`getSessionFromCtx`). `getSession` tells
      // them apart, returning null only when there is no session. One extra trip, on errors only.
      if (!sessionIsGone(await currentSession())) {
        redirecting.current = false;
        return;
      }
      void clearClientState(queryClient);
      // The full localized path, so login can send the user straight back.
      const next = window.location.pathname + window.location.search;
      router.replace({ pathname: "/login", query: { next } });
    });
  }, [queryClient, router]);

  useOncePer(true, () => void renewSession());

  return null;
}
