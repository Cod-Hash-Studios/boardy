"use client";

import { type AiText as AiTextValue, LIMITS } from "@app/types";
import { SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { createContext, type ReactNode, useContext } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { type Block, type Inline, parseBlocks, parseInline } from "./markdown";

/**
 * The one way AI text reaches the screen.
 * `data-ai-generated` is the label's machine-readable twin.
 */

const Grouped = createContext(false);

export function AiLabel({ className }: { className?: string }) {
  const t = useTranslations("common.ai");
  return (
    <Badge variant="outline" className={cn("gap-1", className)}>
      <SparklesIcon aria-hidden />
      {t("label")}
    </Badge>
  );
}

/** Labels a group of AI values once. Each `AiText` inside drops its own label. */
export function AiGenerated({
  title,
  children,
  className,
}: {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-ai-generated="" className={cn("flex flex-col gap-(--spacing-stack)", className)}>
      <div className="flex flex-wrap items-center gap-(--spacing-field)">
        {title}
        <AiLabel />
      </div>
      <Grouped.Provider value={true}>{children}</Grouped.Provider>
    </div>
  );
}

export function AiText({
  text,
  format = "plain",
  className,
}: {
  /** Lines render as a list. */
  text: AiTextValue | readonly AiTextValue[];
  /** A text longer than `LIMITS.aiMarkdownChars` shows as plain even in `markdown`. */
  format?: "plain" | "markdown";
  className?: string;
}) {
  const grouped = useContext(Grouped);
  return (
    <div
      data-ai-generated=""
      className={cn("flex flex-col gap-(--spacing-field) type-body", className)}
    >
      {grouped ? null : <AiLabel className="self-start" />}
      <Content text={text} format={format} />
    </div>
  );
}

function Content({
  text,
  format,
}: {
  text: AiTextValue | readonly AiTextValue[];
  format: "plain" | "markdown";
}) {
  const markdown =
    format === "markdown" &&
    (typeof text === "string" ? text.length : text.join("").length) <= LIMITS.aiMarkdownChars;
  if (typeof text === "string")
    return markdown ? (
      <Blocks blocks={parseBlocks(text)} />
    ) : (
      <p className="whitespace-pre-wrap">{text}</p>
    );
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5">
      {text.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines are fixed for this render.
        <li key={index}>
          <InlineNodes nodes={markdown ? parseInline(line) : [{ kind: "text", text: line }]} />
        </li>
      ))}
    </ul>
  );
}

/** The plain string an AI text becomes once a person takes it as their own, such as a draft put in a field. */
export function adoptAiText(text: AiTextValue | readonly AiTextValue[]): string {
  return typeof text === "string" ? `${text}` : text.join("\n");
}

export function editedFrom(text: AiTextValue | readonly AiTextValue[], typed: string): boolean {
  return adoptAiText(text) !== typed;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <div className="flex flex-col gap-(--spacing-field)">
      {blocks.map((block, index) => blockOf(block, index))}
    </div>
  );
}

function blockOf(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case "heading":
      // A strong line, not a heading: the page's outline is the product's, not the model's.
      return (
        <p key={key} className="type-body-strong">
          <InlineNodes nodes={block.children} />
        </p>
      );
    case "code":
      return (
        <pre key={key} className="overflow-x-auto rounded-control bg-muted p-3 type-code">
          <code>{block.text}</code>
        </pre>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          key={key}
          className={cn("flex flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.entries.map((entry, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the entries are fixed for this render.
            <li key={at}>
              <InlineNodes nodes={entry} />
            </li>
          ))}
        </List>
      );
    }
    case "paragraph":
      return (
        <p key={key}>
          {block.lines.map((line, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines are fixed for this render.
            <span key={at}>
              {at > 0 && <br />}
              <InlineNodes nodes={line} />
            </span>
          ))}
        </p>
      );
  }
}

function InlineNodes({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, index) => inlineOf(node, index));
}

function inlineOf(node: Inline, key: number): ReactNode {
  switch (node.kind) {
    case "text":
      return <span key={key}>{node.text}</span>;
    case "code":
      return (
        <code key={key} className="rounded-item bg-muted px-1 type-code">
          {node.text}
        </code>
      );
    case "strong":
      return (
        <strong key={key}>
          <InlineNodes nodes={node.children} />
        </strong>
      );
    case "em":
      return (
        <em key={key}>
          <InlineNodes nodes={node.children} />
        </em>
      );
  }
}
