"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { publicEnv } from "@/config/env.public";
import { useAppOpening } from "@/hooks/use-app-opening";
import { useOncePer } from "@/hooks/use-once-per";
import { type Arrival, handOffOf } from "@/lib/desktop-hand-off";
import { useDesktopApp } from "@/stores/desktop-app";

/** The document's arrival is its first page's: one reached later was not opened from elsewhere. */
let arrived = false;

function arrivalAt(path: string | undefined): Arrival {
  const first = !arrived;
  arrived = true;
  const { origin, pathname, search, hash } = window.location;
  const [entry] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const loaded = first && entry && new URL(entry.name).pathname === pathname;
  // Read here: the sign-in page has no `StoreHydration`, and elsewhere it may come after.
  void useDesktopApp.persist?.rehydrate();
  return {
    opens: useDesktopApp.getState().opens,
    path: path ?? pathname + search + hash,
    navigation: loaded ? entry.type : null,
    origin,
    referrer: document.referrer,
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints,
    framed: window.self !== window.top,
  };
}

/**
 * Hands the page a person has just opened to the desktop app, in a browser that knows it
 * (`docs/desktop.md`, "Links"), and says so. The tab closes once the app surely has it
 * (`useAppOpening()`); until then the page stays as it is beneath.
 */
export function DesktopHandOff({
  path,
  arrive = arrivalAt,
  leave = (address) => window.location.assign(address),
}: {
  /** The page to open when it is not the one shown: where a sign-in leads. */
  path?: string;
  /** The browser's own unless a test's, as `leave`. */
  arrive?: (path: string | undefined) => Arrival;
  leave?: (address: string) => void;
}) {
  const t = useTranslations("common.desktopApp");
  const titleId = useId();
  const [handed, setHanded] = useState(false);
  const { state, call, stay } = useAppOpening();
  // The app opens once, though `<StrictMode>` runs an effect twice.
  useOncePer("arrival", () => {
    const link = handOffOf(arrive(path));
    if (!link) return;
    setHanded(true);
    call();
    leave(link);
  });
  if (!handed) return null;
  return (
    <section
      aria-labelledby={titleId}
      // Above a board's own bar, which stays in reach.
      className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-4"
    >
      <div className="overlay-surface pointer-events-auto flex flex-wrap items-center gap-2 rounded-surface p-2 ps-4">
        <p id={titleId} className="type-body-strong me-2">
          {state ? t("closeTab") : t("opened", { app: publicEnv.appName })}
        </p>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            stay();
            setHanded(false);
          }}
        >
          {t("stay")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            stay();
            useDesktopApp.getState().setOpens(false);
            setHanded(false);
          }}
        >
          {t("never")}
        </Button>
      </div>
    </section>
  );
}
