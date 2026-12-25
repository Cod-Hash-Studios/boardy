import { useCreateMix, useMix } from "@app/data/modules/proposals/hooks";
import type { ProposalDTO, ProposalMixDTO } from "@app/types/modules/proposals/dto";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { BoardColumns, BoardSide } from "@/components/board-page";
import { LiveRegion } from "@/components/live-region";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOutcome } from "@/hooks/use-outcome";
import type { Frame } from "./board-proposals";
import { NO_REASON, useDecision, Why } from "./decide-proposal";
import { Pages, widest } from "./pages";
import { CURRENT, currentPage, nameOf, type Place, type PlacedScreen } from "./places";

const LAYERS = ["mood", "layout", "content"] as const;
type Layer = (typeof LAYERS)[number];
/** A proposal's id for each layer, `CURRENT` for the screen's own, and one block or none. */
type Recipe = Record<Layer | "block", string>;

/** A page to begin with: the layout of one, the mood of another when it has one. */
function firstOf(open: readonly ProposalDTO[]): Recipe {
  const layout = open.find((one) => one.layers.layout);
  const having = (layer: Layer) => open.filter((one) => one.layers[layer]);
  const moods = having("mood");
  const mood = moods.find((one) => one !== layout) ?? moods[0];
  const content = layout?.layers.content ? layout : having("content")[0];
  return {
    mood: mood?.id ?? CURRENT,
    layout: layout?.id ?? CURRENT,
    content: content?.id ?? CURRENT,
    block: CURRENT,
  };
}

/**
 * PRP-18: the mood of one, the layout of another, the words of a third, or one block taken alone,
 * shown at once; kept, or made a proposal, it is one more behind the same place.
 */
