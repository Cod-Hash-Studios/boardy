"use client";

import { useComponents, useDelivery } from "@app/data/modules/design/hooks";
import { usePlay } from "@app/data/modules/screens/hooks";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { CodeXml, ImageOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { BoardColumns, BoardPage, BoardSide } from "@/components/board-page";
import { NothingToShow, QueryState } from "@/components/query-state";
import { RowsSkeleton } from "@/components/skeletons";
import { buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { calledOf } from "../component-words";
import { ComponentGallery } from "./component-gallery";
import { DevCode } from "./dev-code";
import { DeliverMenu, SinceDelivery } from "./dev-delivery";

interface DevBoard {
  id: string;
  name: string;
  pages: readonly { id: string; name: string }[];
  /** The open page's, each delivered alone. */
  sections: readonly { id: string; name: string }[];
  canDeliver: boolean;
}

/** What a developer takes from a board: a screen, an element or a component, and its code (DSG-14). */
export function DevPage({
  board,
  pageId,
  screenId,
  at,
  part,
}: {
  board: DevBoard;
  pageId: string;
  /** The screen its address names; the page's first when it names none. */
  screenId: string | undefined;
  at: number | null;
  /** The component it names, instead of a screen: `bouton`. */
  part: string | undefined;
}) {
  const t = useTranslations("design.dev");
  const tc = useTranslations("design.components");
  const play = usePlay(board.id, pageId);
  const components = useComponents(board.id);
  const { data: delivery } = useDelivery(board.id);
  const params = { boardId: board.id };
  const screens = play.data?.screens;
  const screen = part
    ? undefined
    : screenId
      ? screens?.find((one) => one.id === screenId)
      : screens?.[0];
  const component = part ? components.data?.components.find((one) => one.name === part) : undefined;
  const since = delivery?.screens.find((one) => one.id === screen?.id);
  // Never one element: the change is told of the whole screen.
  const changed =
    at === null && since?.state === "changed" && (since.file || since.parts.length > 0);
  const file = screen?.path ?? component?.path;
  return (
    <BoardPage
      board={board}
      title={t("title")}
      actions={
        <>
          <Link
            href={{ pathname: "/boards/[boardId]/components", params }}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            {tc("title")}
          </Link>
          {board.canDeliver && (
            <DeliverMenu boardId={board.id} sections={board.sections} screenId={screen?.id} />
          )}
        </>
      }
    >
      <BoardColumns
        start={
          <BoardSide aria-label={t("screens")} className="gap-(--spacing-section) px-2">
            {screens?.length === 0 && board.pages.length < 2 ? null : (
              <Screens board={board} pageId={pageId} query={play} chosen={screen?.id} />
            )}
            <SinceDelivery boardId={board.id} />
          </BoardSide>
        }
        end={
          file ? (
            <DevCode
              key={`${file} ${at}`}
              boardId={board.id}
              file={file}
              at={screen ? at : null}
              changed={changed}
            />
          ) : null
        }
      >
        {part ? (
          <QueryState query={components} skeleton={<ShownSkeleton />} error={tc("loadError")}>
            {() =>
              component ? (
                <article aria-label={calledOf(part)} className="flex flex-col gap-(--spacing-form)">
                  <h2 className="type-title">{calledOf(part)}</h2>
                  <ComponentGallery url={component.url} title={calledOf(part)} />
                </article>
              ) : (
                <NothingToShow icon={CodeXml} title={t("title")} description={tc("gone")} />
              )
            }
          </QueryState>
        ) : (
          <QueryState
            query={play}
            skeleton={<ShownSkeleton />}
            error={t("screensError")}
            empty={{
              when: (data) => data.screens.length === 0,
              icon: CodeXml,
              title: t("empty.title"),
              description: t(board.pages.length > 1 ? "noScreen" : "empty.description"),
            }}
          >
            {() =>
              screen ? (
                <Screen key={screen.id} board={board} pageId={pageId} screen={screen} at={at} />
              ) : (
                <NothingToShow icon={CodeXml} title={t("title")} description={t("gone")} />
              )
            }
          </QueryState>
        )}
      </BoardColumns>
    </BoardPage>
  );
}

/** A name, then a picture of what bears it. */
function ShownSkeleton() {
  return (
    <div className="flex flex-col gap-(--spacing-form)">
      <Skeleton decorative className="h-7 w-40" />
      <Skeleton decorative className="aspect-video rounded-surface" />
    </div>
  );
}

function Screens({
  board,
  pageId,
  query,
  chosen,
}: {
  board: DevBoard;
  pageId: string;
  query: ReturnType<typeof usePlay>;
  chosen: string | undefined;
}) {
  const t = useTranslations("design.dev");
  const router = useRouter();
  const params = { boardId: board.id };
  return (
    // A read that failed is said in the middle, with its retry: here, no title over nothing.
    <div className={cn("flex flex-col gap-3", board.pages.length < 2 && "has-[nav>:empty]:hidden")}>
      <h2 className="px-2 type-body-strong">{t("screens")}</h2>
      {board.pages.length > 1 && (
        <Select<string>
          value={pageId}
          onValueChange={(page) =>
            page && router.replace({ pathname: "/boards/[boardId]/dev", params, query: { page } })
          }
        >
          <SelectTrigger size="sm" aria-label={t("page")} className="w-full">
            <SelectValue>{board.pages.find((one) => one.id === pageId)?.name}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {board.pages.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <nav aria-label={t("screens")}>
        <QueryState
          query={query}
          skeleton={<RowsSkeleton rows={4} className="px-2" />}
          error={null}
        >
          {({ screens }) => (
            <ul className="flex flex-col gap-1 max-md:max-h-56 max-md:overflow-y-auto">
              {screens.map(({ id, title }) => (
                <li key={id}>
                  <Link
                    href={{
                      pathname: "/boards/[boardId]/dev",
                      params,
                      query: { page: pageId, screen: id },
                    }}
                    replace
                    scroll={false}
                    aria-current={id === chosen ? "page" : undefined}
                    className={cn(
                      "flex min-h-(--size-input) items-center rounded-control px-2 type-label outline-none focus-visible:focus-ring focus-visible:ring-ring",
                      id === chosen ? "bg-selected" : "hover:bg-muted",
                    )}
                  >
                    <span className="truncate">{title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </nav>
    </div>
  );
}

function Screen({
  board,
  pageId,
  screen,
  at,
}: {
  board: DevBoard;
  pageId: string;
  screen: PlayScreenDTO;
  at: number | null;
}) {
  const t = useTranslations("design.dev");
  return (
    <article aria-label={screen.title} className="flex flex-col gap-(--spacing-form)">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-title">
          {at === null ? screen.title : t("element", { screen: screen.title })}
        </h2>
        {at !== null && (
          <Link
            href={{
              pathname: "/boards/[boardId]/dev",
              params: { boardId: board.id },
              query: { page: pageId, screen: screen.id },
            }}
            replace
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            {t("whole")}
          </Link>
        )}
      </div>
      {screen.imageUrl ? (
        // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
        <img
          src={screen.imageUrl}
          alt={screen.title}
          width={screen.w}
          height={screen.h}
          className="h-auto w-full rounded-item shadow-raised"
        />
      ) : (
        <div className="grid aspect-video place-items-center rounded-surface bg-card">
          <NothingToShow
            icon={ImageOff}
            title={t("notDrawn.title")}
            description={t("notDrawn.description")}
          />
        </div>
      )}
    </article>
  );
}
