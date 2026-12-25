"use client";

import type { StyleProperty } from "@app/types/modules/screens/enums";
import { ChevronDown, MoveHorizontal, SwatchBook } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { Swatch } from "@/components/swatch";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { short, type Token, worthOf } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { measureOf, readTyped, standingOf, stepped, tokensFor, written } from "./element-values";

/** Pixels of a drag that change a value by one step. */
const DRAG_STEP = 2;
/** Arrows let go for that long are one change, written once. */
const KEYS_REST_MS = 500;

/** A length as the panel writes it, `44`: a bare number typed is read in pixels too. */
const bare = (value: string) => value.replace(/^(-?[\d.]+)px$/, "$1");

const COLOURS: ReadonlySet<StyleProperty> = new Set(["color", "background-color"]);

/** What a value offers beside being typed, out of the way until the pointer or the keyboard is on it. */
const UNDER_POINTER =
  "pointer-fine:opacity-0 pointer-fine:group-hover/value:opacity-100 pointer-fine:group-focus-within/value:opacity-100 aria-expanded:opacity-100";

/**
 * One value of what is picked (BRD-57, BRD-60): the variable it names, or its value, marked when the
 * project has variables for it, the closest set in one press. Typed, a sum worked out; dragged by
 * its name, or stepped by the arrows, by ten with Shift: written once, as the gesture ends.
 * On a `row` its name stands before it; in a `cell`, a side of a box drawn around its content, the
 * number stands alone, its handle and its tokens coming under the pointer.
 */
