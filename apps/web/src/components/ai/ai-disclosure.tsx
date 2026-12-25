"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAiDisclosure } from "@/stores/ai-disclosure";

/** The AI Act article 50 first-use notice, shown once per person on this browser before `children`. */
export function AiDisclosure({ children }: { children: ReactNode }) {
  const t = useTranslations("common.ai.disclosure");
  // The `(app)` layout seeded the profile, so read it without fetching.
  const { data: me } = useMe({ enabled: false });
  const acknowledged = useAiDisclosure(
    (state) => me !== undefined && state.acknowledged.includes(me.id),
  );
  const acknowledge = useAiDisclosure((state) => state.acknowledge);
  if (acknowledged) return children;
  return (
    <Alert variant="info">
      <SparklesIcon aria-hidden />
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-(--spacing-field)">
        {t("description")}
        <Button type="button" variant="outline" size="sm" onClick={() => me && acknowledge(me.id)}>
          {t("acknowledge")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
