import type { LibraryCardDTO, LibraryReferenceDTO } from "@app/types/modules/library/dto";
import { LIBRARY_LIMITS } from "@app/types/modules/library/limits";
import { call, type MadeIn } from "../../api-client";
import type { LibrarySought } from "./keys";

/** Every reference that answers, up to the library's whole: a wall is scrolled, never paged. */
export async function searchLibrary(
  { words, kind, type, device, colour }: LibrarySought,
  options: MadeIn,
): Promise<LibraryCardDTO[]> {
  const { data } = await call(
    "GET /api/v1/library",
    {
      query: {
        limit: String(LIBRARY_LIMITS.answered),
        ...(words ? { words: words.slice(0, LIBRARY_LIMITS.words) } : {}),
        ...(kind ? { kind } : {}),
        ...(type ? { type } : {}),
        ...(device ? { device } : {}),
        ...(colour ? { colour } : {}),
      },
    },
    options,
  );
  return data;
}

export async function readReference(id: string, options: MadeIn): Promise<LibraryReferenceDTO> {
  const { data } = await call("GET /api/v1/library/{id}", { params: { id }, query: {} }, options);
  return data;
}

/**
 * A reference's large picture, to put on a board (STA-09). Read with its sheet, from the API: the
 * page may show what another origin serves, never read its bytes.
 */
export async function referencePicture(id: string, options: MadeIn): Promise<Blob> {
  const { data } = await call(
    "GET /api/v1/library/{id}",
    { params: { id }, query: { embed: "true" } },
    options,
  );
  if (!data.data) throw new Error(`The library sent no picture of ${id}`);
  return new Blob([Uint8Array.from(atob(data.data), (byte) => byte.charCodeAt(0))], {
    type: "image/webp",
  });
}
