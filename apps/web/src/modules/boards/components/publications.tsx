"use client";

import { useCutPublication, usePublications } from "@app/data/modules/boards/hooks";
import type { PageDTO, PublicationDTO } from "@app/types/modules/boards/dto";
import { ExternalLink, Pencil, Play, Unlink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CopyLink } from "@/components/copy-link";
import { RowActions } from "@/components/data-table/row-actions";
import { QueryState } from "@/components/query-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/ui/tooltip";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { useRemovalFocus } from "@/hooks/use-removal-focus";
import { getPathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { EditPublicationForm, PublishForm } from "./publication-form";

/**
 * A board's published prototypes, in its share sheet beside its public link (BRD-70): each at its own
 * address, opened by whoever holds it. One is made, or changed, in the sheet itself.
 */
export function Publications({ boardId, page }: { boardId: string; page: PageDTO }) {
  const t = useTranslations("boards.publications");
  const publications = usePublications(boardId);
  const [writing, setWriting] = useState<"new" | PublicationDTO["id"] | null>(null);
  const close = () => setWriting(null);
  // The form, or the button it stands in for, leaves with the focus.
  const region = useRemovalFocus();
  return (
    <section
      {...region}
      className={cn("flex flex-col gap-3", region.className)}
      aria-labelledby="publications"
    >
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="publications" className="type-body-strong">
          {t("title")}
        </h2>
        {writing === "new" ? null : (
          <Button variant="secondary" size="sm" onClick={() => setWriting("new")}>
            {t("publish")}
          </Button>
        )}
      </div>
      {writing === "new" ? <PublishForm boardId={boardId} page={page} onDone={close} /> : null}
      <QueryState
        query={publications}
        skeleton={<PublicationsSkeleton />}
        error={t("loadError")}
        line
      >
        {(list) => {
          if (list.length === 0) {
            return writing === "new" ? null : (
              <p className="max-w-prose type-body text-pretty text-muted-foreground">
                {t("empty")}
              </p>
            );
          }
          return (
            <ul className="flex flex-col gap-2">
              {list.map((publication) => (
                <li key={publication.id}>
                  {writing === publication.id ? (
                    <EditPublicationForm
                      boardId={boardId}
                      page={page}
                      publication={publication}
                      onDone={close}
                    />
                  ) : (
                    <Published
                      publication={publication}
                      onEdit={() => setWriting(publication.id)}
                    />
                  )}
                </li>
              ))}
            </ul>
          );
        }}
      </QueryState>
    </section>
  );
}

function PublicationsSkeleton() {
  return (
    <div className="flex min-h-14 items-center gap-3">
      <Skeleton decorative className="size-9 shrink-0" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton decorative className="h-4 w-40 max-w-full" />
        <Skeleton decorative className="h-3 w-56 max-w-full" />
      </div>
    </div>
  );
}

function Published({ publication, onEdit }: { publication: PublicationDTO; onEdit: () => void }) {
  const t = useTranslations("boards.publications");
  const locale = useAppLocale();
  const cut = useCutPublication();
  const say = useOutcome("boards.errors");
  const { id, name, token, sectionId, sectionName, pageName, device, open } = publication;
  const address = getPathname({ href: { pathname: "/p/[token]", params: { token } }, locale });
  const shows = sectionId
    ? t("shows.section", { name: sectionName || t("form.unnamed") })
    : t("shows.page", { name: pageName });
  return (
    <div className="flex min-h-14 items-center gap-3">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-control bg-muted text-muted-foreground max-sm:hidden"
      >
        <Play className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate type-body-strong">{name}</span>
        <span className="type-caption text-muted-foreground">
          {open ? `${shows} · ${t(`device.${device}`)}` : t("closed")}
        </span>
      </span>
      {open ? (
        <span className="flex shrink-0 items-center">
          <CopyLink
            size="row"
            value={address}
            labels={{
              copy: t("copy", { name }),
              copied: t("copied"),
              announced: t("announced"),
              refused: t("refused"),
            }}
          />
          <Hint label={t("open", { name })}>
            <a
              className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
              href={address}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink aria-hidden />
            </a>
          </Hint>
        </span>
      ) : null}
      <RowActions
        name={name}
        busy={cut.isPending}
        actions={[
          { label: t("edit"), icon: Pencil, onSelect: onEdit },
          {
            label: t("cut.action"),
            icon: Unlink,
            destructive: true,
            confirm: {
              title: t("cut.title", { name }),
              description: t("cut.description"),
              confirmLabel: t("cut.confirm"),
            },
            onSelect: () => void say(cut.mutateAsync(id), { done: t("cut.done", { name }) }),
          },
        ]}
      />
    </div>
  );
}
