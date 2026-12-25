import { z } from "zod";
import { openEnum } from "../../open-enum";
import { COMPONENT_FAULTS, DESIGN_KINDS, DESIGN_SKIPS, TOKEN_KINDS, TOKEN_SKIPS } from "./enums";
import { DESIGN_LIMITS } from "./limits";

/** The custom properties `variables.css` gives every screen, in the order it writes them. */
export const designTokensSchema = z
  .object({
    /** The themes the sheet writes some token again under, by `data-theme`. */
    themes: z.array(z.string()),
    tokens: z.array(
      z.object({
        /** `--green-700` */
        name: z.string(),
        kind: z.enum(TOKEN_KINDS),
        /** As written; empty for one only a theme gives. */
        value: z.string(),
        /** What it is worth under each theme that writes it again. */
        themes: z.record(z.string(), z.string()),
      }),
    ),
    /** The sheet's, as a change of its tokens names it; `null` without a sheet. */
    sha256: z.string().nullable(),
    /** Whether the caller may change the sheet, which every board of the project reads. */
    editable: z.boolean(),
  })
  .meta({ id: "DesignTokensDTO" });
export type DesignTokensDTO = z.infer<typeof designTokensSchema>;

const named = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
/** Written in an attribute as it is: nothing HTML would have it escape. */
const settingValue = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[^"&<>]+$/);

/** Where the project's repository holds a component: what the code a developer is given imports. */
export const repositoryFileSchema = z
  .object({
    /** `components/ui/button.tsx` */
    file: z
      .string()
      .max(200)
      .regex(/^(?!.*\.\.)(?:[\w@()[\].-]+\/)*[\w@()[\].-]+\.(?:tsx|jsx|ts|js)$/),
    /** What the file exports: `Button`. */
    name: z.string().regex(/^[A-Z][A-Za-z0-9]{0,59}$/),
    /** Imported from there, when it is not `@/components/ui/button`. */
    from: z
      .string()
      .regex(/^[@~\w][\w@/.-]{0,199}$/)
      .optional(),
  })
  .meta({ id: "RepositoryFileDTO" });
export type RepositoryFileDTO = z.infer<typeof repositoryFileSchema>;

/** What a component's file declares first: its settings, each with its values, and its states. */
export const componentSpecSchema = z
  .object({
    settings: z
      .record(
        named,
        z
          .object({
            values: z.array(settingValue).min(1).max(DESIGN_LIMITS.settingValues),
            default: settingValue.optional(),
            /** The values a screen shows once at most: its main button's. */
            once: z.array(settingValue).max(DESIGN_LIMITS.settingValues).default([]),
          })
          .refine((one) => one.default === undefined || one.values.includes(one.default))
          .refine((one) => one.once.every((value) => one.values.includes(value))),
      )
      .refine((all) => Object.keys(all).length <= DESIGN_LIMITS.settings)
      .default({}),
    states: z.array(named).max(DESIGN_LIMITS.states).default([]),
    code: repositoryFileSchema.optional(),
  })
  .meta({ id: "ComponentSpecDTO" });
export type ComponentSpecDTO = z.infer<typeof componentSpecSchema>;

export const componentFaultSchema = z
  .object({
    /** `parts/bouton.html` */
    component: z.string(),
    fault: openEnum(COMPONENT_FAULTS),
    /** The setting or the slot asked for. */
    name: z.string().optional(),
    value: z.string().optional(),
    /** What it takes instead. */
    takes: z.array(z.string()).optional(),
  })
  .meta({ id: "ComponentFaultDTO" });
export type ComponentFaultDTO = z.infer<typeof componentFaultSchema>;

/** A board's parts as its components, by name. */
export const componentsSchema = z
  .object({
    components: z.array(
      z.object({
        /** `parts/bouton.html` */
        path: z.string(),
        /** `bouton`, its tag `<cb-bouton>` */
        name: z.string(),
        settings: z.array(
          z.object({
            name: z.string(),
            values: z.array(z.string()),
            default: z.string().nullable(),
            /** The values a screen shows once at most. */
            once: z.array(z.string()),
          }),
        ),
        states: z.array(z.string()),
        /** What it can be given: the names of its slots, the unnamed one apart. */
        slots: z.array(z.string()),
        /** It shows the words it is given. */
        words: z.boolean(),
        /** Its file in the project's repository, `null` when nobody said. */
        code: repositoryFileSchema.nullable(),
        /** What is wrong in its own file. */
        faults: z.array(componentFaultSchema),
        /** A page of the screens' origin showing it with each value and state, for an hour. */
        url: z.url(),
        /** The screens that show it, by themselves or by a part that uses it. */
        screens: z.array(
          z.object({ id: z.uuid(), pageId: z.uuid(), path: z.string(), title: z.string() }),
        ),
      }),
    ),
  })
  .meta({ id: "ComponentsDTO" });
export type ComponentsDTO = z.infer<typeof componentsSchema>;
export type ComponentDTO = ComponentsDTO["components"][number];

/** A component as its file writes it, and each place that uses it by its tag. */
export const componentDetailSchema = z
  .object({
    sha256: z.string(),
    html: z.string(),
    uses: z.array(
      z.object({
        /** The file that holds it: a screen's, or another part's, which then has no title. */
        path: z.string(),
        sha256: z.string(),
        title: z.string().nullable(),
        screenId: z.uuid().nullable(),
        pageId: z.uuid().nullable(),
        /** Its place among the file's elements, as `data-cb-at` counts them. */
        at: z.int().nonnegative(),
        /** The settings it says itself; the others follow the component. */
        settings: z.record(z.string(), z.string()),
        state: z.string().nullable(),
        /** `null` when it holds more than words. */
        words: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: "ComponentDetailDTO" });
export type ComponentDetailDTO = z.infer<typeof componentDetailSchema>;
export type ComponentUseDTO = ComponentDetailDTO["uses"][number];

export const componentChangedSchema = z
  .object({
    /** What undoes it; `null` when nothing differed. */
    id: z.uuid().nullable(),
    /** The file rewritten. */
    files: z.array(z.string()),
    /** The file as it now stands. */
    sha256: z.string(),
  })
  .meta({ id: "ComponentChangedDTO" });
export type ComponentChangedDTO = z.infer<typeof componentChangedSchema>;

/** A screen, a part or an element as a developer keeps it. */
export const designCodeSchema = z
  .object({
    /** React and Tailwind 4: a component, or the element asked for alone. */
    react: z.string(),
    /** What no class says (animations, neighbours, conditions); empty for none. */
    css: z.string(),
    /** As Boardy holds it. */
    html: z.string(),
    /** The components it uses, in the order met. */
    components: z.array(
      z.object({
        /** `parts/bouton.html` */
        path: z.string(),
        /** What the code calls it. */
        name: z.string(),
        code: repositoryFileSchema.nullable(),
      }),
    ),
  })
  .meta({ id: "DesignCodeDTO" });
export type DesignCodeDTO = z.infer<typeof designCodeSchema>;

/** The project's tokens, each way a repository may hold them. */
export const tokenFilesSchema = z
  .object({
    /** `variables.css` as it stands. */
    css: z.string(),
    /** A Tailwind 4 theme, which the code's classes name. */
    tailwind: z.string(),
    json: z.string(),
  })
  .meta({ id: "TokenFilesDTO" });
export type TokenFilesDTO = z.infer<typeof tokenFilesSchema>;

/** What changed on a board since each of its screens was last delivered. */
export const deliverySchema = z
  .object({
    /** The latest delivery of all; `null` before the first. */
    last: z.object({ at: z.iso.datetime(), by: z.string().nullable() }).nullable(),
    /** The board as read here, which a delivery names (`POST /api/v1/boards/{id}/deliveries`). */
    state: z.string(),
    screens: z.array(
      z.object({
        id: z.uuid(),
        pageId: z.uuid(),
        title: z.string(),
        path: z.string(),
        /** `new`: never delivered. */
        state: z.enum(["new", "changed", "same"]),
        deliveredAt: z.iso.datetime().nullable(),
        /** Its own file was written. */
        file: z.boolean(),
        /** The first of the parts it includes that are no longer what they were, and how many more. */
        parts: z.array(z.string()),
        moreParts: z.int().nonnegative(),
        /** The first of the tokens changed that it shows, those told before the others, and how many more. */
        tokens: z.array(z.string()),
        moreTokens: z.int().nonnegative(),
        /** The screen as read here, which its own delivery names. */
        own: z.string(),
      }),
    ),
    /** Delivered once, off the board now. */
    removed: z.array(z.object({ id: z.uuid(), title: z.string() })),
    tokens: z.array(
      z.object({
        name: z.string(),
        /** The theme whose value it is; `null` for the token's own. */
        theme: z.string().nullable(),
        /** `null` for a token the sheet did not have, or has no more. */
        before: z.string().nullable(),
        after: z.string().nullable(),
        /** The screens that name it, by id; `null` when the board is too large to tell. */
        screens: z.array(z.uuid()).nullable(),
      }),
    ),
    /** The tokens changed past those told (`DESIGN_LIMITS.told`). */
    moreTokens: z.int().nonnegative(),
    components: z.array(
      z.object({
        path: z.string(),
        state: z.enum(["new", "changed", "removed"]),
        /** The first of the screens that show it, and how many more. */
        screens: z.array(z.uuid()),
        moreScreens: z.int().nonnegative(),
      }),
    ),
    /** The parts changed past those told (`DESIGN_LIMITS.told`). */
    moreComponents: z.int().nonnegative(),
  })
  .meta({ id: "DeliveryDTO" });
export type DeliveryDTO = z.infer<typeof deliverySchema>;

/** The tokens of the sheet as a change left them. */
export const tokensChangedSchema = z
  .object({
    /** The change, as its undo names it; `null` when the sheet said it already. */
    id: z.uuid().nullable(),
    sha256: z.string(),
  })
  .meta({ id: "TokensChangedDTO" });
export type TokensChangedDTO = z.infer<typeof tokensChangedSchema>;

/** What a file of tokens brings to the project's sheet: shown, or written once `id` names the change. */
export const tokensImportedSchema = z
  .object({
    /** The change, as its undo names it; `null` while nothing is written. */
    id: z.uuid().nullable(),
    /** The sheet's, as a second request names it to write what this one shows; `null` without a sheet. */
    sha256: z.string().nullable(),
    /** The tokens the sheet lacks, the first of them (`DESIGN_LIMITS.importTold`), as below. */
    added: designTokensSchema.shape.tokens,
    changed: z.array(
      z.object({
        name: z.string(),
        kind: z.enum(TOKEN_KINDS),
        /** The theme whose value it is; `null` for those every theme starts from. */
        theme: z.string().nullable(),
        /** `null` where the theme did not change it yet. */
        before: z.string().nullable(),
        after: z.string(),
      }),
    ),
    ignored: z.array(
      z.object({ name: z.string(), theme: z.string().nullable(), why: z.enum(TOKEN_SKIPS) }),
    ),
    /** How many there are of each, and the values the sheet says already. */
    counts: z.object({
      added: z.int().nonnegative(),
      changed: z.int().nonnegative(),
      ignored: z.int().nonnegative(),
      same: z.int().nonnegative(),
    }),
  })
  .meta({ id: "TokensImportedDTO" });
export type TokensImportedDTO = z.infer<typeof tokensImportedSchema>;

/**
 * A screen's page to write in the screens' shell, each value a survey gathers read through a name
 * of its own (`replacedName()`), which says nothing until a style gives it a value.
 */
export const designPreviewSchema = z
  .object({
    document: z.string(),
    /** The shell's address, and where the page's own files are read from. */
    shell: z.url(),
    base: z.url(),
    /** Whether the page reads the project's sheet: a token changes nothing in one that does not. */
    sheet: z.boolean(),
    w: z.number(),
    h: z.number(),
  })
  .meta({ id: "DesignPreviewDTO" });
export type DesignPreviewDTO = z.infer<typeof designPreviewSchema>;

/** A screen's code against what it was when last delivered. */
export const deliveryChangesSchema = z
  .object({
    deliveredAt: z.iso.datetime(),
    /** What differs, in the code's order; empty when its file writes the same code. */
    changes: z.array(
      z.object({
        /** The first line of it in the code now, counted from 1. */
        line: z.int().positive(),
        before: z.array(z.string()),
        after: z.array(z.string()),
      }),
    ),
  })
  .meta({ id: "DeliveryChangesDTO" });
export type DeliveryChangesDTO = z.infer<typeof deliveryChangesSchema>;

/** What some files write in full though a token holds it. */
export const designCheckSchema = z
  .object({
    /** The files that do, in the order asked. */
    files: z.array(
      z.object({
        path: z.string(),
        held: z.array(
          z.object({
            token: z.string(),
            values: z.array(z.object({ value: z.string(), uses: z.int().positive() })),
          }),
        ),
        /** What it asks of a component that is not there. */
        faults: z.array(componentFaultSchema),
        /** The parts it draws again where it could use them. */
        redrawn: z.array(z.object({ component: z.string(), uses: z.int().positive() })),
      }),
    ),
  })
  .meta({ id: "DesignCheckDTO" });
export type DesignCheckDTO = z.infer<typeof designCheckSchema>;

/** Values close enough to be one, and the token that would hold them. */
export const designGroupSchema = z
  .object({
    kind: z.enum(DESIGN_KINDS),
    /** `--green-700`: the sheet's own when it has one that close, else a name to take or change. */
    token: z.string(),
    /** What the token is worth: `#10241b`, `14px`. */
    value: z.string(),
    /** The sheet holds it already. */
    known: z.boolean(),
    /** The places these values are written in full. */
    uses: z.int().nonnegative(),
    /** Those of `uses` written with an opacity, which stay as written. */
    translucent: z.int().nonnegative(),
    files: z.array(z.string()),
    /** Each value as written, whatever its notation, the most used first. */
    values: z.array(z.object({ value: z.string(), uses: z.int().positive() })),
    /** The farthest of them from the token: OKLab's distance for a colour, a share for a length. */
    farthest: z.number(),
  })
  .meta({ id: "DesignGroupDTO" });
export type DesignGroupDTO = z.infer<typeof designGroupSchema>;

/** What is drawn again and again, a component to be. */
export const designBlockSchema = z
  .object({
    /** The words it says, or its tag and classes. */
    name: z.string(),
    uses: z.int().positive(),
    /** Each way it is written, by tag and classes. */
    ways: z.array(z.string()),
    files: z.array(z.string()),
    /** The part it is, or could be: `parts/bouton.html`. */
    component: z.string(),
    /** The board holds that part already. */
    known: z.boolean(),
  })
  .meta({ id: "DesignBlockDTO" });
export type DesignBlockDTO = z.infer<typeof designBlockSchema>;

export const designSurveySchema = z
  .object({
    /** The files read: the screens asked for and the parts they include. */
    files: z.array(z.string()),
    /** Screens not asked for that include one of these parts: a change of it shows there too. */
    beyond: z.array(z.string()),
    /** The distinct values found, grouped or not. */
    distinct: z.object({
      color: z.int().nonnegative(),
      size: z.int().nonnegative(),
      radius: z.int().nonnegative(),
    }),
    groups: z.array(designGroupSchema),
    blocks: z.array(designBlockSchema),
    /** The board's last change that still stands, which its undo takes back. */
    last: z
      .object({ id: z.uuid(), files: z.int().positive(), createdAt: z.iso.datetime() })
      .nullable(),
  })
  .meta({ id: "DesignSurveyDTO" });
export type DesignSurveyDTO = z.infer<typeof designSurveySchema>;

export const designChangeResultSchema = z
  .object({
    /** What undoes it; `null` when no file held any of these values. */
    id: z.uuid().nullable(),
    tokens: z.array(
      z.object({
        token: z.string(),
        /** The places it stands in now. */
        uses: z.int().nonnegative(),
        /** Written in the sheet by this change. */
        added: z.boolean(),
      }),
    ),
    /** The files rewritten. */
    files: z.array(z.string()),
    /** Those that hold one of the values and were left as they are. */
    skipped: z.array(z.object({ path: z.string(), why: z.enum(DESIGN_SKIPS) })),
  })
  .meta({ id: "DesignChangeResultDTO" });
export type DesignChangeResultDTO = z.infer<typeof designChangeResultSchema>;

export const designUndoneSchema = z
  .object({
    /** The files as they were before the change. */
    files: z.array(z.string()),
    /** Those written again since, or gone: left as they are. */
    kept: z.array(z.string()),
  })
  .meta({ id: "DesignUndoneDTO" });
export type DesignUndoneDTO = z.infer<typeof designUndoneSchema>;

/** What a kit brought to a board. */
export const designBroughtSchema = z
  .object({
    /** The components added, by their names. */
    components: z.array(z.string()),
    /** The tokens added to the project's sheet. */
    tokens: z.array(z.string()),
    /** The files of the screens added. */
    screens: z.array(z.string()),
    /** What stood already under one of these paths, left as it was. */
    kept: z.array(z.string()),
  })
  .meta({ id: "DesignBroughtDTO" });
export type DesignBroughtDTO = z.infer<typeof designBroughtSchema>;

/** The boards components may be taken from, and what changed there since some were (DSG-22). */
export const designLibrarySchema = z
  .object({
    /** The other boards the caller may look at that hold components, the last changed first. */
    boards: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        project: z.string(),
        components: z.int(),
      }),
    ),
    /** The components here whose original changed since they were taken. */
    changed: z.array(
      z.object({
        name: z.string(),
        /** Their file here, which a take names to write over it. */
        sha256: z.string(),
        /** It was changed here too. */
        edited: z.boolean(),
        from: z.object({ id: z.uuid(), name: z.string() }),
      }),
    ),
  })
  .meta({ id: "DesignLibraryDTO" });
export type DesignLibraryDTO = z.infer<typeof designLibrarySchema>;

/** What was taken from another board. */
export const designTakenSchema = z
  .object({
    /** What undoes the components written over, `null` when none was. */
    id: z.uuid().nullable(),
    /** The components added, those they use included, by their names. */
    components: z.array(z.string()),
    /** Those written over, as asked. */
    replaced: z.array(z.string()),
    /** The tokens added to the project's sheet. */
    tokens: z.array(z.string()),
    /** The files of the images added to the project. */
    images: z.array(z.string()),
    /**
     * What stood here under one of these names, written otherwise, a file by its path or a token by
     * its name: left as it was.
     */
    kept: z.array(z.string()),
  })
  .meta({ id: "DesignTakenDTO" });
export type DesignTakenDTO = z.infer<typeof designTakenSchema>;
