"use client";

import type { CommentDTO, ThreadDTO } from "@app/types/modules/comments/dto";
import { COMMENT_LIMITS } from "@app/types/modules/comments/limits";
import { Bot } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { getInitials, hashColor } from "@/lib/format";

export const authorOf = (comment: CommentDTO | undefined, gone: string) =>
  comment?.author.name ?? gone;

/** CMT-13, CMT-14: the element a thread is about, in words, or that its screen lost it. */
export function About({ element }: { element: ThreadDTO["element"] }) {
  const t = useTranslations("comments.element");
  const kinds = useTranslations("common.element");
  if (!element) return null;
  const kind = kinds(element.kind);
  const name = element.words ? t("named", { kind, words: element.words }) : kind;
  return (
    <span className="break-words type-caption text-muted-foreground">
      {element.lost ? t("lost", { name }) : name}
    </span>
  );
}

export function Remark({ comment }: { comment: CommentDTO }) {
  const t = useTranslations("comments.board");
  const { ago } = useRelativeTime();
  const name = comment.author.name ?? t("gone");
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-full type-caption"
        style={{
          backgroundColor: hashColor(comment.author.id ?? comment.id),
          color: "var(--color-avatar-foreground)",
        }}
      >
        {comment.author.agent ? <Bot className="size-4" /> : getInitials(name)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="type-body-strong">{name}</span>
          {comment.author.agent ? (
            <span className="type-caption text-muted-foreground">
              {t("agent.via", { agent: comment.author.agent })}
            </span>
          ) : null}
          <time dateTime={comment.createdAt} className="type-caption text-muted-foreground">
            {ago(comment.createdAt)}
          </time>
        </p>
        <p className="whitespace-pre-wrap break-words type-body">{comment.body}</p>
      </div>
    </li>
  );
}

/** A field and its button: a remark written, sent by the button or by ⌘↵. */
export function Write({
  label,
  placeholder,
  submit,
  pending,
  onSend,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  submit: string;
  pending: boolean;
  onSend: (body: string) => Promise<boolean>;
  autoFocus?: boolean;
}) {
  const [body, setBody] = useState("");
  const send = async () => {
    const text = body.trim();
    if (text.length < COMMENT_LIMITS.bodyMin || pending) return;
    if (await onSend(text)) setBody("");
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        value={body}
        maxLength={COMMENT_LIMITS.body}
        rows={2}
        // The field a pin opens is where the person writes next.
        autoFocus={autoFocus}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <Button type="submit" size="sm" className="self-end" pending={pending}>
        {submit}
      </Button>
    </form>
  );
}
