import type { BoardDTO, PageDTO } from "@app/types/modules/boards/dto";
import type { LibraryCardDTO, LibraryReferenceDTO } from "@app/types/modules/library/dto";
import {
  libraryColourSchema,
  libraryDeviceSchema,
  libraryIdSchema,
  libraryWordsSchema,
} from "@app/types/modules/library/inputs";
import {
  besideAll,
  holding,
  isPinned,
  nextIn,
  pinned,
  REFERENCES_SECTION,
} from "@app/types/modules/library/pinned";
import type { BoardFileDTO } from "@app/types/modules/screens/dto";
import { z } from "zod";
import { Names, sectionsOf } from "./names";
import {
  type Api,
  type Asked,
  board,
  boardAt,
  type Content,
  nameOrId,
  sendChanges,
  text,
  tool,
} from "./tool";

/** The library of references, searched, opened and put on a board (`docs/features/library/library.md`). */

const LIBRARY = "/api/v1/library";
/** What a call shows: past it, nobody compares. */
const SHOWN = 8;

/** Whose it is, said wherever a reference is (LIB-10). */
const credit = ({ site, url, by }: LibraryCardDTO) => `${site}${by ? `, by ${by}` : ""}, ${url}`;

const pictureOf = ({ data }: LibraryCardDTO): Content[] =>
  data ? [{ type: "image", data, mimeType: "image/webp" }] : [];

async function found(api: Api, asked: Record<string, string | undefined>): Promise<Content[]> {
  const query = new URLSearchParams({ limit: String(SHOWN), embed: "true" });
  for (const [name, value] of Object.entries(asked)) if (value) query.set(name, value);
  const cards = await api.get<LibraryCardDTO[]>(`${LIBRARY}?${query}`);
  if (cards.length === 0)
    return [text("No reference here for that. Ask your person for a site they like, or go on.")];
  const lines = cards.map(
    (one) => `${one.id}: ${one.title} (${credit(one)}). ${one.style.join(", ")}.`,
  );
  return [
    text(
      `The nearest first, their pictures in the same order. Show your person three, each with its site's name and link, then open the one they keep by its id.\n${lines.join("\n")}`,
    ),
    ...cards.flatMap(pictureOf),
  ];
}

async function opened(api: Api, id: string): Promise<Content[]> {
  const one = await api.get<LibraryReferenceDTO>(`${LIBRARY}/${id}?embed=true`);
  const kept = one.keep.map((part) =>
    "swatch" in part
      ? `- ${part.label}: ${part.swatch}`
      : `- ${part.label}: from ${part.area.x} % across and ${part.area.y} % down, ${part.area.w} × ${part.area.h} %`,
  );
  return [
    text(
      `${one.title} (${credit(one)}), seen on ${one.seen}.
To keep of it, ask which:
${kept.join("\n")}
Colours: ${one.colours.join(", ")}. Type: ${one.type}.
Recipe: ${one.recipe}
Take what your person chose and follow the recipe for it; the words, the brand and the pictures are your person's own, never this site's. pin puts it on their board.`,
    ),
    ...pictureOf(one),
  ];
}

export const references = tool({
  name: "references",
  title: "Find a reference to start from",
  description:
    "Our library of real sites and apps. Asked for a new page, an app or a direction with no reference given, search here first and offer three. `id` opens the one your person keeps: what to keep of it, and the recipe to follow. Take only what they chose; never copy a site's words, brand or images.",
  needs: "read",
  input: z.object({
    words: libraryWordsSchema
      .optional()
      .describe("What they want, as they said it, and which screen."),
    device: libraryDeviceSchema.optional(),
    colour: libraryColourSchema.optional(),
    id: libraryIdSchema.optional(),
  }),
  run: async ({ id, ...asked }, api) => (id ? opened(api, id) : found(api, asked)),
});

export const pin = tool({
  name: "pin",
  title: "Put references on a board",
  description:
    "Puts those your person keeps, by their ids, in the page's section \"References\", each with its site's name and link.",
  needs: "arrange",
  input: z.object({
    board,
    page: nameOrId.optional().describe("The first page without."),
    ids: z.array(libraryIdSchema).min(1).max(SHOWN),
  }),
  run: async ({ board: boardId, page: named, ids }, api) => {
    const pageId = named
      ? await new Names(api, boardId).page(named)
      : (await api.get<BoardDTO>(boardAt(boardId))).pages[0]?.id;
    const page = await api.get<PageDTO>(`/api/v1/pages/${pageId}`);
    const section = sectionsOf(page).find((one) => one.name === REFERENCES_SECTION);
    const held = section ? page.nodes.filter(({ parentId }) => parentId === section.id) : [];
    // The whole page's: a person may have let one go outside the section (LIB-15).
    const credits = page.nodes.flatMap(({ object }) =>
      object?.kind === "note" ? [object.text] : [],
    );
    // Read before anything is sent: an id the library does not hold leaves the board as it was.
    const wanted = await Promise.all(
      [...new Set(ids)].map((id) => api.get<LibraryReferenceDTO>(`${LIBRARY}/${id}?embed=true`)),
    );
    const missing = wanted.filter((one) => !isPinned(one, credits));
    if (missing.length === 0) return [text("There already: nothing changed.")];
    const files = await Promise.all(
      missing.map(({ data }) =>
        api.send<BoardFileDTO>("POST", `${boardAt(page.boardId)}/files`, {
          mediaType: "image/webp",
          data,
        }),
      ),
    );
    const frame = section ?? {
      id: crypto.randomUUID(),
      ...besideAll([...page.screens, ...page.nodes]),
      w: 0,
      h: 0,
    };
    const placed: Parameters<typeof nextIn>[1][number][] = [...held];
    const drawn = missing.flatMap((one, index): Asked[] => {
      const { group, image, note } = pinned(one, nextIn(frame, placed));
      placed.push(image, note.box);
      const at = { op: "create", kind: "object", parentId: frame.id };
      const picture = { kind: "image", fileKey: files[index]?.fileKey, group };
      const credited = { kind: "note", text: note.text, marks: note.marks, group };
      return [
        { ...at, id: crypto.randomUUID(), object: picture, ...image },
        { ...at, id: crypto.randomUUID(), object: credited, ...note.box },
      ].map((change) => ({ from: `ids.${ids.indexOf(one.id)}`, change }));
    });
    const size = { id: frame.id, ...holding(frame, placed) };
    const { notes } = await sendChanges(api, page.id, [
      {
        from: "page",
        change: section
          ? { op: "resize", ...size }
          : { op: "create", kind: "section", parentId: null, name: REFERENCES_SECTION, ...size },
      },
      ...drawn,
    ]);
    return [
      text(
        [`In "${REFERENCES_SECTION}": ${missing.map(({ site }) => site).join(", ")}.`, notes]
          .filter(Boolean)
          .join("\n"),
      ),
    ];
  },
});
