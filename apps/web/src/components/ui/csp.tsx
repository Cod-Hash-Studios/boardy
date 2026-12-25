"use client";

import { CSPProvider } from "@base-ui/react/csp-provider";
import type * as React from "react";
import { useState } from "react";

/**
 * The nonce the document's policy was sent with. The root layout hands its
 * request's nonce down, and a client navigation renders the layout again
 * from a new request, whose nonce the document's policy, sent with its first
 * load, does not know: a `<style>` injected after it under the new nonce is
 * refused. So the browser reads it once from a script Next wrote under the
 * first, and the server keeps its own (React keeps `nonce` off the DOM's
 * attribute, readable as the element's property alone).
 */
export function useDocumentNonce(server: string | undefined): string | undefined {
  const [nonce] = useState(() => {
    if (typeof document === "undefined") return server;
    const script = document.querySelector<HTMLScriptElement>("script[nonce]");
    return script?.nonce || server;
  });
  return nonce;
}

/**
 * The document's nonce handed to Base UI, which writes it on every `<style>`
 * and `<script>` element its primitives inject, so they stand under the
 * policy (`lib/csp.ts`). The root layout renders this once, around the page.
 */
export function PrimitivesProvider({
  nonce,
  children,
}: {
  nonce: string | undefined;
  children: React.ReactNode;
}) {
  return <CSPProvider nonce={useDocumentNonce(nonce)}>{children}</CSPProvider>;
}
