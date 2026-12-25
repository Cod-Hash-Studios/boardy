"use client";

import { useDesignCode, useTokenFiles } from "@app/data/modules/design/hooks";
import type { DesignCodeDTO } from "@app/types/modules/design/dto";
import { Component, Palette } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BoardSide } from "@/components/board-page";
import { QueryState } from "@/components/query-state";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Link } from "@/i18n/navigation";
import { calledOf, partName } from "../component-words";
import { CodeBlock } from "./code-block";
import { ScreenChanges } from "./dev-delivery";

const SHOWN = ["changes", "react", "html", "tokens"] as const;
type Shown = (typeof SHOWN)[number];

const TOKENS = { css: "variables.css", tailwind: "theme.css", json: "tokens.json" } as const;
type TokenFile = keyof typeof TOKENS;

/** The code of what is open, three ways: React, its HTML, the project's tokens (DSG-14). */
export function DevCode({
  boardId,
  file,
  at,
  changed = false,
}: {
  boardId: string;
  /** `home.html`, `parts/bouton.html` */
  file: string;
  /** One element of it, by its place; `null` for the whole. */
  at: number | null;
  /** Written since its last delivery: what differs is shown first (DSG-18). */
  changed?: boolean;
}) {
  const t = useTranslations("design.dev");
  const [chosen, setChosen] = useState<Shown | null>(null);
  // Delivered meanwhile, nothing differs any more: its code takes the place of what did.
  const shown = (chosen !== "changes" && chosen) || (changed ? "changes" : "react");
  return (
    <BoardSide side="end" wide aria-label={t("code")}>
      <ToggleGroup
        type="single"
        variant="segment"
        aria-label={t("shown.label")}
        value={shown}
        onValueChange={(next) => next && setChosen(next as Shown)}
      >
        {SHOWN.filter((one) => one !== "changes" || changed).map((one) => (
          <ToggleGroupItem key={one} value={one}>
            {t(`shown.${one}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {shown === "tokens" ? (
        <Tokens boardId={boardId} />
      ) : shown === "changes" ? (
        <ScreenChanges boardId={boardId} file={file} />
      ) : (
        <Code boardId={boardId} file={file} at={at} shown={shown} />
      )}
    </BoardSide>
  );
}

function Code({
  boardId,
  file,
  at,
  shown,
}: {
  boardId: string;
  file: string;
  at: number | null;
  shown: "react" | "html";
}) {
  const t = useTranslations("design.dev");
  const code = useDesignCode(boardId, file, at);
  const name = partName(file);
  return (
    <QueryState query={code} skeleton="h-96 w-full" error={t("loadError")}>
      {(data) =>
        shown === "html" ? (
          <CodeBlock code={data.html} file={`${name}.html`} label={t("shown.html")} />
        ) : (
          <div className="flex flex-col gap-(--spacing-form)">
            <CodeBlock code={data.react} file={`${name}.tsx`} label={t("shown.react")} />
            {data.css && (
              <div className="flex flex-col gap-3">
                <p className="type-body text-muted-foreground">{t("css")}</p>
                <CodeBlock code={data.css} file={`${name}.css`} label={t("cssLabel")} beside />
              </div>
            )}
            <Components boardId={boardId} components={data.components} />
          </div>
        )
      }
    </QueryState>
  );
}

/** The components the code names, and where the repository holds each. */
function Components({
  boardId,
  components,
}: {
  boardId: string;
  components: DesignCodeDTO["components"];
}) {
  const t = useTranslations("design.dev");
  if (components.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="type-body-strong">{t("components")}</h3>
      <ul className="flex flex-col gap-1">
        {components.map(({ path, code }) => (
          <li key={path}>
            <Link
              href={{
                pathname: "/boards/[boardId]/dev",
                params: { boardId },
                query: { part: partName(path) },
              }}
              className="-mx-2 flex min-h-(--size-input) flex-wrap items-center justify-between gap-x-4 rounded-control px-2 py-1 outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring"
            >
              <span className="flex min-w-0 items-center gap-2 type-label">
                <Component aria-hidden className="size-4 shrink-0 text-info-text" />
                {calledOf(partName(path))}
              </span>
              {code ? (
                <span className="type-code text-muted-foreground wrap-anywhere">{code.file}</span>
              ) : (
                <span className="type-caption text-warning-text">{t("notInRepository")}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tokens({ boardId }: { boardId: string }) {
  const t = useTranslations("design.dev");
  const [as, setAs] = useState<TokenFile>("tailwind");
  const files = useTokenFiles(boardId);
  return (
    <QueryState
      query={files}
      skeleton="h-96 w-full"
      error={t("tokensError")}
      empty={{
        when: (data) => data.css.trim() === "",
        icon: Palette,
        title: t("noTokens.title"),
        description: t("noTokens.description"),
      }}
    >
      {(data) => (
        <div className="flex flex-col gap-3">
          <ToggleGroup
            type="single"
            variant="segment"
            aria-label={t("tokenFile")}
            value={as}
            onValueChange={(next) => next && setAs(next as TokenFile)}
          >
            {(["tailwind", "css", "json"] as const).map((one) => (
              <ToggleGroupItem key={one} value={one}>
                {t(`tokens.${one}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <CodeBlock code={data[as]} file={TOKENS[as]} label={TOKENS[as]} />
        </div>
      )}
    </QueryState>
  );
}
