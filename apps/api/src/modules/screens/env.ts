import { z } from "zod";
import { mintedSecret } from "../../config/secrets";

/** Declared here and nowhere else, listed by `config/env.ts`, and named in `.env.example`. */
export const SCREENS_ENV = {
  /**
   * The screens' own origin (`screens.<domain>`): every screen, part, asset, font and variables
   * sheet is served from it alone, sandboxed, so a screen's script never runs on the app's origin. Locally, a port of its own.
   */
  SCREENS_ORIGIN: z.url().default("http://localhost:3003"),
  /** The port the API serves the screens' origin on; the platform routes `SCREENS_ORIGIN` to it. */
  SCREENS_PORT: z.coerce.number().int().min(1).max(65535).default(3003),
  /** Signs each address of the screens' origin. Unset outside production, one is derived. */
  SCREENS_SIGNING_SECRET: mintedSecret(),
  /** Whom a person calls once their organization is full, said to them and to their agents. Unset, no one is named. */
  BOUNDS_PHONE: z
    .string()
    .trim()
    .regex(/^\+\d[\d ]{6,18}\d$/, "An international number, +41 …")
    .optional(),
};
