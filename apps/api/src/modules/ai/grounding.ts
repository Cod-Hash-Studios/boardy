import type { ProposalField } from "@app/types";
import { type AiProposalValue, type AiSourceSpan, aiText } from "@app/types";

/**
 * The model quotes the passage a value comes from, and the code, not the model, locates it. A quote
 * the material does not hold leaves the value unsourced, and the review shows it so.
 */

/** Searches field by field in the order sent. */
export function sourceOf(
  quote: string,
  material: Readonly<Record<string, string>>,
  sends: readonly string[],
): AiSourceSpan | null {
  const passage = quote.trim();
  if (passage.length === 0) return null;
  for (const field of sends) {
    const text = material[field] ?? "";
    let start = text.indexOf(passage);
    if (start < 0) start = text.toLowerCase().indexOf(passage.toLowerCase());
    if (start >= 0) return { kind: "text", material: field, start, end: start + passage.length };
  }
  return null;
}

export function groundedValues(
  proposal: { fields: Record<string, ProposalField>; order: readonly string[] },
  answer: Record<string, { value: string | string[]; quote: string }>,
  material: Readonly<Record<string, string>>,
  sends: readonly string[],
): AiProposalValue[] {
  return proposal.order.flatMap((field) => {
    const proposed = answer[field];
    if (!proposed) return [];
    return [
      {
        field,
        // Branded as model text for every screen (`ai-text.ts`).
        value: Array.isArray(proposed.value) ? proposed.value.map(aiText) : aiText(proposed.value),
        source: sourceOf(proposed.quote, material, sends),
        sensitive: proposal.fields[field]?.sensitive ?? true,
      },
    ];
  });
}
