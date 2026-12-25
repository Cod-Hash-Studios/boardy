"use client";

import { useUnsubscribeFromEmail } from "@app/data/modules/notifications/hooks";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useOutcome } from "@/hooks/use-outcome";
import { Link } from "@/i18n/navigation";

/** A button, not an automatic call, so a link checker opening the page turns nothing off. */
export function UnsubscribeEmail({ token }: { token: string | null }) {
  const t = useTranslations("notifications.unsubscribe");
  const unsubscribe = useUnsubscribeFromEmail();
  const say = useOutcome("notifications.errors");
  const [done, setDone] = useState(false);

  async function onConfirm(value: string) {
    if ((await say(unsubscribe.mutateAsync(value), { done: t("done") })) !== null) setDone(true);
  }

  const [title, description] = !token
    ? [t("invalidTitle"), t("invalidDescription")]
    : done
      ? [t("doneTitle"), t("doneDescription")]
      : [t("title"), t("description")];

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardFooter className="flex-wrap gap-(--spacing-stack)">
        {token && !done && (
          <Button pending={unsubscribe.isPending} onClick={() => void onConfirm(token)}>
            {t("confirm")}
          </Button>
        )}
        <Link href="/settings/notifications" className={buttonVariants({ variant: "outline" })}>
          {t("preferences")}
        </Link>
      </CardFooter>
    </Card>
  );
}
