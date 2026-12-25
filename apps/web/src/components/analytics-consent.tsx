"use client";

import type { ConsentChoice } from "@app/types";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useOncePer } from "@/hooks/use-once-per";
import { usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import {
  countView,
  currentConsent,
  decideConsent,
  setPage,
  startAnalytics,
  trackPageView,
} from "@/lib/analytics/door";

/** The route pattern (`/invoices/[id]`), so no raw path with ids reaches analytics. */
function patternOf(pathname: string): string {
  return Object.hasOwn(routing.pathnames, pathname) ? pathname : "/[unknown]";
}

/**
 * The analytics consent banner and its settings button, plus each page's view.
 * Refusing weighs the same as accepting: two buttons of one weight.
 * The product's own statistics (`countView()`) need no key. Without a vendor key nothing is asked.
 */
export function AnalyticsConsent({ analyticsKey }: { analyticsKey: string | undefined }) {
  const t = useTranslations("common.consent");
  const pathname = usePathname();
  const [asking, setAsking] = useState(false);
  const titleId = useId();

  // A page's view counts once, though `<StrictMode>` runs an effect twice.
  useOncePer(pathname, (pathname) => {
    const pattern = patternOf(pathname);
    setPage({ origin: window.location.origin, pattern });
    trackPageView();
    countView(pattern);
  });

  useOncePer(analyticsKey, (analyticsKey) => {
    if (!analyticsKey) return;
    const consent = currentConsent();
    if (!consent) setAsking(true);
    else if (consent.choice === "granted") void startAnalytics(analyticsKey).then(trackPageView);
  });

  if (!analyticsKey) return null;

  const decide = async (choice: ConsentChoice) => {
    setAsking(false);
    const before = currentConsent()?.choice;
    await decideConsent(choice, analyticsKey);
    if (choice === "granted") {
      trackPageView();
      // Count the landing's view again on a first acceptance, for audiences that require consent.
      if (before !== "granted") countView(patternOf(pathname));
    }
  };

  return (
    <>
      <Button type="button" variant="link" size="sm" onClick={() => setAsking(true)}>
        {t("settings")}
      </Button>
      {asking && (
        <section
          aria-labelledby={titleId}
          className="fixed inset-x-0 bottom-0 z-50 flex justify-center p-4"
        >
          <div className="overlay-surface flex max-w-xl flex-col gap-3 rounded-surface p-4">
            <p id={titleId} className="type-body-strong">
              {t("title")}
            </p>
            <p className="type-body text-muted-foreground">{t("description")}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void decide("denied")}>
                {t("refuse")}
              </Button>
              <Button type="button" variant="outline" onClick={() => void decide("granted")}>
                {t("accept")}
              </Button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
