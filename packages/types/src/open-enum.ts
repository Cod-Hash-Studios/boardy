import { z } from "zod";

/**
 * A response enum that may grow and that a client shows but never switches over, so a new value
 * is not a breaking change. It may be empty in a fork, and then accepts nothing.
 */
export function openEnum<const T extends readonly string[]>(values: T) {
  return z.enum(values).meta({ "x-open-enum": true });
}
