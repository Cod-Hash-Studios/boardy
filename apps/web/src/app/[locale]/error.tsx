"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { DeadEnd } from "@/components/dead-end";
import { ErrorTitle } from "@/components/error-title";
import { Button } from "@/components/ui/button";
import { reportError } from "@/lib/observability";

/** Calls `retry`, not `reset`, which would rerender the failed server payload. */
export default function LocaleError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations("common");

  useEffect(() => {
    reportError("locale boundary caught a render error", error, {
      where: "[locale]",
      digest: error.digest,
    });
  }, [error]);

  return (
    <main>
      <ErrorTitle />
      <DeadEnd
        title={t("error")}
        description={
          error.digest ? t("errorReference", { digest: error.digest }) : t("errorDescription")
        }
      >
        <Button onClick={retry}>{t("retry")}</Button>
      </DeadEnd>
    </main>
  );
}
