import { existsSync } from "node:fs";
import { join } from "node:path";
import { libraryReferenceSchema } from "@app/types/modules/library/dto";
import { z } from "zod";
import { env } from "../../config/env";

/**
 * The library as it is kept: `apps/api/library`, its catalogue and its pictures, versioned with the
 * code and copied into the image. It is the hosted service's own, and the open repository has none:
 * with no such folder the library is empty and everything else works (LIB-09).
 */
const entrySchema = libraryReferenceSchema
  .omit({ by: true, pictures: true, data: true })
  .extend({ by: z.string().optional() });
export type Entry = z.infer<typeof entrySchema>;

/** Beside the sources, or beside the built image's `dist`, as the screens' fonts are. */
export const LIBRARY_HOME = {
  directory:
    [join(import.meta.dir, "..", "..", "..", "library"), join(process.cwd(), "library")].find(
      (path) => existsSync(join(path, "catalogue.json")),
    ) ?? join(process.cwd(), "library"),
};

const SIZES = { small: "-320", medium: "-640", large: "", phone: "-phone" } as const;
export type PictureSize = keyof typeof SIZES;

interface Picture {
  bytes: Uint8Array;
  /** Its address on the screens' origin, its own digest in it. */
  address: string;
}

interface Library {
  entries: readonly Entry[];
  picture(id: string, size: PictureSize): Picture | null;
  /** A picture by the name its address ends with. */
  named(name: string): Uint8Array | null;
}

const EMPTY: Library = { entries: [], picture: () => null, named: () => null };

async function read(directory: string): Promise<Library> {
  const file = Bun.file(join(directory, "catalogue.json"));
  if (!(await file.exists())) return EMPTY;
  const entries = entrySchema.array().parse(await file.json());
  const pictures = new Map<string, Picture>();
  const names = new Map<string, Uint8Array>();
  await Promise.all(
    entries.flatMap(({ id }) =>
      Object.entries(SIZES).map(async ([size, suffix]) => {
        const held = Bun.file(join(directory, "images", `${id}${suffix}.webp`));
        if (!(await held.exists())) {
          if (size === "phone") return;
          throw new Error(`The library has no ${size} picture of ${id}`);
        }
        const bytes = await held.bytes();
        const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 16);
        const name = `${id}${suffix}.${digest}.webp`;
        names.set(name, bytes);
        pictures.set(`${id} ${size}`, {
          bytes,
          address: new URL(`/library/${name}`, env.SCREENS_ORIGIN).href,
        });
      }),
    ),
  );
  return {
    entries,
    picture: (id, size) => pictures.get(`${id} ${size}`) ?? null,
    named: (name) => names.get(name) ?? null,
  };
}

let held: { directory: string; library: Promise<Library> } | null = null;

/** Read once a process, some 13 MB: what a release holds does not change under it. */
export function library(): Promise<Library> {
  const { directory } = LIBRARY_HOME;
  if (held?.directory !== directory) {
    const reading = { directory, library: read(directory) };
    held = reading;
    // A read that failed is not kept: the next request asks again.
    reading.library.catch(() => {
      if (held === reading) held = null;
    });
  }
  return held.library;
}
