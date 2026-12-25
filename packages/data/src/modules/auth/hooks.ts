"use client";

import { TTL } from "../../cache";
import { useRead } from "../../hooks/read";
import { authKeys } from "./keys";
import { getPublicConfig } from "./service";

/** For the native sign-in screen; the web reads it on its server. A field an older API lacks reads as off. */
// @public: read by the template's native app, which Boardy removed.
export function usePublicConfig() {
  return useRead({
    queryKey: authKeys.config(),
    queryFn: ({ signal }) => getPublicConfig({ signal }),
    staleTime: TTL.REF,
  });
}
