import type { useProposals } from "@app/data/modules/proposals/hooks";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { ChevronDown, Columns2, GalleryVerticalEnd, ListChecks, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BoardPanel } from "@/components/board-panel";
import { NothingToShow, QueryState } from "@/components/query-state";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { cn } from "@/lib/utils";
import { AskProposals } from "./ask-proposals";
import type { Frame, ProposalsSurface } from "./board-proposals";
import { ClientLinks } from "./client-links";
import { DecideProposal, ReopenProposal } from "./decide-proposal";
import { Decided, Opinions, unbroken } from "./decided";
import { DecisionsJournal } from "./decisions-journal";
import { Thumb } from "./pages";
import { type Place, type PlacedScreen, pageOf } from "./places";

/** PRP-16: the page's proposals, place by place, each with its reason, and the decisions taken. */
export function ProposalsPanel({
  surface,
  mayShare,
  proposals,
  places,
  shownIn,
  choose,
  onCompare,
  onAsk,
  frame,
}: {
  surface: ProposalsSurface;
  mayShare: boolean;
  proposals: ReturnType<typeof useProposals>;
  places: readonly Place[];
  shownIn: (place: Place) => ProposalDTO | undefined;
  choose: (place: Place, id: string | null) => void;
  onCompare: (place: Place) => void;
  onAsk: (place: Place) => void;
  frame: Frame;
}) {
  const t = useTranslations("proposals.board");
  const [journal, setJournal] = useState(false);
  const [asking, setAsking] = useState(false);
  const mayDecide = surface.access === "edit";
  const asked = places.filter((place) => place.proposals.some((one) => one.state === "open"));
  return (
    <>
      <BoardPanel aria-label={t("list")} className="w-80">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 type-heading">{t("list")}</h2>
          <Hint label={t("decisions")}>
            <Button variant="ghost" size="icon-sm" onClick={() => setJournal(true)}>
              <ListChecks aria-hidden />
            </Button>
          </Hint>
          <Hint label={t("close")}>
            <Button variant="ghost" size="icon-sm" onClick={() => surface.setPanel(false)}>
              <X aria-hidden />
            </Button>
          </Hint>
        </div>
        <QueryState
          query={proposals}
          skeleton={<EntriesSkeleton rows={3} />}
          error={t("loadError")}
        >
          {() =>
            places.length === 0 ? (
              <NothingToShow
                icon={GalleryVerticalEnd}
                title={t("empty.title")}
                description={t("empty.description")}
                action={
                  mayDecide ? (
                    <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
                      <Plus aria-hidden />
                      {t("ask")}
                    </Button>
                  ) : null
                }
              />
            ) : (
              <div className="flex flex-col gap-6">
                {places.map((place) => (
                  <PlaceEntry
                    key={place.key}
                    place={place}
                    surface={surface}
                    chosen={shownIn(place)}
                    onChoose={(id) => {
                      choose(place, id);
                      const [first] = place.screens;
                      if (id && first) surface.show(first.id);
                    }}
                    onDecided={() => choose(place, null)}
                    onCompare={() => onCompare(place)}
                    onAsk={() => onAsk(place)}
                    frame={frame}
                  />
                ))}
                {mayShare && asked.length > 0 ? (
                  <ClientLinks boardId={surface.boardId} places={asked} />
                ) : null}
              </div>
            )
          }
        </QueryState>
      </BoardPanel>
      {journal ? (
        <DecisionsJournal
          boardId={surface.boardId}
          proposals={proposals}
          screens={surface.screens}
          projectId={surface.projectId}
          mayDecide={mayDecide}
          frame={frame}
          onClose={() => setJournal(false)}
        />
      ) : null}
      {asking ? <AskProposals place={null} onClose={() => setAsking(false)} /> : null}
    </>
  );
}

