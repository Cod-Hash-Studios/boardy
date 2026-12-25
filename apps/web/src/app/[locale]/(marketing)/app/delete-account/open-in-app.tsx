"use client";

import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { useOncePer } from "@/hooks/use-once-per";
import { reportError } from "@/lib/observability";

// The token travels in the fragment, which no browser sends to a server.
function tokenOfFragment(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token && token.length > 0 ? token : null;
}

/**
 * Hands a deletion asked from the native app back to it, opened at once and also shown as a button
 * for a browser that blocks the redirect. The words come from the server, as the browser holds only `PUBLIC_DOMAINS`.
 */
export type OpenInAppWords = Record<
  "body" | "button" | "address" | "onThePhone" | "noToken" | "noApp",
  string
>;

export function OpenInApp({
  scheme,
  words,
  open = (url) => window.location.replace(url),
}: {
  scheme: string | null;
  words: OpenInAppWords;
  open?: (url: string) => void;
}) {
  const [link, setLink] = useState<string | null | undefined>(undefined);
  // The app opens once, though `<StrictMode>` runs an effect twice.
  useOncePer(scheme, (scheme) => {
    const token = tokenOfFragment(window.location.hash);
    const url =
      scheme && token ? `${scheme}://delete-account?token=${encodeURIComponent(token)}` : null;
    setLink(url);
    if (url) open(url);
    // Without the scheme the person's deletion is stranded, so the fault is reported.
    if (!scheme)
      reportError(
        "a deletion asked from the app reached a web without MOBILE_APP_SCHEME",
        new Error("MOBILE_APP_SCHEME is unset on the web"),
        { where: "app/delete-account" },
      );
  });

  if (link === undefined) return null;
  if (!scheme) return <p>{words.noApp}</p>;
  if (!link) return <p>{words.noToken}</p>;
  return (
    <div className="flex flex-col gap-(--spacing-stack)">
      <p>{words.body}</p>
      <a className={buttonVariants()} href={link}>
        {words.button}
      </a>
      <p>{words.onThePhone}</p>
      <p>{words.address}</p>
      <p className="type-code break-all">{link}</p>
    </div>
  );
}
