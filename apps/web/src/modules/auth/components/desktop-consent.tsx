"use client";

import { useMe } from "@app/data/modules/users/hooks";
import type { DesktopRequest } from "@app/types/modules/auth/desktop";
import { Unplug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Logo } from "@/components/logo";
import { NothingToShow } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { useAppOpening } from "@/hooks/use-app-opening";
import { useOutcome } from "@/hooks/use-outcome";
import { authorizeDesktop } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";
import { useDesktopApp } from "@/stores/desktop-app";

/**
 * The desktop app asks to be signed in (docs/desktop.md). It takes a press: any program of the
 * machine can open this page, and only the person knows whether they asked.
 */
export function DesktopConsent({
  request,
  leave = (address) => window.location.assign(address),
}: {
  /** `null` for an address the app did not write. */
  request: DesktopRequest | null;
  /** The browser's own navigation unless a test's. */
  leave?: (address: string) => void;
}) {
  const t = useTranslations("auth.desktop");
  const say = useOutcome();
  const me = useMe();
  const [stage, setStage] = useState<"asked" | "sending" | "sent">("asked");
  const { state, call } = useAppOpening();
  if (!request)
    return (
      <NothingToShow
        icon={Unplug}
        title={t("invalid.title")}
        description={t("invalid.description")}
      />
    );
  const agree = async () => {
    setStage("sending");
    const agreed = await say(authorizeDesktop(request).then(unwrap));
    setStage(agreed ? "sent" : "asked");
    if (!agreed) return;
    // This browser now knows that the machine has the app.
    useDesktopApp.getState().found();
    call();
    leave(agreed.value.redirectTo);
  };
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      <Logo />
      <header className="flex flex-col gap-2">
        <h1 className="type-title">{t(stage === "sent" ? "sent.title" : "title")}</h1>
        <p className="type-body text-muted-foreground" role="status">
          {stage === "sent"
            ? t(state ? "sent.left" : "sent.description")
            : t.rich("description", {
                email: me.data?.email ?? "",
                // Whole on its line: an address is cut at each of its hyphens otherwise.
                account: (email) => (
                  <span className="inline-block max-w-full font-medium wrap-anywhere text-foreground">
                    {email}
                  </span>
                ),
              })}
        </p>
      </header>
      <Button
        pending={stage === "sending"}
        variant={stage === "sent" ? "ghost" : "default"}
        onClick={agree}
      >
        {t(stage === "sent" ? "sent.again" : "submit")}
      </Button>
    </div>
  );
}