/** One place: what was kept, those still open, the one chosen to decide of, and the discarded. */
function PlaceEntry({
  place,
  surface,
  chosen,
  onChoose,
  onDecided,
  onCompare,
  onAsk,
  frame,
}: {
  place: Place;
  surface: ProposalsSurface;
  chosen: ProposalDTO | undefined;
  onChoose: (id: string | null) => void;
  onDecided: () => void;
  onCompare: () => void;
  onAsk: () => void;
  frame: Frame;
}) {
  const t = useTranslations("proposals.board");
  const name = place.screens[0]?.name ?? "";
  const by = (state: ProposalDTO["state"]) => place.proposals.filter((one) => one.state === state);
  const open = by("open");
  const discarded = by("discarded");
  const mayDecide = surface.access === "edit";
  return (
    <section className="flex flex-col gap-2" aria-label={name}>
      <h3 className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 type-body-strong wrap-anywhere">
          {place.screens.length > 1
            ? t("several", { name, count: place.screens.length - 1 })
            : name}
        </span>
        {open.length > 0 ? (
          <span className="shrink-0 type-caption text-muted-foreground">
            {t("open", { count: open.length })}
          </span>
        ) : null}
      </h3>
      {by("kept").map((one) => (
        <Decided key={one.id} proposal={one} mayDecide={mayDecide} />
      ))}
      {open.length > 0 ? (
        <ul className="-mx-2 flex flex-col gap-1">
          {open.map((one) => (
            <li
              key={one.id}
              className={cn(
                "rounded-control transition-colors",
                one === chosen ? "bg-selected" : "hover:bg-muted",
              )}
            >
              <Row
                proposal={one}
                screen={place.screens.find((screen) => pageOf(one, screen))}
                pressed={one === chosen}
                onPress={() => onChoose(one === chosen ? null : one.id)}
                frame={frame}
              />
              {one.inPlace ? (
                <div className="flex flex-col items-start gap-2 p-2 pt-0">
                  <p className="type-caption text-warning-text">{t("inPlace")}</p>
                  {mayDecide ? <ReopenProposal proposal={one} /> : null}
                </div>
              ) : null}
              {one === chosen && mayDecide ? (
                <div className="p-2 pt-1">
                  <DecideProposal
                    proposal={one}
                    projectId={surface.projectId}
                    onDecided={onDecided}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open.length > 0 ? (
        <Button size="sm" onClick={onCompare}>
          <Columns2 aria-hidden />
          {t("compare")}
        </Button>
      ) : null}
      {mayDecide ? (
        // Decided of, the place asks for nothing more: another way is offered, not put forward.
        <Button
          variant={open.length > 0 ? "secondary" : "ghost"}
          size="sm"
          className={open.length > 0 ? undefined : "-ms-3 self-start text-muted-foreground"}
          onClick={onAsk}
        >
          <Plus aria-hidden />
          {t("ask")}
        </Button>
      ) : null}
      {discarded.length > 0 ? (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-control py-2 type-body-strong outline-none focus-visible:focus-ring focus-visible:ring-ring">
            <span className="flex-1">{t("discarded", { count: discarded.length })}</span>
            <ChevronDown
              aria-hidden
              className="size-4 transition-transform duration-(--duration-fast) group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-3">
            {discarded.map((one) => (
              <Decided key={one.id} proposal={one} mayDecide={mayDecide} />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

function Row({
  proposal,
  screen,
  pressed,
  onPress,
  frame,
}: {
  proposal: ProposalDTO;
  screen: PlacedScreen | undefined;
  pressed: boolean;
  onPress: () => void;
  frame: Frame;
}) {
  const t = useTranslations("proposals.board");
  const kinds = useTranslations("common.element");
  const { ago } = useRelativeTime();
  const page = screen ? pageOf(proposal, screen) : null;
  const [lost, ...others] = proposal.screens.flatMap((one) => one.lost);
  return (
    <div className="relative flex gap-3 p-2">
      {page ? <Thumb page={page} w={88} h={56} frame={frame} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* Its press covers the whole row, its picture included. */}
        <button
          type="button"
          aria-pressed={pressed}
          onClick={onPress}
          className="text-start type-body-strong wrap-anywhere outline-none after:absolute after:inset-0 after:rounded-control focus-visible:after:focus-ring focus-visible:after:ring-ring"
        >
          {t("named", { letter: proposal.letter, name: proposal.name })}
        </button>
        {proposal.note ? (
          <p className={cn("type-caption wrap-anywhere", !pressed && "line-clamp-2")}>
            {proposal.note}
          </p>
        ) : null}
        <p className="type-caption text-muted-foreground">
          {t("signed", {
            who: proposal.author.agent ?? proposal.author.name ?? t("gone"),
            when: unbroken(ago(proposal.createdAt)),
          })}
        </p>
        {proposal.mixedFrom ? (
          <p className="type-caption text-muted-foreground wrap-anywhere">
            {t("mixed", {
              parts: proposal.mixedFrom
                .map(({ letter, layers }) =>
                  t("mixedPart", {
                    letter,
                    layers: layers.map((layer) => t(`layer.${layer}`)).join(", "),
                  }),
                )
                .join(" ; "),
            })}
          </p>
        ) : null}
        {lost ? (
          <p className="type-caption text-warning-text wrap-anywhere">
            {t("lost", { count: others.length + 1, words: lost.words || kinds(lost.kind) })}
          </p>
        ) : null}
        <Opinions proposal={proposal} />
      </div>
    </div>
  );
}
