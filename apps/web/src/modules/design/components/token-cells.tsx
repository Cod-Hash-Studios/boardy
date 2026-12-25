"use client";

import type { TokenKind } from "@app/types/modules/design/enums";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Swatch } from "@/components/swatch";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { hexOf } from "@/lib/color";
import { short, type Token, worthOf } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { Labelled } from "./setting-fields";

/** What a sheet writes before a name to say its kind, which the group it is drawn in says already. */
const PREFIX = /^(colou?r|font-size|text|font|size|spacing|space|gap|radius|rounded|shadow)-(?=.)/;
const calledOf = (name: string) => short(name).replace(PREFIX, "");
const pixels = (value: string) => value.replace(/^([\d.]+)px$/, "$1");
/** What a cell is called ends as it is drawn, so that who says what they see reaches it. */
const spoken = (kind: TokenKind, worth: string | undefined, value: string) =>
  kind === "spacing" || kind === "radius"
    ? (worth ?? value).replace(/^([\d.]+)px$/, "$1 px")
    : value;

// Each reaches past its drawing by as much as its list does past the group: a focus ring's room.
const LINES = "-mx-1 flex flex-col gap-1";
const LINE = "flex w-full min-w-0 items-baseline justify-between gap-3 px-1 py-1";
const TILES = "-m-1 grid";
const TILE = "flex w-full min-w-0 flex-col gap-1 p-1";

/** What a token is drawn from: `worth` once the names it reads are, `words` written beside it. */
interface Drawing {
  worth: string | undefined;
  value: string;
  name: string;
  /** On two lines at most where its end is what tells it from its neighbours (`blue-500`), else on one. */
  words: (text: string, lines?: 2) => ReactNode;
}
interface Kind {
  list: string;
  cell: string;
  draw: (token: Drawing) => ReactNode;
}
const named: Kind = {
  list: LINES,
  cell: LINE,
  draw: ({ name, value, words }) => (
    <>
      <span className="min-w-0 flex-1 truncate type-label">{name}</span>{" "}
      <span className="flex max-w-1/2 min-w-0">{words(value)}</span>
    </>
  ),
};

/** A colour is a swatch, a size its own letters, a space a bar as wide, a corner a shape (DSG-19). */
const KINDS: Record<TokenKind, Kind> = {
  color: {
    list: `${TILES} grid-cols-5 gap-y-1`,
    cell: TILE,
    draw: ({ worth, name, words }) => (
      <>
        <Swatch color={worth} className="h-9 w-full" />
        {words(name, 2)}
      </>
    ),
  },
  size: {
    list: LINES,
    cell: LINE,
    draw: ({ worth, name, value, words }) => (
      <>
        <span className="min-w-0 flex-1 truncate leading-tight" style={{ fontSize: worth }}>
          {name}
        </span>{" "}
        {words(value)}
      </>
    ),
  },
  spacing: {
    list: "-m-1 flex flex-wrap items-end",
    cell: "flex max-w-full min-w-6 flex-col items-center gap-1 p-1",
    draw: ({ worth, value, words }) => (
      <>
        <span className="h-4 max-w-full rounded-xs bg-ring/40" style={{ width: worth }} />
        {words(pixels(worth ?? value))}
      </>
    ),
  },
  radius: {
    list: `${TILES} grid-cols-4`,
    cell: TILE,
    draw: ({ worth, value, words }) => (
      <>
        <span className="h-14 w-full bg-foreground/15" style={{ borderRadius: worth }} />
        {words(pixels(worth ?? value))}
      </>
    ),
  },
  shadow: named,
  font: named,
  other: named,
};

