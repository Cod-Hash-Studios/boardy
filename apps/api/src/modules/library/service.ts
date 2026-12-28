import type { LibraryCardDTO, LibraryReferenceDTO } from "@app/types/modules/library/dto";
import type { SearchLibraryInput } from "@app/types/modules/library/inputs";
import { notFound } from "../../common/errors";
import { type Entry, library, type PictureSize } from "./catalogue";
import { ranked } from "./ranking";

type Library = Awaited<ReturnType<typeof library>>;

function cardOf(held: Library, entry: Entry, embed: PictureSize | null): LibraryCardDTO {
  const { id, title, site, url, by, kinds, types, device, style, colours, width, height, keep } =
    entry;
  const address = (size: PictureSize) => held.picture(id, size)?.address ?? null;
  const bytes = embed && held.picture(id, embed)?.bytes;
  return {
    id,
    title,
    site,
    url,
    by: by ?? null,
    kinds,
    types,
    device,
    style,
    colours,
    width,
    height,
    keep,
    pictures: {
      small: address("small") ?? "",
      medium: address("medium") ?? "",
      large: address("large") ?? "",
      phone: address("phone"),
    },
    data: bytes ? Buffer.from(bytes).toString("base64") : null,
  };
}

/** LIB-01 to LIB-05: the references nearest to what is asked, the best first. */
export async function searchLibrary({
  embed,
  ...sought
}: SearchLibraryInput): Promise<LibraryCardDTO[]> {
  const held = await library();
  return ranked(held.entries, sought).map((entry) => cardOf(held, entry, embed ? "small" : null));
}

/** LIB-06: one, with what may be kept of it and its recipe. */
export async function readReference(id: string, embed = false): Promise<LibraryReferenceDTO> {
  const held = await library();
  const entry = held.entries.find((one) => one.id === id);
  if (!entry) throw notFound("The library has no such reference");
  const { for: trades, type, seen, recipe } = entry;
  return {
    ...cardOf(held, entry, embed ? "large" : null),
    for: trades,
    type,
    seen,
    recipe,
  };
}

/** A picture's bytes by the name its address ends with, for the origin that serves them. */
export async function libraryPicture(name: string): Promise<Uint8Array | null> {
  return (await library()).named(name);
}
