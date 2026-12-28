"use client";

import { desktopOpenAddress } from "@app/types/modules/auth/desktop-links";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent } from "react";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { publicEnv } from "@/config/env.public";
import { useAppOpening } from "@/hooks/use-app-opening";
import { useOncePer } from "@/hooks/use-once-per";
import { mayOpenApp } from "@/lib/desktop-hand-off";

/** An app that starts comes in front within this; past it, none answered. */
const UNANSWERED_MS = 4000;

/**
 * What an agent's address opens (`docs/desktop.md`, "Links"): the page, in the app, with no press,
 * and a tab that closes. With no app to answer, on a phone, or by the person's choice, the page
 * itself, in this tab.
 */
export function OpenInApp({
  path,
  mayOpen = mayOpenApp,
  leave = (address) => window.location.assign(address),
  read = (page) => window.location.replace(page),
}: {
  /** The page of the product, the address less the word that opens it. */
  path: string;
  /** The browser's own unless a test's, as the next two. */
  mayOpen?: () => boolean;
  leave?: (address: string) => void;
  read?: (path: string) => void;
}) {
  const t = useTranslations("common.desktopApp");
  const { state, call } = useAppOpening();
  useOncePer(path, () => {
    const link = mayOpen() ? desktopOpenAddress(path) : null;
    if (!link) return read(path);
    call();
    leave(link);
  });
  const unanswered = useEffectEvent(() => {
    if (state === null && document.hasFocus()) read(path);
  });
  useEffect(() => {
    const timer = setTimeout(unanswered, UNANSWERED_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <main
      id="main"
      className="grid min-h-dvh place-items-center bg-backdrop px-(--spacing-page) text-center"
    >
      <div className="flex flex-col items-center gap-6">
        <Logo />
        <h1 className="type-title" role="status">
          {state ? t("closeTab") : t("opening", { app: publicEnv.appName })}
        </h1>
        <a href={path} className={buttonVariants({ variant: "secondary" })}>
          {t("browser")}
        </a>
      </div>
    </main>
  );
}