/** The tokens of one kind under a theme, each drawn as what it is worth and opened from there. */
export function TokenGroup({
  kind,
  tokens,
  sheet,
  changed,
  isWrong,
  open,
  onOpen,
  onChange,
}: {
  kind: TokenKind;
  tokens: readonly Token[];
  /** Every token of the sheet, which these may name. */
  sheet: readonly Token[];
  /** The values typed and not written yet. */
  changed: Readonly<Record<string, string>>;
  isWrong: (value: string) => boolean;
  /** The one whose value is open, of whatever kind. */
  open: string | null;
  onOpen: (name: string | null) => void;
  /** `null` for who may only look. */
  onChange: ((name: string, value: string) => void) | null;
}) {
  const t = useTranslations("design.tokens");
  const { list, cell, draw } = KINDS[kind];
  const cells = useRef<HTMLUListElement>(null);
  // Opened from elsewhere, it may stand out of the list's view.
  useEffect(() => {
    if (open !== null)
      cells.current?.querySelector("[data-open]")?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <section aria-label={t(`kinds.${kind}`)} className="flex flex-col gap-3">
      <h3 className="type-label">{t(`kinds.${kind}`)}</h3>
      <ul ref={cells} className={list}>
        {tokens.map((token) => {
          const { name, value } = token;
          const typed = Object.hasOwn(changed, name);
          const wrong = typed && isWrong(value);
          const worth = worthOf(token, sheet);
          return (
            <li
              key={name}
              data-open={name === open || undefined}
              className="flex max-w-full min-w-0"
            >
              <Popover open={name === open} onOpenChange={(next) => onOpen(next ? name : null)}>
                <PopoverTrigger
                  aria-label={t("cell", {
                    name: short(name),
                    value: spoken(kind, worth, value),
                    changed: String(typed),
                  })}
                  title={short(name)}
                  className={cn(
                    "relative touch-target rounded-item text-left outline-none focus-visible:focus-ring focus-visible:ring-ring",
                    cell,
                  )}
                >
                  {draw({
                    worth,
                    value,
                    name: calledOf(name),
                    words: (text, lines) => (
                      <span className="flex max-w-full min-w-0 items-center gap-1">
                        {typed ? <Changed /> : null}
                        <span
                          className={cn(
                            "type-caption",
                            lines ? "line-clamp-2 wrap-anywhere" : "truncate",
                            typed ? "text-foreground" : "text-muted-foreground",
                            wrong && "text-destructive-text",
                          )}
                        >
                          {text}
                        </span>
                      </span>
                    ),
                  })}
                </PopoverTrigger>
                <PopoverContent side="right" align="start" className="w-64">
                  <PopoverTitle className="type-body-strong wrap-anywhere">
                    {short(name)}
                  </PopoverTitle>
                  {onChange ? (
                    <Value
                      token={token}
                      worth={worth}
                      wrong={wrong}
                      onChange={(next) => onChange(name, next)}
                    />
                  ) : (
                    <code className="type-code wrap-anywhere">{value}</code>
                  )}
                </PopoverContent>
              </Popover>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What was typed and is not saved, on a token or on a theme that holds some. */
export const Changed = () => (
  <span aria-hidden className="inline-block size-1.5 shrink-0 rounded-full bg-current" />
);

/** A token's value as the sheet writes it, a colour picked beside it too. */
function Value({
  token,
  worth,
  wrong,
  onChange,
}: {
  token: Token;
  worth: string | undefined;
  wrong: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("design.tokens");
  const name = short(token.name);
  return (
    <Labelled label={t("worth")}>
      {(id) => (
        <div className="flex items-center gap-2">
          {token.kind === "color" ? (
            <span className="relative rounded-item has-focus-visible:focus-ring has-focus-visible:ring-ring">
              <Swatch color={worth} className="size-(--size-input)" />
              <Input
                type="color"
                aria-label={t("pick", { name })}
                // The browser's picker has no empty state, and reads no other writing of a colour.
                value={hexOf(worth ?? "") ?? "#000000"}
                onChange={(event) => onChange(event.target.value)}
                className="absolute inset-0 h-full cursor-pointer p-0 opacity-0"
              />
            </span>
          ) : null}
          <Input
            id={id}
            aria-label={t("value", { name })}
            aria-invalid={wrong || undefined}
            autoComplete="off"
            spellCheck={false}
            value={token.value}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      )}
    </Labelled>
  );
}
