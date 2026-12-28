"use client";

import { DESKTOP_SCHEME, desktopOpenAddress } from "@app/types/modules/auth/desktop-links";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useAppOpening } from "@/hooks/use-app-opening";
import { getPathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import type { System } from "../lib/system";
import { SystemMark } from "./system-mark";

export interface Packages {
  arm64: string;
  x64: string;
}

/**
 * The app, for who is in a browser (STA-10 to STA-12): a Mac is offered it first, then the way to
 * open it here once it is fetched; any other machine is offered the browser's way first.
 */
export function AppStep({
  system: drawnFor,
  packages,
  preview,
  hosted,
  onBrowser,
}: {
  system: System;
  packages: Packages;
  /** The app's own next page, as it will open. */
  preview: ReactNode;
  /** The browser's way is an agent plugged in here (HST-04), before the connector. */
  hosted: boolean;
  onBrowser: () => void;
}) {
  const t = useTranslations("start.app");
  const locale = useAppLocale();
  const [fetched, setFetched] = useState(false);
  const [system, setSystem] = useState(drawnFor);
  // An iPad says that it is a Mac, whose screens take no touch.
  useEffect(() => {
    if (drawnFor === "mac" && navigator.maxTouchPoints > 1) setSystem("phone");
  }, [drawnFor]);
  const mac = system === "mac";
  const { state: opening, call } = useAppOpening();
  const open =
    desktopOpenAddress(getPathname({ href: "/start", locale })) ?? `${DESKTOP_SCHEME}://`;
  const action = cn(buttonVariants(), "scene-action");
  const quiet =
    "scene-quiet rounded-control underline focus-visible:focus-ring focus-visible:ring-ring";
  return (
    <>
      <section className="offer">
        <h1 className="scene-title" tabIndex={-1}>
          {t(fetched ? "fetchedTitle" : mac ? "macTitle" : "otherTitle")}
        </h1>
        <p className="scene-said mt-5 max-w-md">
          {t(
            opening
              ? "openedNote"
              : fetched
                ? "fetchedNote"
                : mac
                  ? "macNote"
                  : hosted
                    ? "hostedNote"
                    : "otherNote",
          )}
        </p>
        {fetched ? (
          <>
            <a href={open} className={cn(action, "mt-9")} onClick={call}>
              {t("open")}
            </a>
            <button type="button" className={cn(quiet, "mt-4")} onClick={() => setFetched(false)}>
              {t("again")}
            </button>
          </>
        ) : mac ? (
          <>
            <a
              href={packages.arm64}
              download
              className={cn(action, "mt-9")}
              onClick={() => setFetched(true)}
            >
              <SystemMark name="mac" />
              {t("download")}
            </a>
            <p className="mt-4 flex flex-wrap gap-x-2 text-muted-foreground">
              {t("silicon")}
              <a href={packages.x64} download className={quiet} onClick={() => setFetched(true)}>
                {t("intel")}
              </a>
            </p>
          </>
        ) : (
          <Button className="scene-action mt-9" onClick={onBrowser}>
            {t(hosted ? "plug" : "link")}
          </Button>
        )}
        {!fetched && (
          <p className="offer-systems mt-11">
            {!mac && (
              <span>
                <SystemMark name="mac" className="size-5" />
                {t("onMac")}
              </span>
            )}
            <span>
              <SystemMark name="windows" className="size-5" />
              {t("windows")}
            </span>
            <span>
              <SystemMark name="linux" className="size-5" />
              {t("linux")}
            </span>
          </p>
        )}
      </section>
      {mac && (
        <button type="button" className={cn(quiet, "mt-auto self-start")} onClick={onBrowser}>
          {t(hosted ? "stay" : "browser")}
        </button>
      )}
      <div aria-hidden="true" inert className="offer-window">
        {preview}
      </div>
    </>
  );
}
