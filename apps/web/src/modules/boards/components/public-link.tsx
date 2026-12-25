"use client";

import { usePublicLink, useSetPublicLink } from "@app/data/modules/boards/hooks";
import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { CopyLink } from "@/components/copy-link";
import { Switch } from "@/components/ui/switch";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";

/**
 * A board's public link, in its share sheet (BRD-41): off for every board until who may share it
 * turns it on; on, anyone holding the address reads the board, signed out, and changes nothing.
 * Turned off, the address opens nothing ever again: turning it on anew makes another.
 */
export function PublicLink({ boardId }: { boardId: string }) {
  const t = useTranslations("boards.board.publicLink");
  const locale = useLocale();
  const link = usePublicLink(boardId);
  const set = useSetPublicLink();
  const say = useOutcome("boards.errors");
  const token = link.data?.token ?? null;
  const address = token
    ? `${window.location.origin}${getPathname({
        href: { pathname: "/shared/[token]", params: { token } },
        locale,
      })}`
    : null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-surface bg-muted p-4 dark:bg-card">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-control bg-background text-muted-foreground"
      >
        <Globe className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-body-strong">{t("title")}</span>
        <span className="type-caption text-muted-foreground">{t(token ? "on" : "off")}</span>
      </span>
      {address ? (
        <CopyLink
          value={address}
          labels={{
            copy: t("copy"),
            copied: t("copied"),
            announced: t("announced"),
            refused: t("refused"),
          }}
        />
      ) : null}
      <Switch
        aria-label={t("switch")}
        checked={token !== null}
        disabled={link.data === undefined || set.isPending}
        onCheckedChange={(enabled) => void say(set.mutateAsync({ id: boardId, enabled }))}
      />
    </div>
  );
}
