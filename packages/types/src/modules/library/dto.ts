import { z } from "zod";
import { LIBRARY_DEVICES, LIBRARY_KINDS, LIBRARY_TYPES } from "./enums";

const colour = z.string().regex(/^#[0-9a-f]{6}$/);
const share = z.number().min(0).max(100);

/** One thing to keep of a reference: a part of its picture, in hundredths of it, or a colour. */
export const libraryKeepSchema = z
  .union([
    z.object({
      id: z.string(),
      label: z.string(),
      area: z.object({ x: share, y: share, w: share, h: share }),
    }),
    z.object({ id: z.string(), label: z.string(), swatch: colour }),
  ])
  .meta({ id: "LibraryKeep" });

/** A reference as a list shows it. The site's name and its address go wherever its picture goes (LIB-10). */
export const libraryCardSchema = z
  .object({
    id: z.string(),
    /** What it shows, as one would say it to somebody who cannot see it. */
    title: z.string(),
    site: z.string(),
    url: z.url({ protocol: /^https$/ }),
    /** Who made it, when known. */
    by: z.string().nullable(),
    kinds: z.array(z.enum(LIBRARY_KINDS)),
    /** What its screen is for, the first of them above all. */
    types: z.array(z.enum(LIBRARY_TYPES)).min(1).max(3),
    /** What its main picture is drawn for. */
    device: z.enum(LIBRARY_DEVICES),
    /** What sets its look, in a few words each. */
    style: z.array(z.string()),
    colours: z.array(colour),
    width: z.int().positive(),
    height: z.int().positive(),
    keep: z.array(libraryKeepSchema),
    /** Addresses kept for good: another picture has another one. `phone` for those seen on one. */
    pictures: z.object({
      small: z.string(),
      medium: z.string(),
      large: z.string(),
      phone: z.string().nullable(),
    }),
    /** The picture itself, a WebP in base64, when asked. */
    data: z.string().nullable(),
  })
  .meta({ id: "LibraryCardDTO" });
export type LibraryCardDTO = z.infer<typeof libraryCardSchema>;

export const libraryReferenceSchema = libraryCardSchema
  .extend({
    /** The trades it suits. */
    for: z.array(z.string()),
    /** Its typefaces, and what each writes. */
    type: z.string(),
    /** The day it was looked at. */
    seen: z.iso.date(),
    /** How it is made, in measures: what to do again, never its words, its brand nor its images. */
    recipe: z.string(),
  })
  .meta({ id: "LibraryReferenceDTO" });
export type LibraryReferenceDTO = z.infer<typeof libraryReferenceSchema>;
