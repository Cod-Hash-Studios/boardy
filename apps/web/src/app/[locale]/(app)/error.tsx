"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { DeadEnd } from "@/components/dead-end";
import { ErrorTitle } from "@/components/error-title";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { reportError } from "@/lib/observability";

/**
 * Sits below the `(app)` layout, so the header and navigation survive.
 * It calls `retry`, which refreshes the route. `reset` would rerender the same failed server payload.
 */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations("common");

  useEffect(() => {
    reportError("app boundary caught a render error", error, {
      where: "(app)",
      digest: error.digest,
    });
  }, [error]);

  return (
    <Page>
      <ErrorTitle />
      <DeadEnd
        shell
        title={t("error")}
        description={
          error.digest ? t("errorReference", { digest: error.digest }) : t("errorDescription")
        }
      >
        <Button onClick={retry}>{t("retry")}</Button>
      </DeadEnd>
    </Page>
  );
}
