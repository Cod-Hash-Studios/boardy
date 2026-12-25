"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import { useDocumentNonce } from "@/components/ui/csp";

/**
 * The theme script must run when server-rendered. A not-found boundary renders it on the client,
 * where React 19 warns about any executable `<script>`, so there it is an inert `text/plain` block.
 */
const SCRIPT_PROPS = { type: typeof window === "undefined" ? "text/javascript" : "text/plain" };

/**
 * Light / dark / system, light until the person chooses (the owner's default, 2026-12-08),
 * persisted in localStorage by next-themes and applied
 * as the `dark` class on `<html>` (Tailwind `@custom-variant dark`).
 * `disableTransitionOnChange` avoids a flash of animated colours on toggle.
 * The inline script carries the CSP nonce of the request, and the style
 * that pauses the transitions the document's (`useDocumentNonce()`): after a
 * client navigation the layout's nonce is a new request's.
 */
export function ThemeProvider({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="light"
      enableSystem
      disableTransitionOnChange
      nonce={useDocumentNonce(nonce)}
      scriptProps={SCRIPT_PROPS}
    >
      {children}
    </NextThemesProvider>
  );
}