export function ValueField({
  property,
  label,
  layout = "row",
  value,
  tokens,
  disabled,
  onCommit,
  onTry,
  onToken,
}: {
  property: StyleProperty;
  layout?: "row" | "cell";
  label: string;
  /** `null` when the elements picked differ, `undefined` when nothing sets it. */
  value: string | null | undefined;
  tokens: readonly Token[];
  disabled: boolean;
  onCommit: (value: string | null) => void;
  /** A value on its way, to be seen and not written; `null` when it is given up. */
  onTry: (value: string | null) => void;
  /** Opens a token where its value is set for the whole project; none for who may not. */
  onToken: ((name: string) => void) | undefined;
}) {
  const t = useTranslations("boards.board.element");
  const said = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const drag = useRef<{ x: number; from: string; now: string } | null>(null);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);

  const fit = tokensFor(property, tokens);
  const standing = value ? standingOf(property, value, tokens) : null;
  const token = standing?.is === "token" ? tokens.find((one) => one.name === standing.name) : null;
  const worth = token ? worthOf(token, tokens) : (value ?? undefined);
  const cell = layout === "cell";
  const shown =
    standing?.is === "token" && !(cell && worth)
      ? short(standing.name)
      : bare(written(worth ?? value ?? ""));
  const colour = COLOURS.has(property);
  const linked = draft === null && standing?.is === "token";
  const loose = standing?.is === "loose" && draft === null ? standing : null;
  const closest = loose && !cell ? loose.closest : null;
  // A length says itself; a colour or a face, by the name the project gave it.
  const worthy = (one: Token) => {
    const length = worthOf(one, tokens) ?? "";
    return measureOf(property, length) ? bare(length) : short(one.name);
  };

  const forget = () => {
    clearTimeout(rest.current);
    setDraft(null);
    setRefused(false);
  };
  const giveUp = () => {
    forget();
    onTry(null);
  };
  const write = (next: string | null) => {
    if (next === (value ?? null)) return giveUp();
    forget();
    onCommit(next);
  };
  const commit = () => {
    if (draft === null) return;
    const typed = draft.trim();
    if (typed === shown) return giveUp();
    if (typed === "") return write(null);
    const next = readTyped(property, typed, worth, tokens);
    if (next === null) setRefused(true);
    else write(next);
  };
  const nudged = (from: string, steps: number) => {
    const measure = measureOf(property, from);
    // Letters alone may be set closer than they are drawn.
    return measure && stepped(measure, steps, property === "letter-spacing" ? -Infinity : 0);
  };

  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") commit();
    if (event.key === "Escape") giveUp();
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const from = draft === null ? worth : readTyped(property, draft.trim(), worth, tokens);
    const steps = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1);
    const next = nudged(from ?? "", steps);
    if (!next) return;
    event.preventDefault();
    setDraft(bare(next));
    onTry(next);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => write(next), KEYS_REST_MS);
  };

  const draggable = !disabled && worth !== undefined && measureOf(property, worth) !== null;
  const grab = (event: PointerEvent<HTMLElement>) => {
    if (!draggable || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, from: worth, now: worth };
  };
  const pull = (event: PointerEvent<HTMLElement>) => {
    const held = drag.current;
    if (!held) return;
    const steps = Math.round((event.clientX - held.x) / DRAG_STEP) * (event.shiftKey ? 10 : 1);
    const next = nudged(held.from, steps) ?? held.from;
    if (next === held.now) return;
    held.now = next;
    setDraft(bare(next));
    onTry(next);
  };
  const letGo = () => {
    const held = drag.current;
    drag.current = null;
    if (held && held.now !== held.from) write(held.now);
    else if (held) giveUp();
  };

  const handle = {
    onPointerDown: grab,
    onPointerMove: pull,
    onPointerUp: letGo,
    onPointerCancel: () => {
      drag.current = null;
      giveUp();
    },
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        {cell ? null : (
          <span
            aria-hidden
            className={cn(
              "w-20 shrink-0 truncate type-label text-muted-foreground select-none",
              draggable && "cursor-ew-resize touch-none",
            )}
            {...handle}
          >
            {label}
          </span>
        )}
        <div className="group/value relative flex min-w-0 flex-1 items-center">
          {colour && worth ? (
            <Swatch color={worth} className="pointer-events-none absolute start-2 size-4" />
          ) : null}
          {cell && draggable ? (
            <span
              aria-hidden
              title={label}
              className={cn(
                "absolute start-0 grid h-full w-4 cursor-ew-resize touch-none place-items-center text-muted-foreground",
                UNDER_POINTER,
              )}
              {...handle}
            >
              <MoveHorizontal className="size-3" />
            </span>
          ) : null}
          <Input
            aria-label={label}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={refused || undefined}
            aria-describedby={loose ? said : undefined}
            placeholder={value === null ? t("mixed") : cell ? "0" : t("unset")}
            title={token ? `${short(token.name)} ${worth ?? ""}`.trim() : undefined}
            className={cn(
              "h-(--size-input-sm)",
              cell && "bg-transparent px-4 text-center",
              !cell && fit.length > 0 && "pe-8",
              colour && worth && "ps-8",
              linked && (cell ? "text-info-text" : "bg-info-tint text-info-text"),
              loose && (cell ? "text-warning-text" : "bg-warning-tint text-warning-text"),
              closest && (colour ? "pe-20" : "pe-28"),
            )}
            value={draft ?? shown}
            onChange={(event) => {
              clearTimeout(rest.current);
              setRefused(false);
              setDraft(event.target.value);
            }}
            onBlur={commit}
            onKeyDown={keys}
          />
          {loose ? (
            <span id={said} className="sr-only">
              {t("loose")}
            </span>
          ) : null}
          <div className="absolute end-0 flex items-center">
            {closest ? (
              <Hint label={t("useToken", { name: `${worthy(closest)} · ${short(closest.name)}` })}>
                <Button
                  variant="ghost"
                  size="xs"
                  className="max-w-20 bg-background text-warning-text shadow-raised hover:bg-background hover:text-foreground dark:bg-secondary-hover dark:hover:bg-secondary-hover"
                  disabled={disabled}
                  onClick={() => write(`var(${closest.name})`)}
                >
                  <span className="truncate">
                    {colour ? short(closest.name) : t("useToken", { name: worthy(closest) })}
                  </span>
                </Button>
              </Hint>
            ) : null}
            {fit.length > 0 ? (
              <DropdownMenu>
                <Hint label={t("tokens", { name: label })}>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={disabled}
                        className={cn(
                          "me-1 text-muted-foreground hover:bg-transparent aria-expanded:bg-transparent",
                          cell && "me-0",
                          !closest && UNDER_POINTER,
                        )}
                      />
                    }
                  >
                    <ChevronDown aria-hidden />
                  </DropdownMenuTrigger>
                </Hint>
                <DropdownMenuContent align="end" className="max-h-72 w-56">
                  {token && onToken ? (
                    <DropdownMenuItem className="mb-2" onSelect={() => onToken(token.name)}>
                      <SwatchBook aria-hidden />
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {t("editToken", { name: short(token.name) })}
                      </span>
                    </DropdownMenuItem>
                  ) : null}
                  {fit.map((one) => (
                    <DropdownMenuItem key={one.name} onSelect={() => write(`var(${one.name})`)}>
                      {colour ? <Swatch color={worthOf(one, tokens)} className="size-4" /> : null}
                      <span className="min-w-0 flex-1 truncate">{short(one.name)}</span>
                      {colour ? null : (
                        <span className="max-w-1/2 truncate type-caption text-muted-foreground">
                          {worthOf(one, tokens)}
                        </span>
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>
      </div>
      {refused ? (
        <p
          role="alert"
          className={cn("type-caption text-destructive-text", cell ? "text-center" : "ps-22")}
        >
          {t(colour ? "noColour" : "noValue")}
        </p>
      ) : null}
    </div>
  );
}
