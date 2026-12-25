"use client";

import {
  useNameVersion,
  useRestoreVersion,
  useVersion,
  useVersions,
} from "@app/data/modules/versions/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { VersionDTO } from "@app/types/modules/versions/dto";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { DAY, MINUTE, SECOND } from "@app/utils/time";
import { History, RotateCcw, X } from "lucide-react";
import { useNow, useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useState } from "react";
import { BoardPanel } from "@/components/board-panel";
import { NothingToShow, QueryState } from "@/components/query-state";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { Hint } from "@/components/ui/tooltip";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { cn } from "@/lib/utils";
import { fromVersion } from "../api-page-store";
import { BoardLook } from "./board-look";
import { ShownPage } from "./shown-page";

/** How a version is named in a sentence: its own name, or what made it. */
function useVersionName() {
  const t = useTranslations("boards.board.versions.kinds");
  return (version: Pick<VersionDTO, "kind" | "name" | "agent">) =>
    version.kind === "named"
      ? (version.name ?? "")
      : version.kind === "pass"
        ? t("pass", { agent: version.agent ?? "" })
        : version.kind === "delivered" && version.name
          ? t("deliveredOf", { name: version.name })
          : t(version.kind);
}

/**
 * A board's history (`BOARD · History · Main`, HIS-01, HIS-03): every state it went through, the
 * newest first, each opened to be looked at; who may edit keeps the state of now under a name.
 */
