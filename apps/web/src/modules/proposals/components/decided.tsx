import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { useTranslations } from "next-intl";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { cn } from "@/lib/utils";
import { ReopenProposal } from "./decide-proposal";

/** One decided of: why, by whom, and what takes the decision back; `large` where it has a page to itself. */
export function Decided({
  proposal,
  mayDecide,
  large = false,
}: {
  proposal: ProposalDTO;
  mayDecide: boolean;
  large?: boolean;
}) {
  const t = useTranslations("proposals.board");
  const { ago } = useRelativeTime();
  const { decision } = proposal;
  if (!decision) return null;
  const { name, agent } = decision.by;
  const who = name ?? t("gone");
  return (
    <div className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn("wrap-anywhere", large ? "type-heading" : "type-body-strong")}>
          {t("named", { letter: proposal.letter, name: proposal.name })}
        </p>
        {decision.reason ? (
          <p className={cn("wrap-anywhere", large ? "type-body" : "type-caption")}>
            {decision.reason}
          </p>
        ) : null}
        {/* What the agent says it was told: whether they did, only the person can tell. */}
        {decision.said ? (
          <p className="type-caption wrap-anywhere">{t("said", { words: decision.said })}</p>
        ) : null}
        <p className="type-caption text-muted-foreground">
          {t(proposal.state === "kept" ? "keptBy" : "discardedBy", {
            who: agent ? t("through", { who, agent }) : who,
            when: unbroken(ago(decision.at)),
          })}
        </p>
        <Opinions proposal={proposal} />
      </div>
      {mayDecide ? <ReopenProposal proposal={proposal} /> : null}
    </div>
  );
}

/** A moment, never cut at a line's end: « il y a 10 secondes » goes under its author whole. */
export const unbroken = (words: string) => words.replaceAll(" ", "\u00a0");

/** PRP-20: the clients who prefer it, by name: what they said, and whether it changed since. */
export function Opinions({ proposal }: { proposal: ProposalDTO }) {
  const t = useTranslations("proposals.board");
  if (proposal.opinions.length === 0) return null;
  return (
    <ul aria-label={t("opinions")} className="flex flex-col gap-1">
      {proposal.opinions.map(({ name, words, stale, at }) => (
        <li key={`${name} ${at}`} className="type-caption wrap-anywhere">
          {words ? t("preferred", { name, words }) : t("preferredOnly", { name })}
          {stale ? <span className="block text-warning-text">{t("preferredBefore")}</span> : null}
        </li>
      ))}
    </ul>
  );
}
