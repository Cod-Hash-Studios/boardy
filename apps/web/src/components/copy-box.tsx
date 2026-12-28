"use client";

import { useTranslations } from "next-intl";
import { useFailure } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/**
 * A command or a secret on the dark strip the artboard draws, its "Copy" at the end.
 */
export function CopyBox({
  label,
  value,
  className,
}: {
  label: string;
  value: string;
  className?: string;
}) {
  const t = useTranslations("common.copyBox");
  const failed = useFailure();
  return (
    <div
      className={cn(
        "flex min-h-11 items-center gap-2 rounded-control bg-primary py-2 pr-2 pl-3 text-primary-foreground",
        className,
      )}
    >
      <code className="min-w-0 flex-1 type-code wrap-anywhere">{value}</code>
      <Button
        size="sm"
        aria-label={t("what", { what: label })}
        className="shrink-0 bg-primary-hover hover:bg-primary-foreground/20"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success(t("copied"));
          } catch {
            failed(t("failed"));
          }
        }}
      >
        {t("copy")}
      </Button>
    </div>
  );
}
