"use client";

import { Bold, Code, ExternalLink, Italic, Link2, Strikethrough } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hint } from "@/components/ui/tooltip";
import { isCommandK, isMac, WORDS_SHORTCUTS } from "../engine/keys";
import { linkOf } from "./marks";
import type { WordsSelected } from "./words-editing";

const ICONS = { bold: Bold, italic: Italic, strike: Strikethrough, code: Code, link: Link2 };

/** Room for the bar over the words, in CSS pixels; under it, the bar goes below them. */
const OVER = 72;

/** How the part of the words selected is written, over it. */
export function WordsBar({
  field,
  at,
  onLeave,
}: WordsSelected & {
  /** The keyboard went from the bar to neither its own fields nor the words. */
  onLeave: () => void;
}) {
  const t = useTranslations("boards.board.words");
  const [linking, setLinking] = useState(false);
  const mac = isMac();
  const isOver = at.top > OVER;
  const askLink = useEffectEvent((event: KeyboardEvent) => {
    if (!isCommandK(event, mac)) return;
    event.preventDefault();
    setLinking(true);
  });
  // In the frame the bar is seen in, not after it: its key may come at once.
  useLayoutEffect(() => {
    const { root } = field;
    root.addEventListener("keydown", askLink);
    return () => root.removeEventListener("keydown", askLink);
  }, [field]);
  const back = () => {
    setLinking(false);
    field.resume();
  };
  return (
    <div
      role="toolbar"
      aria-label={t("bar")}
      data-words-bar=""
      className="absolute z-10 flex gap-1 rounded-surface board-surface p-2"
      style={{
        left: `clamp(8.5rem, ${at.x}px, calc(100% - 8.5rem))`,
        top: isOver ? at.top - 8 : at.bottom + 8,
        transform: `translate(-50%, ${isOver ? "-100%" : "0"})`,
      }}
      onBlur={({ relatedTarget }) => {
        const isKept =
          relatedTarget instanceof Element &&
          relatedTarget.closest("[data-words-bar], [data-board-words]");
        if (!isKept) onLeave();
      }}
      // The words keep the keyboard and what is selected of them.
      onPointerDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
    >
      {linking ? (
        <LinkForm link={at.link} onLink={(link) => field.setLink(link)} onDone={back} />
      ) : (
        <>
          {WORDS_SHORTCUTS.map(({ id: kind, keys }) => {
            const Icon = ICONS[kind];
            const isOn = kind === "link" ? at.link !== "" : at.marked.includes(kind);
            return (
              <Hint
                key={kind}
                label={t(kind)}
                shortcut={mac ? keys.mac.join("") : keys.other.join("+")}
              >
                <Button
                  variant={isOn ? "default" : "ghost"}
                  size="icon-sm"
                  aria-pressed={isOn}
                  onClick={() => (kind === "link" ? setLinking(true) : field.toggle(kind))}
                >
                  <Icon aria-hidden />
                </Button>
              </Hint>
            );
          })}
          {at.link ? (
            <Hint label={t("openLink")}>
              <a
                className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                href={at.link}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink aria-hidden />
              </a>
            </Hint>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The address the words lead to: typed and entered, or taken off once emptied. */
function LinkForm({
  link,
  onLink,
  onDone,
}: {
  link: string;
  onLink: (link: string | null) => void;
  onDone: () => void;
}) {
  const t = useTranslations("boards.board.words");
  const [typed, setTyped] = useState(link);
  const [refused, setRefused] = useState(false);
  return (
    <form
      className="flex w-60 flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        const address = linkOf(typed);
        if (!address && typed.trim() !== "") return setRefused(true);
        onLink(address);
        onDone();
      }}
    >
      <Input
        autoFocus
        inputMode="url"
        aria-label={t("address")}
        aria-invalid={refused}
        aria-describedby={refused ? "words-link-refused" : undefined}
        placeholder="example.com"
        value={typed}
        onChange={(event) => {
          setTyped(event.currentTarget.value);
          setRefused(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onDone();
        }}
      />
      {refused ? (
        <p id="words-link-refused" role="alert" className="text-destructive-text type-caption">
          {t("addressRefused")}
        </p>
      ) : null}
    </form>
  );
}
