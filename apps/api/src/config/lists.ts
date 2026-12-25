import { z } from "zod";

/** A comma-separated variable, entries trimmed, empty ones dropped. */
export const csvList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
