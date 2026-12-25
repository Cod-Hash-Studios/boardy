import { z } from "zod";
import { sha256Schema } from "../../inputs";
import { LOCALES } from "../../platform";
import { isStyleValue, partNameSchema, screenPathSchema } from "../screens/inputs";
import { SCREEN_LIMITS } from "../screens/limits";
import { repositoryFileSchema } from "./dto";
import { DESIGN_KITS, type DesignKind } from "./enums";
import { DESIGN_LIMITS } from "./limits";

/** The screens read: those named, a section's, a page's, else the whole board's. */
export const designSurveyQuerySchema = z.object({
  page: z.uuid().optional(),
  section: z.uuid().optional(),
  /** `home.html,cart.html` */
  screens: z
    .string()
    .transform((list) => list.split(","))
    .pipe(z.array(screenPathSchema).min(1).max(DESIGN_LIMITS.files))
    .optional(),
});
export type DesignScope = z.output<typeof designSurveyQuerySchema>;

const filePathSchema = z.union([
  screenPathSchema,
  z
    .templateLiteral(["parts/", z.string()])
    .refine(
      (path) => partNameSchema.safeParse(path.slice("parts/".length)).success,
      "A part's path is like parts/nav.html",
    ),
]);

/** `home.html,parts/nav.html`; one that stands no longer is left out. */
export const designCheckQuerySchema = z.object({
  files: z
    .string()
    .transform((list) => list.split(","))
    .pipe(z.array(filePathSchema).min(1).max(DESIGN_LIMITS.checked)),
});

/** The file a developer is given as code, whole or one element of it, as `data-cb-at` counts them. */
export const designCodeQuerySchema = z.object({
  file: filePathSchema,
  at: z.coerce.number().int().nonnegative().optional(),
});
export type DesignCodeQuery = z.output<typeof designCodeQuerySchema>;

/** `?file=home.html`: the screen whose code is compared. */
export const deliveryChangesQuerySchema = designCodeQuerySchema.pick({ file: true });

/** `#0e2219`, `rgb(16 36 27)`, `14px`: judged where it is read. */
const written = z.string().trim().min(1).max(100);

/** A text the undo keeps, in a column that holds neither a null character nor half of one. */
const kept = z.string().regex(/^[^\0\p{Surrogate}]*$/u, "A text of whole characters");

const tokenNameSchema = z
  .string()
  .max(DESIGN_LIMITS.tokenName)
  .regex(/^--[\w-]+$/);

/** A line of a survey taken, its token's name and its value the caller's own to change. */
export const designLineSchema = z.object({
  /**
   * A length's name says its kind: `--text-15`, `--radius-8`. One the sheet holds is named as it is
   * there; a new one in lowercase letters, digits and dashes.
   */
  token: tokenNameSchema,
  value: written,
  /** The values it replaces beside its own. */
  from: z.array(written).max(DESIGN_LIMITS.values).default([]),
});
export type DesignLine = z.output<typeof designLineSchema>;

export const designChangeSchema = z.object({
  page: z.uuid().optional(),
  section: z.uuid().optional(),
  screens: z.array(screenPathSchema).min(1).max(DESIGN_LIMITS.files).optional(),
  lines: z.array(designLineSchema).min(1).max(DESIGN_LIMITS.lines),
});
export type DesignChangeInput = z.output<typeof designChangeSchema>;

/** A theme added: `dark`, as a screen names it in `data-theme`. */
export const themeNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/);
/** One the sheet holds, whatever its author called it. */
export const heldThemeSchema = z
  .string()
  .max(100)
  .regex(/^[\w-]+$/);

