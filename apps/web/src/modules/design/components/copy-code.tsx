"use client";

import { Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { useFailure } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

/** Copies some code, and says so. */
export function CopyCode({
  code,
  ...button
}: { code: string } & Pick<ComponentProps<typeof Button>, "size" | "variant">) {
  const t = useTranslations("design.copy");
  const failed = useFailure();
  return (
    <Button
      {...button}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          toast.success(t("copied"));
        } catch {
          failed(t("copyFailed"));
        }
      }}
    >
      <Copy aria-hidden />
      {t("copy")}
    </Button>
  );
}