export function VersionsPanel({
  board,
  viewing,
  onView,
  onClose,
}: {
  board: Pick<BoardDTO, "id" | "myAccess" | "pass">;
  /** The version looked at, marked in the list. */
  viewing: string | null;
  onView: (version: VersionDTO) => void;
  onClose: () => void;
}) {
  const t = useTranslations("boards.board.versions");
  const versions = useVersions(board.id);
  const name = useNameVersion();
  const say = useOutcome("versions.errors");
  const { ago } = useRelativeTime();
  const format = useFormatter();
  const now = useNow();
  const named = useVersionName();
  const [typed, setTyped] = useState("");
  // HIS-01: a day is the app's zone's, and its date written short is its key. Today and yesterday
  // are said so; a day of this year by its weekday and date, an older one with its year.
  const dayOf = (instant: Date) => format.dateTime(instant, { dateStyle: "short" });
  const yearOf = (instant: Date) => format.dateTime(instant, { year: "numeric" });
  const today = dayOf(now);
  const yesterday = dayOf(new Date(now.getTime() - DAY));
  const dayName = (day: { key: string; at: Date }) =>
    day.key === today
      ? t("days.today")
      : day.key === yesterday
        ? t("days.yesterday")
        : format.dateTime(
            day.at,
            yearOf(day.at) === yearOf(now)
              ? { weekday: "long", day: "numeric", month: "long" }
              : { dateStyle: "long" },
          );
  const byDay = (list: readonly VersionDTO[]) => {
    const days: { key: string; at: Date; versions: VersionDTO[] }[] = [];
    for (const version of list) {
      const at = new Date(version.createdAt);
      const key = dayOf(at);
      const last = days.at(-1);
      if (last?.key === key) last.versions.push(version);
      else days.push({ key, at, versions: [version] });
    }
    return days;
  };
  const mayEdit = board.myAccess === "edit";
  // A pass ends by its link's calm alone when nobody touches the board: no change says so, so the
  // calm is counted here too, and the history read again, which closes the pass into its version.
  const calmAt = board.pass
    ? Date.parse(board.pass.lastWriteAt) + VERSION_LIMITS.passIdleMinutes * MINUTE
    : null;
  const [calm, setCalm] = useState<number | null>(null);
  const calmed = useEffectEvent((at: number) => {
    setCalm(at);
    void versions.refetch();
  });
  useEffect(() => {
    if (calmAt === null) return;
    const timer = setTimeout(() => calmed(calmAt), Math.max(0, calmAt - Date.now()) + SECOND);
    return () => clearTimeout(timer);
  }, [calmAt]);
  const underWay = board.pass && calm !== calmAt ? board.pass : null;
  return (
    <BoardPanel aria-label={t("title")} className="w-80 gap-3">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 type-heading">{t("title")}</h2>
        <Hint label={t("close")}>
          <Button variant="ghost" size="icon-sm" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      {mayEdit && viewing === null ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const chosen = typed.trim();
            if (chosen.length < VERSION_LIMITS.nameMin || name.isPending) return;
            if (await say(name.mutateAsync({ boardId: board.id, name: chosen }))) setTyped("");
          }}
        >
          <Input
            aria-label={t("nameLabel")}
            placeholder={t("namePlaceholder")}
            value={typed}
            maxLength={VERSION_LIMITS.name}
            onChange={(event) => setTyped(event.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            className="self-start"
            pending={name.isPending}
          >
            {t("name")}
          </Button>
        </form>
      ) : null}
      {underWay ? (
        <div role="status" className="-mx-2 flex flex-col gap-1 rounded-control bg-muted p-2">
          <span className="type-body-strong">{t("underWay.title", { agent: underWay.agent })}</span>
          <span className="type-caption text-muted-foreground">{t("underWay.note")}</span>
        </div>
      ) : null}
      <QueryState query={versions} skeleton={<EntriesSkeleton rows={4} />} error={t("loadError")}>
        {(list) =>
          list.length === 0 ? (
            <NothingToShow
              icon={History}
              title={t("empty.title")}
              description={t("empty.description")}
            />
          ) : (
            <div className="flex flex-col gap-3">
              {byDay(list).map((day) => (
                <section key={day.key} aria-label={dayName(day)} className="flex flex-col gap-1">
                  <h3 className="pt-1 type-caption text-muted-foreground first-letter:uppercase">
                    {dayName(day)}
                  </h3>
                  <ul className="-mx-2 flex flex-col gap-1">
                    {day.versions.map((version) => (
                      <li key={version.id}>
                        <button
                          type="button"
                          aria-current={viewing === version.id ? "true" : undefined}
                          onClick={() => onView(version)}
                          className={cn(
                            "flex w-full flex-col gap-1 rounded-control p-2 text-start outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring",
                            viewing === version.id && "bg-selected hover:bg-selected",
                          )}
                        >
                          <span className="type-body-strong">{named(version)}</span>
                          <span className="type-caption text-muted-foreground first-letter:uppercase">
                            {/* Today's says how long ago; an older day's, named above, its hour. */}
                            <time dateTime={version.createdAt}>
                              {day.key === today
                                ? ago(version.createdAt)
                                : format.dateTime(new Date(version.createdAt), {
                                    timeStyle: "short",
                                  })}
                            </time>
                            {version.madeBy.name ? (
                              <>
                                , <span>{t("by", { name: version.madeBy.name })}</span>
                              </>
                            ) : null}
                            , <span>{t("changed", { count: version.screensChanged })}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }
      </QueryState>
    </BoardPanel>
  );
}

/**
 * A version looked at (HIS-02, HIS-04, HIS-05): the board's canvas shows its page as it was,
 * read-only, under a bar that names it, opens its other pages, restores it for who may edit, and
 * leads back to the board of now, nothing changed.
 */
export function VersionView({
  board,
  version,
  onBack,
}: {
  board: Pick<BoardDTO, "id" | "name" | "myAccess" | "background">;
  version: VersionDTO;
  onBack: () => void;
}) {
  const t = useTranslations("boards.board.versions");
  const named = useVersionName();
  const [pageId, setPageId] = useState<string | null>(null);
  const detail = useVersion(board.id, version.id, pageId);
  const restore = useRestoreVersion();
  const say = useOutcome("versions.errors");
  const label = named(version);
  const page = detail.data?.page;
  const said = { changed: t("screen.changed"), gone: t("screen.gone") };
  // One store per page looked at: another page mounts another canvas.
  const [shown, setShown] = useState<{ id: string; store: ShownPage } | null>(null);
  if (page && shown?.id !== page.id)
    setShown({ id: page.id, store: new ShownPage(fromVersion(page, said)) });
  useEffect(() => {
    if (page && shown?.id === page.id) shown.store.show(fromVersion(page, said));
    // The words are the locale's: read once per page shown.
    // biome-ignore lint/correctness/useExhaustiveDependencies: `said` is rebuilt each render from two messages
  }, [page, shown, said]);
  return (
    <>
      {shown ? (
        <BoardLook
          key={shown.id}
          store={shown.store}
          background={board.background}
          label={t("canvas", { version: label, name: board.name })}
        />
      ) : null}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 *:pointer-events-auto">
        <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-3 rounded-surface board-surface px-3 py-1">
          <History aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 type-body-strong">{t("viewing", { version: label })}</p>
          {detail.data && detail.data.pages.length > 1 ? (
            <nav
              aria-label={t("pages")}
              className="-m-0.75 flex min-w-0 gap-1 overflow-x-auto p-0.75"
            >
              {detail.data.pages.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={tab.id === page?.id ? "page" : undefined}
                  onClick={() => setPageId(tab.id)}
                  className={cn(
                    "shrink-0 rounded-control px-3 py-2 type-body outline-none focus-visible:focus-ring focus-visible:ring-ring",
                    tab.id === page?.id ? "bg-muted type-body-strong" : "text-muted-foreground",
                  )}
                >
                  {tab.name}
                </button>
              ))}
            </nav>
          ) : null}
        </div>
        <div className="ms-auto flex min-h-11 flex-wrap items-center gap-2 rounded-surface board-surface px-2">
          {board.myAccess === "edit" ? (
            <Button
              size="sm"
              pending={restore.isPending}
              onClick={async () => {
                if (await say(restore.mutateAsync(version.id))) {
                  toast.success(t("restored"));
                  onBack();
                }
              }}
            >
              <RotateCcw aria-hidden />
              {t("restore")}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onBack}>
            {t("back")}
          </Button>
        </div>
      </div>
    </>
  );
}
