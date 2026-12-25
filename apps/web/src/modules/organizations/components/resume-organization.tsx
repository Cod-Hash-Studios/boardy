"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Page } from "@/components/page";
import { QueryState } from "@/components/query-state";
import { Spinner } from "@/components/ui/spinner";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { useOrganizations, useSetActiveOrganization } from "../hooks";

/**
 * In place of the page while the session names no organization it is still in — one left, deleted,
 * or a removal from another's hand: the first the person holds is made active, and the page renders.
 * Every account holds one (the API gives one back to whoever is left with none).
 */
export function ResumeOrganization() {
  const t = useTranslations("organizations.resume");
  const query = useOrganizations();
  return (
    <Page>
      <QueryState query={query} line skeleton="h-6 w-48" error={t("error")}>
        {(organizations) =>
          organizations[0] ? (
            <Activate organizationId={organizations[0].id} />
          ) : (
            <p role="alert" className="text-destructive-text type-body">
              {t("error")}
            </p>
          )
        }
      </QueryState>
    </Page>
  );
}

function Activate({ organizationId }: { organizationId: string }) {
  const t = useTranslations("organizations.resume");
  const router = useRouter();
  const say = useOutcome();
  const setActive = useSetActiveOrganization();
  const asked = useRef(false);

  useEffect(() => {
    // Once: a refusal stays on the page's banner rather than asking again in a loop.
    if (asked.current) return;
    asked.current = true;
    void say(setActive.mutateAsync(organizationId)).then((done) => {
      if (done) router.refresh();
    });
  }, [organizationId, router, say, setActive]);

  return (
    <p role="status" className="flex items-center gap-2 text-muted-foreground type-body">
      <Spinner />
      {t("loading")}
    </p>
  );
}
