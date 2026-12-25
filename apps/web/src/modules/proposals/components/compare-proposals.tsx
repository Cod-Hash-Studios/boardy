import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useState } from "react";
import { BOARD_GROUND, BoardBar } from "@/components/board-page";
import { BoardWindow } from "@/components/board-window";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { cn } from "@/lib/utils";
import type { Frame } from "./board-proposals";
import { ClientLinks } from "./client-links";
import { DecideProposal } from "./decide-proposal";
import { Opinions, unbroken } from "./decided";
import { MixProposals } from "./mix-proposals";
import { Pages, widest } from "./pages";
import { CURRENT, currentPage, nameOf, type Place, pageOf } from "./places";

/** The least room of one of them, side by side. */
const COLUMN_REM = 19;

/** What is compared, under the bars, in a scroll of its own. */
const SHOWN = "min-h-0 flex-1 px-3 pb-3 md:px-10";
/** Which two are laid one over the other. */
const PAIR = "mx-3 max-w-full flex-wrap gap-x-6 self-center px-4 py-1";

/**
 * PRP-17: a place's proposals and its screens as they are, in one view: side by side, one laid over
 * another, or their differences alone. Each page is drawn whole in one scroll, so they all move
 * together and nothing is asked of the pages.
 */
export function CompareProposals({
  place,
  boardId,
  projectId,
  mayDecide,
  mayShare,
  frame,
  onDecided,
  onClose,
}: {
  place: Place;
  boardId: string;
  projectId: string;
  mayDecide: boolean;
  /** They may ask a client which they prefer (PRP-19). */
  mayShare: boolean;
  frame: Frame;
  onDecided: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("proposals.compare");
  const board = useTranslations("proposals.board");
  const { ago } = useRelativeTime();
  const open = place.proposals.filter((one) => one.state === "open");
  const [under, setUnder] = useState(CURRENT);
  const [over, setOver] = useState(open[0]?.id ?? CURRENT);
  const [opacity, setOpacity] = useState(50);

  const pages = (id: string) => {
    const proposal = open.find((one) => one.id === id);
    return (
      <Pages
        place={place}
        // A screen the proposal leaves alone stays as it is.
        pageFor={(screen) => (proposal && pageOf(proposal, screen)) ?? currentPage(screen)}
        frame={frame}
      />
    );
  };
  const pick = (label: string, value: string, onPick: (id: string) => void) => (
    <ToggleGroup
      type="single"
      variant="segment"
      aria-label={label}
      value={value}
      // One is always chosen: pressed again, it stays.
      onValueChange={(id) => id && onPick(id)}
      className="w-fit max-w-full overflow-x-auto *:px-3"
    >
      <ToggleGroupItem value={CURRENT}>{t("current")}</ToggleGroupItem>
      {open.map((one) => (
        <ToggleGroupItem key={one.id} value={one.id} aria-label={nameOf(one)}>
          {one.letter}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
  const pair = (
    <>
      <span className="flex items-center gap-2 type-label">
        {t("under")}
        {pick(t("under"), under, setUnder)}
      </span>
      <span className="flex items-center gap-2 type-label">
        {t("over")}
        {pick(t("over"), over, setOver)}
      </span>
    </>
  );
  const laid = (style: CSSProperties) => (
    <section
      className={cn(SHOWN, "overflow-y-auto pt-4")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached from the keyboard
      tabIndex={0}
      aria-label={t("title")}
    >
      <div
        className="relative isolate mx-auto"
        style={{ maxWidth: `min(72rem, ${widest(place)}px)` }}
      >
        {pages(under)}
        <div className="absolute inset-0" style={style}>
          {pages(over)}
        </div>
      </div>
    </section>
  );

  const { name } = place.screens[0] ?? { name: "" };
  return (
    <Tabs defaultValue="side" className="contents">
      <BoardWindow
        title={t("name")}
        about={name}
        onClose={onClose}
        views={
          <TabsList variant="segment" className="md:w-md">
            <TabsTrigger value="side">{t("side")}</TabsTrigger>
            <TabsTrigger value="laid">{t("laid")}</TabsTrigger>
            <TabsTrigger value="differences">{t("differences")}</TabsTrigger>
            {mayDecide && open.length > 0 ? (
              <TabsTrigger value="mix">{t("mix")}</TabsTrigger>
            ) : null}
          </TabsList>
        }
        actions={
          mayShare && open.length > 0 ? <ClientLinks boardId={boardId} places={[place]} /> : null
        }
      >
        <TabsContent value="side" className={cn(SHOWN, "overflow-auto")}>
          {/* Row by row, so every page starts level whatever is said over it. */}
          <div style={{ minWidth: `${(open.length + 1) * COLUMN_REM}rem` }}>
            {/* In sight however far the pages are scrolled. */}
            <div className={cn("sticky top-0 z-10 flex gap-6 py-3", BOARD_GROUND)}>
              <Head name={t("current")} />
              {open.map((one) => (
                <Head
                  key={one.id}
                  name={nameOf(one)}
                  signed={board("signed", {
                    who: one.author.agent ?? one.author.name ?? board("gone"),
                    when: unbroken(ago(one.createdAt)),
                  })}
                  action={
                    mayDecide ? (
                      <Keep proposal={one} projectId={projectId} onDecided={onDecided} />
                    ) : null
                  }
                />
              ))}
            </div>
            {open.some((one) => one.opinions.length > 0) ? (
              <div className="flex gap-6 pb-3">
                <div className="flex-1" />
                {open.map((one) => (
                  <div key={one.id} className="min-w-0 flex-1">
                    <Opinions proposal={one} />
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex gap-6">
              {[
                { id: CURRENT, name: t("current") },
                ...open.map((one) => ({ id: one.id, name: nameOf(one) })),
              ].map((column) => (
                <section key={column.id} aria-label={column.name} className="min-w-0 flex-1">
                  {pages(column.id)}
                </section>
              ))}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="laid" className="flex min-h-0 flex-1 flex-col">
          <BoardBar className={PAIR}>
            {pair}
            <span className="flex items-center gap-2 type-label">
              {t("opacity")}
              <Slider
                label={t("opacity")}
                value={opacity}
                onValueChange={setOpacity}
                className="w-40"
              />
            </span>
          </BoardBar>
          {laid({ opacity: opacity / 100 })}
        </TabsContent>
        <TabsContent value="differences" className="flex min-h-0 flex-1 flex-col">
          <BoardBar className={PAIR}>
            {pair}
            <p className="type-caption text-muted-foreground">{t("differencesHint")}</p>
          </BoardBar>
          {laid({ mixBlendMode: "difference" })}
        </TabsContent>
        <TabsContent value="mix" className="flex flex-1 flex-col px-3 pb-3">
          <MixProposals
            boardId={boardId}
            projectId={projectId}
            place={place}
            open={open}
            frame={frame}
            onMade={onClose}
            onDecided={onDecided}
          />
        </TabsContent>
      </BoardWindow>
    </Tabs>
  );
}

function Head({
  name,
  signed,
  action,
}: {
  name: string;
  /** Who wrote it, and when. */
  signed?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className="min-w-0 flex-1">
        <h3 className="type-body-strong wrap-anywhere">{name}</h3>
        {signed ? <p className="type-caption text-muted-foreground">{signed}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** Asked why as it is kept, the pages compared still in sight around the question. */
function Keep({
  proposal,
  ...props
}: {
  proposal: ProposalDTO;
  projectId: string;
  onDecided: () => void;
}) {
  const t = useTranslations("proposals.decide");
  const named = t("keepNamed", { letter: proposal.letter });
  return (
    <Popover>
      <PopoverTrigger
        className={buttonVariants({ variant: "secondary", size: "sm" })}
        aria-label={named}
      >
        {t("keep")}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={named}>
        <DecideProposal proposal={proposal} keepOnly {...props} />
      </PopoverContent>
    </Popover>
  );
}