export function MixProposals({
  boardId,
  projectId,
  place,
  open,
  frame,
  onMade,
  onDecided,
}: {
  boardId: string;
  projectId: string;
  place: Place;
  open: readonly ProposalDTO[];
  frame: Frame;
  onMade: () => void;
  onDecided: () => void;
}) {
  const t = useTranslations("proposals.mix");
  const decide = useTranslations("proposals.decide");
  const [recipe, setRecipe] = useState(() => firstOf(open));
  const [why, setWhy] = useState(NO_REASON);
  /** Written already and not kept yet: kept again, it is not written twice. */
  const [written, setWritten] = useState<ProposalDTO | null>(null);
  const create = useCreateMix();
  const say = useOutcome();
  const { settle, mayRule, pending, ...decision } = useDecision({ projectId, onDecided });
  const over = decision.over(written);

  // One decided of or deleted meanwhile is taken from no more.
  const ofOne = (value: string) => open.find((one) => value.startsWith(one.id));
  const taken = Object.entries(recipe).filter(([, value]) => ofOne(value));
  const asked = {
    ...(place.proposals[0]?.sectionId ? { section: place.key } : { screen: place.key }),
    ...Object.fromEntries(taken),
  };
  const mix = useMix(boardId, asked);
  const from = open.filter((one) => taken.some(([, value]) => ofOne(value) === one));

  const change = (part: keyof Recipe, value: string) => {
    // What is being written is what was asked for, and stays shown as such.
    if (create.isPending) return;
    setRecipe((before) => ({ ...before, [part]: value }));
    setWritten(null);
  };
  const make = async () => {
    const made = await say(
      create.mutateAsync({
        boardId,
        input: {
          ...asked,
          name: from
            .map((one) => one.letter)
            .join(" × ")
            .slice(0, PROPOSAL_LIMITS.name),
          revisions: Object.fromEntries(from.map((one) => [one.id, one.revision])),
        },
      }),
    );
    return made?.value ?? null;
  };

  const settings = (
    <BoardSide side="end" wide aria-label={t("title")}>
      <h3 className="type-body-strong">{t("title")}</h3>
      <div className="flex flex-col gap-3">
        {LAYERS.map((layer) => (
          <Row key={layer} label={t(layer)}>
            <ToggleGroup
              type="single"
              variant="segment"
              aria-label={t(layer)}
              value={ofOne(recipe[layer]) ? recipe[layer] : CURRENT}
              // One is always chosen: pressed again, it stays.
              onValueChange={(id) => id && change(layer, id)}
              className="min-w-0 overflow-x-auto"
            >
              <ToggleGroupItem value={CURRENT}>{t("current")}</ToggleGroupItem>
              {open.map((one) => {
                const name = nameOf(one);
                const without = !one.layers[layer];
                return (
                  <ToggleGroupItem
                    key={one.id}
                    value={one.id}
                    disabled={without}
                    aria-label={without ? t("none", { letter: name }) : name}
                    title={without ? t("none", { letter: one.letter }) : name}
                  >
                    {one.letter}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </Row>
        ))}
        <BlockRow
          blocks={mix.data?.blocks ?? []}
          open={open}
          value={ofOne(recipe.block) ? recipe.block : CURRENT}
          onPick={(block) => change("block", block)}
        />
      </div>
      <Lost screens={mix.data?.screens ?? []} />
      {from.length === 0 ? (
        <p className="type-body text-muted-foreground">{t("same")}</p>
      ) : (
        <>
          <Why value={why} mayRule={mayRule} onChange={setWhy} />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              pending={pending || create.isPending}
              onClick={async () => {
                const proposal = written ?? (await make());
                if (!proposal) return;
                setWritten(proposal);
                await settle(proposal, "kept", why);
              }}
            >
              {over ? decide("keepAnyway") : t("keep")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={pending || create.isPending || written !== null}
              onClick={async () => {
                const proposal = await make();
                if (!proposal) return;
                toast.success(t("made", { letter: proposal.letter }));
                onMade();
              }}
            >
              {t("create")}
            </Button>
          </div>
          {over ? (
            <p role="alert" className="type-caption text-warning-text">
              {decide("written")}
            </p>
          ) : null}
        </>
      )}
    </BoardSide>
  );
  return (
    <BoardColumns end={settings}>
      <section aria-label={t("page")}>
        <QueryState
          query={mix}
          skeleton={<Skeleton className="aspect-video w-full rounded-surface" label={t("page")} />}
          error={t("loadError")}
        >
          {({ screens }) => (
            <div className="mx-auto" style={{ maxWidth: widest(place) }}>
              <Pages
                place={place}
                pageFor={(screen) => mixedPage(screens, screen) ?? currentPage(screen)}
                frame={frame}
              />
            </div>
          )}
        </QueryState>
      </section>
    </BoardColumns>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-center gap-2">
    <span aria-hidden className="w-24 shrink-0 type-body text-muted-foreground">
      {label}
    </span>
    {children}
  </div>
);

/** One element taken from a proposal alone; no row where none replaces any. */
function BlockRow({
  blocks,
  open,
  value,
  onPick,
}: {
  blocks: ProposalMixDTO["blocks"];
  open: readonly ProposalDTO[];
  value: string;
  onPick: (block: string) => void;
}) {
  const t = useTranslations("proposals.mix");
  const kinds = useTranslations("common.element");
  if (blocks.length === 0) return null;
  const choices = blocks.map(({ proposalId, screenId, id, kind, words }) => ({
    value: `${proposalId}.${screenId}.${id}`,
    label: t("blockOf", {
      letter: open.find((one) => one.id === proposalId)?.letter ?? "",
      words: words || kinds(kind),
    }),
  }));
  return (
    <Row label={t("block")}>
      <Select value={value} onValueChange={(next) => next && onPick(next)}>
        <SelectTrigger size="sm" aria-label={t("block")} className="w-full min-w-0">
          <SelectValue>
            {choices.find((one) => one.value === value)?.label ?? t("noBlock")}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CURRENT}>{t("noBlock")}</SelectItem>
          {choices.map((one) => (
            <SelectItem key={one.value} value={one.value}>
              {one.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}

/** What was asked for and the mix has no place for, by its words. */
function Lost({ screens }: { screens: ProposalMixDTO["screens"] }) {
  const t = useTranslations("proposals.mix");
  const kinds = useTranslations("common.element");
  const lost = screens.flatMap((screen) => screen.lost);
  return (
    <LiveRegion className="type-body text-warning-text wrap-anywhere">
      {lost.length > 0
        ? t("lost", {
            count: lost.length,
            names: lost
              .map(({ kind, words }) => (words ? t("quoted", { words }) : kinds(kind)))
              .join(", "),
          })
        : null}
    </LiveRegion>
  );
}

function mixedPage(screens: ProposalMixDTO["screens"], screen: PlacedScreen) {
  const on = screens.find((one) => one.id === screen.id);
  const page = currentPage(screen);
  return on && page
    ? { ...page, id: `${on.url.split("?")[1]} ${screen.version}`, url: on.url }
    : null;
}
