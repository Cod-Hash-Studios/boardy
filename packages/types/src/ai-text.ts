import { z } from "zod";

/**
 * Branded so a screen can tell AI text from the product's own words. The web renders it only
 * through its `AiText` component, and it is minted only through `aiText()`, never a cast.
 */
export const aiTextSchema = z.string().brand<"AiText">();
export type AiText = z.infer<typeof aiTextSchema>;

export function aiText(value: string): AiText {
  return aiTextSchema.parse(value);
}
