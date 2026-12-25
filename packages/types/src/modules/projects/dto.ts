import { z } from "zod";
import { SHARE_ACCESS } from "../access/enums";
import { LOGO_IMAGE_TYPES } from "./enums";
import { PROJECT_LIMITS } from "./limits";

/** A colour as the app stores one: `#rrggbb`, lower case. */
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/);

/** A base64 text's length for `bytes` bytes. */
const base64Chars = (bytes: number) => Math.ceil(bytes / 3) * 4;

/**
 * A logo's image as a `data:` URL, which an `<img>` reads with no request: one of
 * `LOGO_IMAGE_TYPES`, in base64, up to `PROJECT_LIMITS.logoImageBytes`. The API checks its bytes
 * are the image it declares.
 */
export const logoImageSchema = z
  .string()
  .max(`data:image/x-icon;base64,`.length + base64Chars(PROJECT_LIMITS.logoImageBytes))
  .regex(
    new RegExp(
      `^data:(${LOGO_IMAGE_TYPES.map((type) => type.replace("/", "\\/")).join("|")});base64,[A-Za-z0-9+/]+={0,2}$`,
    ),
  );

/** A project's logo: its colour, and over it an image when it has one, else its name's first letter. */
export const projectLogoSchema = z
  .object({ color: hexColorSchema, image: logoImageSchema.nullable() })
  .meta({ id: "ProjectLogoDTO" });
export type ProjectLogoDTO = z.infer<typeof projectLogoSchema>;

export const projectSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    logo: projectLogoSchema,
    /** The boards the reader may open, the people on it, the agents linked to it. */
    figures: z.object({
      boards: z.int().nonnegative(),
      people: z.int().nonnegative(),
      agents: z.int().nonnegative(),
    }),
    /** `null` for a guest who sees it through a board shared, not the project (PRJ-07). */
    myAccess: z.enum(SHARE_ACCESS).nullable(),
    revision: z.int().positive(),
  })
  .meta({ id: "ProjectDTO" });
export type ProjectDTO = z.infer<typeof projectSchema>;

/**
 * A project's design rules, `rules.md` to its agents (`docs/features/agents/agent-links.md`, "The
 * brief"): `sha256` null while none is written.
 */
export const projectRulesSchema = z
  .object({ path: z.literal("rules.md"), text: z.string(), sha256: z.string().nullable() })
  .meta({ id: "ProjectRulesDTO" });
export type ProjectRulesDTO = z.infer<typeof projectRulesSchema>;
