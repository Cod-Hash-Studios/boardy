import {
  libraryColourSchema,
  libraryDeviceSchema,
  libraryIdSchema,
  libraryTypeSchema,
  libraryWordsSchema,
} from "@app/types/modules/library/inputs";
import { firstParam, type UrlParam } from "../../params";
import type { LibrarySought } from "./keys";

/** What the library's address says: what is asked of it, and the reference opened over it. */
export interface LibraryAddress {
  readonly sought: LibrarySought;
  readonly open: string | null;
}

interface Schema<T> {
  safeParse: (value: unknown) => { data?: T | undefined };
}
const read = <T>(schema: Schema<T>, value: UrlParam): T | undefined =>
  schema.safeParse(firstParam(value) ?? undefined).data;

/** Anything the library does not know is as if it were not there. */
export function readLibraryParams(param: (name: string) => UrlParam): LibraryAddress {
  const words = read(libraryWordsSchema, param("q"));
  const type = read(libraryTypeSchema, param("type"));
  const device = read(libraryDeviceSchema, param("device"));
  const colour = read(libraryColourSchema, param("colour"))?.replace("#", "").toLowerCase();
  return {
    sought: {
      ...(words ? { words } : {}),
      ...(type ? { type } : {}),
      ...(device ? { device } : {}),
      ...(colour ? { colour } : {}),
    },
    open: read(libraryIdSchema, param("open")) ?? null,
  };
}

/** The same address written, `?type=&device=&q=&colour=&open=`, each only when it says something. */
export function writeLibraryParams(
  { sought, open }: LibraryAddress,
  search: URLSearchParams,
): void {
  const said = {
    type: sought.type,
    device: sought.device,
    q: sought.words,
    colour: sought.colour,
    open,
  };
  for (const [name, value] of Object.entries(said))
    if (value) search.set(name, value);
    else search.delete(name);
}
