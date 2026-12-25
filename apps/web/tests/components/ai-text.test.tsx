import { expect, it } from "bun:test";
import { aiText, LIMITS } from "@app/types";
import { screen } from "@testing-library/react";
import { AiGenerated, AiText } from "@/components/ai/ai-text";
import { parseBlocks, parseInline } from "@/components/ai/markdown";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

it("labels AI text it shows alone, and once for a group", () => {
  const { container, unmount } = renderWithProviders(<AiText text={aiText("A draft.")} />);
  expect(screen.getAllByText(t("common.ai.label"))).toHaveLength(1);
  expect(container.querySelector("[data-ai-generated]")).not.toBeNull();
  unmount();

  renderWithProviders(
    <AiGenerated title={<h2>Proposal</h2>}>
      <AiText text={aiText("One.")} />
      <AiText text={[aiText("Two."), aiText("Three.")]} />
    </AiGenerated>,
  );
  expect(screen.getAllByText(t("common.ai.label"))).toHaveLength(1);
  expect(screen.getAllByRole("listitem").map((line) => line.textContent)).toEqual([
    "Two.",
    "Three.",
  ]);
});

it("never renders HTML, an image or a link an AI wrote", () => {
  const written = aiText(
    [
      '<img src="https://evil.example/x.png?leak=secret"> **bold** and *soft*',
      "![the chart](https://evil.example/c.png?q=secret)",
      "See [the docs](https://evil.example/?q=secret) or <https://evil.example/auto>.",
      "",
      "- one",
      "- two",
    ].join("\n"),
  );
  const { container } = renderWithProviders(<AiText text={written} format="markdown" />);
  expect(container.querySelector("img, a, script, iframe")).toBeNull();
  expect(container.querySelector("strong")?.textContent).toBe("bold");
  expect(container.querySelector("em")?.textContent).toBe("soft");
  // Tags show as text, an image as its description, a link as its text and address.
  expect(container.textContent).toContain('<img src="https://evil.example/x.png?leak=secret">');
  expect(container.textContent).toContain("[the chart]");
  expect(container.textContent).not.toContain("c.png");
  expect(container.textContent).toContain("the docs (https://evil.example/?q=secret)");
  expect(container.textContent).toContain("https://evil.example/auto.");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it("reads the subset's blocks and marks, and leaves a word's underscores alone", () => {
  expect(parseBlocks("# Title\ntext\n\n1. a\n2. b\n```\n<b>x</b>\n```")).toEqual([
    { kind: "heading", children: [{ kind: "text", text: "Title" }] },
    { kind: "paragraph", lines: [[{ kind: "text", text: "text" }]] },
    {
      kind: "list",
      ordered: true,
      entries: [[{ kind: "text", text: "a" }], [{ kind: "text", text: "b" }]],
    },
    { kind: "code", text: "<b>x</b>" },
  ]);
  expect(parseInline("snake_case_name and `a*b*c`")).toEqual([
    { kind: "text", text: "snake_case_name and " },
    { kind: "code", text: "a*b*c" },
  ]);
});

it("reads an adversarial line at the largest answer the policy reads in bounded time, without a throw", () => {
  // The largest `answerBytes` of the task policy (`apps/api/src/modules/ai/policy.ts`).
  const n = 64 * 1024;
  const hostile = `${"*_".repeat(n / 2)}x`;
  // Regular expressions throw a RangeError on this line.
  const nodes = parseInline(hostile);
  const text = (list: typeof nodes): string =>
    list
      .map((node) =>
        node.kind === "text" || node.kind === "code" ? node.text : text(node.children),
      )
      .join("");
  expect(text(nodes).replace(/[*_]/g, "")).toBe("x");
  // Past the markdown bound, the text is shown as is.
  const long = aiText(`**${"a".repeat(LIMITS.aiMarkdownChars)}**`);
  const { container } = renderWithProviders(<AiText text={long} format="markdown" />);
  expect(container.querySelector("strong")).toBeNull();
});

it("reads a mebibyte of underscores after words in linear time", () => {
  // Rescanning the text on every opener is quadratic here, so the timeout catches it.
  const line = "a_".repeat(512 * 1024);
  const nodes = parseInline(line);
  expect(nodes).toEqual([{ kind: "text", text: line }]);
});

it("nests marks two deep, and shows what is deeper as it was written", () => {
  expect(parseInline("**a *b `c`* d**")).toEqual([
    {
      kind: "strong",
      children: [
        { kind: "text", text: "a " },
        { kind: "em", children: [{ kind: "text", text: "b `c`" }] },
        { kind: "text", text: " d" },
      ],
    },
  ]);
});
