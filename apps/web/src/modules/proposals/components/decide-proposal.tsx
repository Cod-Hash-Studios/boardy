import { ApiRequestError } from "@app/data/api-client";
import { useAddProjectRule, useProject } from "@app/data/modules/projects/hooks";
import { useDecideProposal } from "@app/data/modules/proposals/hooks";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import { cn } from "@/lib/utils";

/**
 * PRP-10: a proposal kept or discarded, and what takes it back. One whose screen was written since
 * is refused first (`over`), then kept over it when asked again.
 */
export function useDecision({
  projectId,
  onDecided,
}: {
  projectId: string;
  onDecided: () => void;
}) {
  const t = useTranslations("proposals.decide");
  const decide = useDecideProposal();
  const reopen = useDecideProposal();
  const rule = useAddProjectRule();
  // A guest of the board alone reaches no rule of its project.
  const mayRule = useProject(projectId).data?.myAccess === "edit";
  const say = useOutcome();
  /** The one refused, by its id: another is asked about in its turn. */
  const [refused, setRefused] = useState<string | null>(null);
  const over = (proposal: ProposalDTO | null) => proposal !== null && proposal.id === refused;

  const settle = async (
    proposal: ProposalDTO,
    state: "kept" | "discarded",
    why: { reason: string; asRule: boolean },
  ) => {
    const reason = why.reason.trim();
    const decided = await say(
      decide.mutateAsync({
        id: proposal.id,
        revision: proposal.revision,
        input: { state, reason, overwrite: state === "kept" && over(proposal) },
      }),
      {
        handled: (error) => {
          const written = error instanceof ApiRequestError && error.code === "CONFLICT";
          if (written) setRefused(proposal.id);
          return written;
        },
      },
    );
    if (!decided) return;
    const { id, revision, letter } = decided.value;
    toast.success(t(state, { letter }), {
      action: {
        label: t("undo"),
        onClick: () => void say(reopen.mutateAsync({ id, revision, input: { state: "open" } })),
      },
    });
    if (why.asRule && reason)
      await say(rule.mutateAsync({ id: projectId, rule: reason }), { done: t("ruled") });
    onDecided();
  };
  return { settle, over, mayRule, pending: decide.isPending || rule.isPending };
}

export const NO_REASON = { reason: "", asRule: false };

/** Why, if they wish, and a rule of the project made of it (PRP-14). */
export function Why({
  value: { reason, asRule },
  mayRule,
  onChange,
}: {
  value: typeof NO_REASON;
  mayRule: boolean;
  onChange: (why: typeof NO_REASON) => void;
}) {
  const t = useTranslations("proposals.decide");
  const field = useId();
  const said = reason.trim() !== "";
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor={field}>{t("why")}</Label>
        <Textarea
          id={field}
          rows={2}
          value={reason}
          maxLength={PROPOSAL_LIMITS.reason}
          placeholder={t("optional")}
          onChange={(event) => onChange({ reason: event.target.value, asRule })}
        />
      </div>
      {/* Always there: come as they write, it would stand where « Garder » was, under their press. */}
      {mayRule ? (
        <Label className={cn("items-start gap-2 type-body", !said && "text-muted-foreground")}>
          <Checkbox
            className="mt-1"
            disabled={!said}
            checked={said && asRule}
            onCheckedChange={(next) => onChange({ reason, asRule: next === true })}
          />
          {t("rule")}
        </Label>
      ) : null}
    </>
  );
}

/** PRP-14: why a person keeps a proposal or discards it, if they wish, and a rule made of it. */
export function DecideProposal({
  proposal,
  keepOnly = false,
  ...props
}: {
  proposal: ProposalDTO;
  /** Reached by asking to keep it: discarding is no answer there. */
  keepOnly?: boolean;
  projectId: string;
  onDecided: () => void;
}) {
  const t = useTranslations("proposals.decide");
  const { settle, mayRule, pending, ...decision } = useDecision(props);
  const over = decision.over(proposal);
  const [why, setWhy] = useState(NO_REASON);

  return (
    <div className="flex flex-col gap-3">
      <Why value={why} mayRule={mayRule} onChange={setWhy} />
      {over ? (
        <p role="alert" className="type-caption text-warning-text">
          {t("written")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" pending={pending} onClick={() => void settle(proposal, "kept", why)}>
          {t(over ? "keepAnyway" : "keep")}
        </Button>
        {keepOnly ? null : (
          <Button
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() => void settle(proposal, "discarded", why)}
          >
            {t("discard")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** What the press says it does, by the proposal's state: one open was written again once kept. */
const TAKES_BACK = {
  kept: { label: "undo", named: "undoNamed" },
  discarded: { label: "reopen", named: "reopenNamed" },
  open: { label: "putBack", named: "putBackNamed" },
} as const;

/** PRP-11: a decision taken back; one kept no more gives its screens back what they were. */
export function ReopenProposal({ proposal }: { proposal: ProposalDTO }) {
  const t = useTranslations("proposals.decide");
  const reopen = useDecideProposal();
  const say = useOutcome();
  const { id, revision, letter, name } = proposal;
  const { label, named } = TAKES_BACK[proposal.state];
  return (
    <Button
      variant="secondary"
      size="sm"
      pending={reopen.isPending}
      aria-label={t(named, { letter, name })}
      onClick={() => void say(reopen.mutateAsync({ id, revision, input: { state: "open" } }))}
    >
      {t(label)}
    </Button>
  );
}
