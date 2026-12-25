"use client";

import { DEFAULT_LOCALE, LOCALES, type Locale } from "@app/types";
import { useEffect } from "react";
import { HydrationMark } from "@/components/hydration-mark";
import { reportError } from "@/lib/observability";

/**
 * Catches errors above the locale layout, so it renders its own `<html>` with no translation provider.
 * The copy follows the locale in the address. `retry` refreshes the route, where `reset` would rerender the failed payload.
 */
const COPY: Record<Locale, { title: string; hint: string; retry: string }> = {
  fr: { title: "Une erreur est survenue", hint: "Référence : {digest}", retry: "Réessayer" },
  en: { title: "Something went wrong", hint: "Reference: {digest}", retry: "Retry" },
};

function pickLocale(): Locale {
  const segment = typeof window === "undefined" ? "" : window.location.pathname.split("/")[1];
  return LOCALES.find((locale) => locale === segment) ?? DEFAULT_LOCALE;
}

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    reportError("global boundary caught a render error", error, {
      where: "global",
      digest: error.digest,
    });
  }, [error]);

  const locale = pickLocale();
  const copy = COPY[locale];

  return (
    <html lang={locale}>
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          padding: "2rem",
          display: "flex",
          minHeight: "100vh",
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        <HydrationMark />
        <h1 style={{ margin: 0, fontSize: "2rem", fontWeight: 600 }}>{copy.title}</h1>
        {error.digest && (
          <p style={{ margin: 0, opacity: 0.7 }}>{copy.hint.replace("{digest}", error.digest)}</p>
        )}
        <button
          type="button"
          onClick={retry}
          style={{
            padding: "0.5rem 1rem",
            borderRadius: "0.5rem",
            background: "color-mix(in srgb, currentColor 12%, transparent)",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          {copy.retry}
        </button>
      </body>
    </html>
  );
}
