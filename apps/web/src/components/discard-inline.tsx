"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";

/**
 * « Discard your changes? » asked inside the dialog that holds them, never in
 * a second dialog stacked over it (`ResponsiveDialog`). It rises at the
 * dialog's foot, held there as the form scrolls, and takes the focus on
 * « keep editing », the default; Escape answers it the same way.
 */
export function DiscardInline({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("common.unsaved");
  const title = useId();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);
  return (
    <fieldset
      aria-labelledby={title}
      aria-describedby={`${title}-why`}
      className="sticky bottom-0 z-10 flex min-w-0 animate-in flex-col gap-3 rounded-surface bg-muted p-4 duration-(--duration-base) ease-out fade-in-0 slide-in-from-bottom-2"
    >
      <div className="flex flex-col gap-1">
        <p id={title} className="type-body-strong">
          {t("title")}
        </p>
        <p id={`${title}-why`} className="type-caption text-muted-foreground">
          {t("description")}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={keep} variant="ghost" size="sm" onClick={onKeep}>
          {t("keep")}
        </Button>
        <Button variant="destructive" size="sm" onClick={onDiscard}>
          {t("discard")}
        </Button>
      </div>
    </fieldset>
  );
}
