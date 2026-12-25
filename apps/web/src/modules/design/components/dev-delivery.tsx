"use client";

import { useDelivery, useDeliveryChanges } from "@app/data/modules/design/hooks";
import { useDeliver } from "@app/data/modules/versions/hooks";
import type { DeliveryDTO } from "@app/types/modules/design/dto";
import type { DeliverInput } from "@app/types/modules/versions/inputs";
import { ChevronDown, Equal } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId } from "react";
import { QueryState } from "@/components/query-state";
import { RowsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { calledOf, partName } from "../component-words";
import { TokenChange } from "./token-change";

/** Marks the board, a section or the open screen delivered, as this page read it (HIS-08). */
export function DeliverMenu({
  boardId,
  sections,
  screenId,
}: {
  boardId: string;
  sections: readonly { id: string; name: string }[];
  screenId: string | undefined;
}) {
  const t = useTranslations("design.dev.delivery");
  const { data } = useDelivery(boardId);
  const deliver = useDeliver(boardId);
  const say = useOutcome("design.dev.delivery.errors");
  const screen = data?.screens.find((one) => one.id === screenId);
  const mark = (input: DeliverInput) => say(deliver.mutateAsync(input), { done: t("marked") });
  if (!data || data.screens.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="sm" pending={deliver.isPending}>
            {t("mark")}
            <ChevronDown aria-hidden />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void mark({ state: data.state })}>
          {t("board")}
        </DropdownMenuItem>
        {screen && (
          <DropdownMenuItem onSelect={() => void mark({ screen: screen.id, state: screen.own })}>
            {t("screen", { name: screen.title })}
          </DropdownMenuItem>
        )}
        {sections.map(({ id, name }) => (
          <DropdownMenuItem key={id} onSelect={() => void mark({ section: id, state: data.state })}>
            {t("section", { name })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Everything that changed since the last delivery, and nothing else (DSG-18). */
export function SinceDelivery({ boardId }: { boardId: string }) {
  const t = useTranslations("design.dev.delivery");
  const delivery = useDelivery(boardId);
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3">
      <h2 id={heading} className="px-2 type-body-strong">
        {t("title")}
      </h2>
      <QueryState query={delivery} skeleton={<RowsSkeleton rows={3} />} error={t("loadError")}>
        {(data) =>
          data.last ? (
            <Changed boardId={boardId} delivery={data} last={data.last} />
          ) : (
            <p className="px-2 type-body text-muted-foreground">{t("never")}</p>
          )
        }
      </QueryState>
    </section>
  );
}

function Changed({
  boardId,
  delivery: { screens, removed, tokens, moreTokens, components, moreComponents },
  last,
}: {
  boardId: string;
  delivery: DeliveryDTO;
  last: NonNullable<DeliveryDTO["last"]>;
}) {
  const t = useTranslations("design.dev.delivery");
  const format = useFormatter();
  const moved = screens.filter((one) => one.state !== "same");
  const nothing = moved.length + removed.length + tokens.length === 0;
  const same = screens.length - moved.length;
  const date = format.dateTime(new Date(last.at), { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="flex flex-col gap-4">
      <p className="px-2 type-body text-muted-foreground">
        {last.by ? t("lastBy", { date, by: last.by }) : t("last", { date })}
      </p>
      {moved.length > 0 && (
        <ul aria-label={t("screens")} className="flex flex-col gap-1">
          {moved.map((one) => (
            <li key={one.id}>
              <Row href={{ page: one.pageId, screen: one.id }} boardId={boardId} name={one.title}>
                <Causes screen={one} />
              </Row>
            </li>
          ))}
        </ul>
      )}
      {removed.length > 0 && (
        <p className="px-2 type-body text-muted-foreground">
          {t("removed", {
            count: removed.length,
            names: removed.map((one) => one.title).join(", "),
          })}
        </p>
      )}
      {tokens.length > 0 && <TokenChanges tokens={tokens} more={moreTokens} />}
      {components.length > 0 && (
        <Group title={t("components")}>
          {components.map((one) => (
            <li key={one.path}>
              <Row
                href={{ part: partName(one.path) }}
                boardId={boardId}
                name={calledOf(partName(one.path))}
              >
                {t(`component.${one.state}`)},{" "}
                {t("seenIn", { count: one.screens.length + one.moreScreens })}
              </Row>
            </li>
          ))}
          {moreComponents > 0 && <More>{t("moreComponents", { count: moreComponents })}</More>}
        </Group>
      )}
      {(nothing || same > 0) && (
        <p className="px-2 type-caption text-muted-foreground">
          {nothing ? t("nothing") : t("rest", { count: same })}
        </p>
      )}
    </div>
  );
}

function Causes({ screen }: { screen: DeliveryDTO["screens"][number] }) {
  const t = useTranslations("design.dev.delivery.causes");
  if (screen.state === "new") return t("new");
  return [
    ...(screen.file ? [t("file")] : []),
    ...(screen.parts.length ? [t("parts", { count: screen.parts.length + screen.moreParts })] : []),
    ...(screen.tokens.length
      ? [t("tokens", { count: screen.tokens.length + screen.moreTokens })]
      : []),
  ].join(", ");
}

function Row({
  boardId,
  href,
  name,
  children,
}: {
  boardId: string;
  href: Record<string, string>;
  name: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={{ pathname: "/boards/[boardId]/dev", params: { boardId }, query: href }}
      replace
      scroll={false}
      className="flex min-h-11 min-w-0 flex-col justify-center rounded-control px-2 py-2 outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring"
    >
      <span className="truncate type-label">{name}</span>
      <span className="type-caption text-muted-foreground">{children}</span>
    </Link>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const heading = useId();
  return (
    <div className="flex flex-col gap-1">
      <h3 id={heading} className="px-2 type-label text-muted-foreground">
        {title}
      </h3>
      <ul aria-labelledby={heading} className="flex flex-col gap-1">
        {children}
      </ul>
    </div>
  );
}

/** How many a list leaves out, as its last line. */
function More({ children }: { children: ReactNode }) {
  return <li className="px-3 py-2 type-body text-muted-foreground">{children}</li>;
}

function TokenChanges({ tokens, more }: { tokens: DeliveryDTO["tokens"]; more: number }) {
  const t = useTranslations("design.dev.delivery");
  return (
    <Group title={t("tokens")}>
      {tokens.map(({ name, theme, before, after, screens }) => (
        <li key={`${name} ${theme} ${before}`} className="flex flex-col px-2 py-2">
          <span className="type-label wrap-anywhere">
            {theme ? t("inTheme", { name, theme }) : name}
          </span>
          <TokenChange before={before} after={after} />
          <span className="type-caption text-muted-foreground">
            {screens ? t("seenIn", { count: screens.length }) : t("tooLarge")}
          </span>
        </li>
      ))}
      {more > 0 && <More>{t("moreTokens", { count: more })}</More>}
    </Group>
  );
}

/** What differs in one screen's code since it was delivered. */
export function ScreenChanges({ boardId, file }: { boardId: string; file: string }) {
  const t = useTranslations("design.dev.delivery");
  const changes = useDeliveryChanges(boardId, file);
  return (
    <QueryState
      query={changes}
      skeleton="h-96 w-full"
      error={t("changesError")}
      empty={{
        when: (data) => data.changes.length === 0,
        icon: Equal,
        title: t("sameCode.title"),
        description: t("sameCode.description"),
      }}
    >
      {(data) => (
        <ol className="flex flex-col gap-(--spacing-form)">
          {data.changes.map(({ line, before, after }) => (
            <li key={`${line} ${before.length}`} className="flex min-w-0 flex-col gap-2">
              <h3 className="type-label">{t("line", { line })}</h3>
              {before.length > 0 && <Lines label={t("before")} lines={before} gone />}
              {after.length > 0 && <Lines label={t("after")} lines={after} />}
            </li>
          ))}
        </ol>
      )}
    </QueryState>
  );
}

function Lines({
  label,
  lines,
  gone = false,
}: {
  label: string;
  lines: readonly string[];
  gone?: boolean;
}) {
  const depths = lines.flatMap((line) =>
    line.trim() ? [line.length - line.trimStart().length] : [],
  );
  const indent = depths.length ? Math.min(...depths) : 0;
  return (
    <figure className="flex min-w-0 flex-col gap-1 rounded-control bg-input-fill p-3">
      <figcaption
        className={cn("type-caption", gone ? "text-muted-foreground" : "text-success-text")}
      >
        {label}
      </figcaption>
      <pre
        className={cn(
          "type-code whitespace-pre-wrap wrap-anywhere",
          gone && "text-muted-foreground",
        )}
      >
        <code>{lines.map((line) => line.slice(indent)).join("\n")}</code>
      </pre>
    </figure>
  );
}
