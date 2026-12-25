import { z } from "zod";

/** The AI endpoints' keys. The callbacks' secret stays in `modules/ai/env.ts`. */
export const AI_VARIABLES = {
  /**
   * `<endpoint>=<key>`, comma-separated, for `AI_ENDPOINTS`. Outside production a missing
   * key gets the dev stand-in. In production its tasks warn at boot and fail `unavailable`,
   * unless their policy line is `required`, which refuses the boot.
   */
  AI_API_KEYS: z
    .string()
    .optional()
    .transform((value, context) => {
      const keys: Record<string, string> = {};
      for (const entry of (value ?? "").split(",")) {
        if (!entry.trim()) continue;
        const match = /^\s*([a-z0-9-]+)=(.+)$/.exec(entry);
        const key = match?.[2]?.trim();
        if (!match?.[1] || !key) {
          context.addIssue({
            code: "custom",
            message: "AI_API_KEYS entries are <endpoint>=<key>, the endpoint in lowercase",
          });
          return z.NEVER;
        }
        keys[match[1]] = key;
      }
      return keys;
    }),
};
