"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { Button } from "@/components/ui/button";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";
import { useRequestAccountDeletion } from "../hooks";

/** Deletion needs the emailed link, so a stolen session alone cannot delete the account. */
export function DeleteAccountButton() {
  const t = useTranslations("account");
  const say = useOutcome();
  const locale = useAppLocale();
  const request = useRequestAccountDeletion();
  const [pending, startTransition] = useTransition();

  function handleConfirm() {
    startTransition(async () => {
      // The sign-in says it is done: the landing is the brand's own page, which shows no notice of the app's.
      const callbackURL = `${window.location.origin}${getPathname({ href: "/login", locale })}?flash=deleted`;
      await say(request.mutateAsync(callbackURL), { done: t("deleteEmailSent") });
    });
  }

  return (
    <ConfirmAction
      title={t("deleteTitle")}
      description={t("deleteWarning")}
      confirmLabel={t("deleteConfirm")}
      destructive
      onConfirm={handleConfirm}
      trigger={
        <Button variant="destructive" pending={pending} className="self-start">
          {t("deleteAccount")}
        </Button>
      }
    />
  );
}
