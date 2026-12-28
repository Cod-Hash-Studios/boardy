"use client";

import { ArrowUp, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import type { Picked } from "./picture";
import "./references.css";

/**
 * The one field a piece of work is asked in: what the person wants, in their words alone, and over
 * them what goes with these words, small, each taken out by a press. What is attached never writes in
 * the sentence: it is the agent's to read.
 *
 * It holds nothing: the words and what goes with them are its caller's. `marks` are the agents that
 * can draw, drawn by the caller, since they belong to a module.
 */
export function ReferenceField({
  words,
  onWords,
  onWordsLeft,
  label,
  placeholder,
  picked = [],
  onRemove,
  marks,
  onAdd,
  add,
  send,
  onSend,
  ready,
  pending = false,
  line = false,
  field,
}: {
  words: string;
  onWords: (words: string) => void;
  /** The person is done with the words for now. */
  onWordsLeft?: () => void;
  /** The field's name, for who does not see it. */
  label: string;
  placeholder?: string;
  picked?: readonly Picked[];
  /** Absent, what goes with the words is shown and stays. */
  onRemove?: (id: string) => void;
  marks?: ReactNode;
  /** The plus: an image from the person's machine. */
  onAdd?: () => void;
  /** What stands in the plus's place, where it opens more than the machine's images. */
  add?: ReactNode;
  /** What the round button does, in words. */
  send: string;
  /** Absent, the button submits the form it stands in. */
  onSend?: () => void;
  ready: boolean;
  pending?: boolean;
  /** An answer rather than a piece of work: one line, whose button says what it does. */
  line?: boolean;
  /** What a form spreads on its control. */
  field?: ComponentProps<"textarea">;
}) {
  const t = useTranslations("common.references");

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // A line of its own takes Shift; a key that composes a letter sends nothing.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!ready || pending) return;
    if (onSend) onSend();
    else event.currentTarget.form?.requestSubmit();
  }

  return (
    <div className="pocket" data-line={line || undefined}>
      <div className="pocket-face panel-surface">
        <Attached picked={picked} onRemove={onRemove} />
        <Textarea
          aria-label={label}
          {...field}
          rows={line ? 1 : 2}
          className="pocket-area"
          placeholder={placeholder}
          value={words}
          onChange={(event) => onWords(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={(event) => {
            field?.onBlur?.(event);
            onWordsLeft?.();
          }}
        />
        <div className="pocket-tools">
          {add}
          {onAdd && (
            <Hint label={t("addImage")}>
              <Button
                size="icon"
                variant="ghost"
                className="pocket-add"
                aria-label={t("addImage")}
                onClick={onAdd}
              >
                <Plus aria-hidden="true" />
              </Button>
            </Hint>
          )}
          {marks}
          {line ? (
            <Button className="pocket-say" pending={pending} disabled={!ready} onClick={onSend}>
              {send}
            </Button>
          ) : (
            <Hint label={send}>
              <Button
                size="icon"
                type={onSend ? "button" : "submit"}
                className="pocket-send"
                data-ready={ready || undefined}
                aria-label={send}
                disabled={!ready}
                pending={pending}
                onClick={onSend}
              >
                <ArrowUp aria-hidden="true" />
              </Button>
            </Hint>
          )}
        </div>
      </div>
    </div>
  );
}

/** What goes with the words, in a row: pictures as they are, addresses by their site. */
export function Attached({
  picked,
  onRemove,
}: {
  picked: readonly Picked[];
  onRemove?: ((id: string) => void) | undefined;
}) {
  const t = useTranslations("common.references");
  if (picked.length === 0) return null;
  return (
    <ul className="attached" aria-label={t("attached")}>
      {picked.map((one) => (
        <li
          key={one.id}
          data-attached={one.id}
          className={one.kind === "link" ? "attached-link" : "attached-picture"}
        >
          {one.kind === "link" ? (
            <span className="truncate">{one.title}</span>
          ) : (
            <span
              role="img"
              aria-label={one.title}
              className="attached-shown"
              style={one.src ? { backgroundImage: `url(${JSON.stringify(one.src)})` } : undefined}
            />
          )}
          {onRemove && (
            <Hint label={t("remove", { title: one.title })}>
              <button
                type="button"
                className="attached-out touch-target focus-visible:focus-ring focus-visible:ring-ring"
                aria-label={t("remove", { title: one.title })}
                onClick={() => onRemove(one.id)}
              >
                <X aria-hidden="true" />
              </button>
            </Hint>
          )}
        </li>
      ))}
    </ul>
  );
}
