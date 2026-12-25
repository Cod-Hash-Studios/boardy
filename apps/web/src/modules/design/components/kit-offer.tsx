"use client";

import { useDesignTokens, useStartKit } from "@app/data/modules/design/hooks";
import { DESIGN_KITS, type DesignKit } from "@app/types/modules/design/enums";
import { KIT_LOOKS, type KitLook } from "@app/types/modules/design/kits";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toast } from "@/components/ui/toast";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { cn } from "@/lib/utils";

/** Where a kit goes, and what follows. */
export interface KitPlace {
  /** The page open, where its screens land. */
  pageId: string;
  /** Its screens are written, at these paths. */
  onStarted: (screens: readonly string[]) => void;
}

/**
 * The way to start a board from a kit, for who may write its project's sheet too (DSG-21). Shown
 * where nothing is yet, it leaves with that emptiness, its dialog too: the outcome is a toast's.
 */
export function KitOffer({
  boardId,
  beside = false,
  ...place
}: KitPlace & {
  boardId: string;
  /** It stands beside a first act of its own. */
  beside?: boolean;
}) {
  const t = useTranslations("design.kits");
  const { data: sheet } = useDesignTokens(boardId);
  const [open, setOpen] = useState(false);
  if (!sheet?.editable) return null;
  return (
    <>
      <Button size="sm" variant={beside ? "secondary" : "default"} onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      <KitDialog
        boardId={boardId}
        {...place}
        hasTokens={sheet.tokens.length > 0}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** The design systems a board may start from, one of them put on the page open. */
function KitDialog({
  boardId,
  pageId,
  hasTokens,
  open,
  onOpenChange,
  onStarted,
}: KitPlace & {
  boardId: string;
  /** The project has tokens of its own, which stay. */
  hasTokens: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("design.kits");
  const locale = useAppLocale();
  const start = useStartKit(boardId);
  const say = useOutcome("design.kits.errors");
  const [kit, setKit] = useState<DesignKit>(DESIGN_KITS[0]);
  const put = async () => {
    const made = await say(start.mutateAsync({ kit, locale, pageId }));
    onOpenChange(false);
    if (!made) return;
    const { components, screens, kept } = made.value;
    if (screens.length > 0) onStarted(screens);
    toast.success(
      t("done", { components: components.length, screens: screens.length, kept: kept.length }),
    );
  };
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t(hasTokens ? "descriptionBeside" : "description")}
      wide
    >
      <RadioGroup<DesignKit>
        aria-label={t("title")}
        value={kit}
        onValueChange={setKit}
        className="gap-4 sm:grid-cols-3"
      >
        {DESIGN_KITS.map((one) => (
          <Label
            key={one}
            className="flex cursor-pointer flex-col items-stretch gap-3 rounded-surface p-3 hover:bg-muted has-data-checked:bg-selected"
          >
            <KitSample look={KIT_LOOKS[one]} corner={CORNERS[one]} />
            <span className="flex items-center gap-2 type-body-strong">
              <RadioGroupItem
                value={one}
                aria-label={t(`names.${one}`)}
                aria-describedby={`kit-${one}`}
              />
              {t(`names.${one}`)}
            </span>
            <span id={`kit-${one}`} className="type-caption text-muted-foreground">
              {t(`about.${one}`)}
            </span>
          </Label>
        ))}
      </RadioGroup>
      <Button
        pending={start.isPending}
        onClick={() => void put()}
        className="self-end sm:justify-self-end"
      >
        {t("start")}
      </Button>
    </ResponsiveDialog>
  );
}

/** The app's corner nearest to a kit's own, at the size of its sample. */
const CORNERS: Record<DesignKit, string> = {
  plain: "rounded-control",
  paper: "rounded-item",
  bright: "rounded-full",
};

/** What a kit looks like, light and dark: its own colours and letters, never the app's. */
function KitSample({ look, corner }: { look: KitLook; corner: string }) {
  return (
    <span aria-hidden className="grid grid-cols-2 overflow-hidden rounded-control shadow-raised">
      {[look.light, look.dark].map((colors) => (
        <span
          key={colors.ground}
          className="flex min-w-0 flex-col items-start gap-3 p-3"
          style={{ backgroundColor: colors.ground, color: colors.ink }}
        >
          <span
            className="type-display"
            style={{
              fontFamily: `"${look.fonts.title}", ${look.fallback}`,
              fontWeight: look.titleWeight,
            }}
          >
            Aa
          </span>
          <span className={cn("h-4 w-full", corner)} style={{ backgroundColor: colors.accent }} />
          <span className="flex gap-1">
            {(["accent-soft", "good", "danger"] as const).map((name) => (
              <span
                key={name}
                className="size-3 rounded-full"
                style={{ backgroundColor: colors[name] }}
              />
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}
