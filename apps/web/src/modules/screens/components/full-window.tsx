"use client";

import { useBounds } from "@app/data/modules/screens/hooks";
import { useOrganizationId } from "@app/data/modules/users/hooks";
import type { BoundsDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { CopyLink } from "@/components/copy-link";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { buttonVariants } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { cn } from "@/lib/utils";
import { useFullOrganization } from "@/stores/full-organization";

const GB = 1024 ** 3;

/** No screen fits any more, or not even one image of the largest size taken. */
const isFull = (bounds: BoundsDTO) =>
  !bounds.unbounded &&
  (bounds.screens >= bounds.limitScreens ||
    bounds.bytes + SCREEN_LIMITS.fileBytes > bounds.limitBytes);

/**
 * MEM-15: an organization that is full, said in a window with what it holds and whom to call for
 * more room (`stores/full-organization.ts` says when). Mounted once for the signed-in area. The
 * figures are read again as the tab is come back to, where a person returns from their agent.
 */
export function FullWindow({ mayRead }: { mayRead: boolean }) {
  const about = useFullOrganization((state) => state.about);
  const ready = useFullOrganization((state) => state.ready);
  const notice = useFullOrganization((state) => state.notice);
  const close = useFullOrganization((state) => state.close);
  const shown = useOrganizationId();
  // One a board was copied to is the person's own to write in, so to read.
  const enabled = mayRead || !!about?.organizationId;
  const { data: bounds, refetch } = useBounds({
    organizationId: about?.organizationId ?? undefined,
    enabled,
  });
  const found = ready && !about && bounds !== undefined && isFull(bounds);

  useEffect(() => {
    if (found && shown) notice(shown);
  }, [found, shown, notice]);
  // Refused, it holds more than what was last read here.
  useEffect(() => {
    if (about && enabled) void refetch();
  }, [about, enabled, refetch]);

  if (!bounds) return null;
  return <Said open={about !== null} bounds={bounds} onClose={close} />;
}

function Said({
  open,
  bounds,
  onClose,
}: {
  open: boolean;
  bounds: BoundsDTO;
  onClose: () => void;
}) {
  const t = useTranslations("screens.full");
  const format = useFormatter();
  const size = (bytes: number) => format.number(bytes / GB, { maximumFractionDigits: 1 });
  const { phone } = bounds;
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(next) => next || onClose()}
      title={t("title")}
      description={t("description", {
        screens: format.number(bounds.limitScreens),
        size: size(bounds.limitBytes),
      })}
    >
      <dl className="flex flex-col gap-4">
        <Held
          label={t("screens")}
          held={t("held", {
            held: format.number(bounds.screens),
            limit: format.number(bounds.limitScreens),
          })}
          share={bounds.screens / bounds.limitScreens}
        />
        <Held
          label={t("files")}
          held={t("heldSize", { held: size(bounds.bytes), limit: size(bounds.limitBytes) })}
          share={bounds.bytes / bounds.limitBytes}
        />
      </dl>
      <p className="type-body">{t(phone ? "contact" : "host")}</p>
      {phone ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <CopyLink
            value={phone}
            labels={{
              copy: t("copy"),
              copied: t("copied"),
              announced: t("copied"),
              refused: t("refused", { phone }),
            }}
          />
          <a href={`tel:${phone.replaceAll(" ", "")}`} className={buttonVariants()}>
            {t("call", { phone })}
          </a>
        </div>
      ) : null}
    </ResponsiveDialog>
  );
}

function Held({ label, held, share }: { label: string; held: string; share: number }) {
  const part = Math.min(1, Math.max(0, share));
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
      <dt className="type-body text-muted-foreground">{label}</dt>
      <dd className="type-body-strong tabular-nums">{held}</dd>
      <dd aria-hidden className="h-1.5 basis-full overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full",
            part >= 1 ? "bg-destructive" : "bg-foreground",
          )}
          style={{ width: `${part * 100}%` }}
        />
      </dd>
    </div>
  );
}
