"use client";

import { useTranslations } from "next-intl";
import { useFailure } from "@/components/page-banner";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { publicEnv } from "@/config/env.public";
import { cn } from "@/lib/utils";

/**
 * The command that links a folder to a board: the CLI has no origin of its own, so it names the
 * app's, where `/api/v1` is served. Never the secret, which the CLI asks for or reads from
 * `BOARDY_LIEN`. The CLI is not published: it runs from the
 * repository, so the command names a folder of its own outside it.
 */
export const linkCommand = (board: string) =>
  `node packages/cli/src/main.ts relier ${board} ~/boardy/${board} --api ${publicEnv.appUrl}`;

/** The connector's address (AGT-03): under the app's own origin, where `/api` is served. */
export const connectorAddress = () => `${publicEnv.appUrl}/api/mcp`;

/**
 * The command that adds the connector to Claude Code. Never the secret: the shell reads it from
 * `BOARDY_LIEN` as the command runs.
 */
export const connectorCommand = () =>
  `claude mcp add --transport http boardy ${connectorAddress()} --header "Authorization: Bearer $BOARDY_LIEN"`;

/**
 * A command or a secret on the dark strip the artboard draws, its "Copier" at the end.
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
  const t = useTranslations("agents");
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
        aria-label={t("copyWhat", { what: label })}
        className="shrink-0 bg-primary-hover hover:bg-primary-foreground/20"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success(t("copied"));
          } catch {
            failed(t("copyFailed"));
          }
        }}
      >
        {t("copy")}
      </Button>
    </div>
  );
}
