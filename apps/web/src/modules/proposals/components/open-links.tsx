import { useProposalLinks, useRevokeProposalLink } from "@app/data/modules/proposals/hooks";
import type { ProposalLinkDTO } from "@app/types/modules/proposals/dto";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/query-state";
import { RowsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { useRemovalFocus } from "@/hooks/use-removal-focus";
import { cn } from "@/lib/utils";

/** PRP-19: a board's links still open, each taken back in one press. */
export function OpenLinks({
  boardId,
  onRevoked,
}: {
  boardId: string;
  onRevoked: (id: string) => void;
}) {
  const t = useTranslations("proposals.links");
  const links = useProposalLinks(boardId);
  const removal = useRemovalFocus();
  return (
    <QueryState query={links} skeleton={<RowsSkeleton rows={2} />} error={t("loadError")}>
      {(all) => (
        <section
          aria-label={t("open")}
          {...removal}
          className={cn("flex flex-col gap-3", removal.className)}
        >
          {all.length > 0 ? (
            <>
              <h3 className="type-body-strong">{t("open")}</h3>
              <ul className="flex flex-col gap-3">
                {all.map((link) => (
                  <OpenLink key={link.id} link={link} onRevoked={() => onRevoked(link.id)} />
                ))}
              </ul>
            </>
          ) : null}
        </section>
      )}
    </QueryState>
  );
}

function OpenLink({ link, onRevoked }: { link: ProposalLinkDTO; onRevoked: () => void }) {
  const t = useTranslations("proposals.links");
  const format = useFormatter();
  const revoke = useRevokeProposalLink();
  const say = useOutcome();
  return (
    <li className="flex items-center gap-3">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-body wrap-anywhere">{link.name}</span>
        <span className="type-caption text-muted-foreground">
          {t("until", {
            date: format.dateTime(new Date(link.expiresAt), { day: "numeric", month: "long" }),
          })}
        </span>
      </span>
      <Button
        variant="ghost"
        size="sm"
        pending={revoke.isPending}
        aria-label={t("revokeNamed", { name: link.name })}
        onClick={() =>
          void say(revoke.mutateAsync(link.id), { done: t("revoked", { name: link.name }) }).then(
            (done) => done && onRevoked(),
          )
        }
      >
        {t("revoke")}
      </Button>
    </li>
  );
}