/** The tokens of the project's sheet given other values under one theme, or a theme added. */
export const tokensChangeSchema = z
  .object({
    /** The sheet's, as it was read. */
    sha256: sha256Schema,
    /** `null` for the values every theme starts from. */
    theme: heldThemeSchema.nullable(),
    /** Adds the theme, with the values of this one; `null` for the values every theme starts from. */
    from: heldThemeSchema.nullable().optional(),
    values: z
      .record(
        tokenNameSchema,
        z.string().trim().min(1).max(300).refine(isStyleValue, "One value, no address"),
      )
      .refine((values) => Object.keys(values).length <= DESIGN_LIMITS.lines)
      .default({}),
  })
  .refine(({ from, theme }) => from === undefined || themeNameSchema.safeParse(theme).success, {
    path: ["theme"],
    message: "A theme added is called like night: a letter, then letters, digits and dashes",
  });
export type TokensChangeInput = z.output<typeof tokensChangeSchema>;

/** Tokens brought from elsewhere to the project's sheet: shown first, then written as shown. */
export const tokensImportSchema = z.object({
  /** A Tailwind 4 theme, a sheet of variables, or JSON as the Design Tokens Community Group writes it. */
  text: kept.min(1).max(DESIGN_LIMITS.importBytes),
  /** The theme its values are for where it names none; `null` for those every theme starts from. */
  theme: heldThemeSchema.nullable().default(null),
  /** The sheet's as the answer showed it, `null` without one: what was shown is written. */
  sha256: sha256Schema.nullable().optional(),
});
export type TokensImportInput = z.output<typeof tokensImportSchema>;

/** A kit put on a board: its names and its words in one language, its screens on one page. */
export const designKitSchema = z.object({
  kit: z.enum(DESIGN_KITS),
  locale: z.enum(LOCALES),
  /** The board's first by default. */
  pageId: z.uuid().optional(),
});
export type DesignKitInput = z.output<typeof designKitSchema>;

/** `?file=home.html`: the screen an effect is shown on. */
export const designPreviewQuerySchema = z.object({ file: screenPathSchema });

/** The name a preview reads a value written in full through: `--cb-was-size-14_5`. */
export const replacedName = (kind: DesignKind, value: string): string =>
  `--cb-was-${kind}-${value.replace(/^#|px$/g, "").replaceAll(".", "_")}`;

/** `bouton`, its file `parts/bouton.html`. */
const componentNameSchema = z
  .string()
  .refine((name) => partNameSchema.safeParse(`${name}.html`).success);
export const componentParamSchema = z.object({ id: z.uuid(), name: componentNameSchema });

/** Components taken from another board, each as it stands there. */
export const designTakeSchema = z.object({
  /** The board they are taken from. */
  from: z.uuid(),
  components: z
    .array(
      z.object({
        name: componentNameSchema,
        /** The file it is written over here, as it was seen; without it, one that stands stays. */
        over: sha256Schema.optional(),
      }),
    )
    .min(1)
    .max(DESIGN_LIMITS.taken)
    .refine((all) => new Set(all.map((one) => one.name)).size === all.length, "Each one once"),
});
export type DesignTakeInput = z.output<typeof designTakeSchema>;

/** Each setting's value, `null` to leave it to the component, or to none. */
const settings = z.record(z.string().max(40), z.string().max(60).nullable());

/** Where a component changes: in one use, in what its uses follow, or in its own file. */
export const componentChangeSchema = z.discriminatedUnion("where", [
  z.object({
    where: z.literal("here"),
    path: filePathSchema,
    /** The file's, as it was read; the component's own for the others. */
    sha256: sha256Schema,
    at: z.int().nonnegative(),
    settings: settings.default({}),
    state: z.string().max(40).nullable().optional(),
    words: kept.max(DESIGN_LIMITS.words).optional(),
  }),
  z.object({ where: z.literal("everywhere"), sha256: sha256Schema, settings }),
  /** Where the project's repository holds it, `null` to say nothing of it. */
  z.object({
    where: z.literal("code"),
    sha256: sha256Schema,
    code: repositoryFileSchema.nullable(),
  }),
  z.object({
    where: z.literal("original"),
    sha256: sha256Schema,
    html: kept.max(SCREEN_LIMITS.partBytes),
  }),
]);
export type ComponentChangeInput = z.output<typeof componentChangeSchema>;
