import type { PageChangesInput } from "@app/types/modules/boards/inputs";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import {
  besideAll,
  holding,
  isPinned,
  nextIn,
  pinned,
  REFERENCES_SECTION,
} from "@app/types/modules/library/pinned";
import { newIdempotencyKey } from "../../idempotency";
import { changePage, getBoard } from "../boards/service";
import { uploadBoardFile } from "../screens/service";
import { referencePicture } from "./service";

/** What became of it: put there, or there already (LIB-14). */
export type Pin = "put" | "there";

/**
 * A reference put on a board nobody has open (LIB-25): the next place of the section "References" of
 * its first page, its site's name and link under it, as `pin` and a hand put one (LIB-13).
 */
export async function pinReference(
  boardId: string,
  card: LibraryCardDTO,
  organization: string | null,
): Promise<Pin> {
  const { page } = await getBoard(boardId, undefined, { organization });
  const credits = page.nodes.flatMap(({ object }) =>
    object?.kind === "note" ? [object.text] : [],
  );
  if (isPinned(card, credits)) return "there";
  const { fileKey } = await uploadBoardFile(
    boardId,
    await referencePicture(card.id, { organization }),
    { idempotencyKey: newIdempotencyKey(), organization },
  );
  const section = page.nodes.find(
    ({ kind, name, parentId }) =>
      kind === "section" && parentId === null && name === REFERENCES_SECTION,
  );
  const held = section ? page.nodes.filter(({ parentId }) => parentId === section.id) : [];
  const begun = section ?? {
    id: crypto.randomUUID(),
    ...besideAll([...page.nodes, ...page.screens]),
    w: 0,
    h: 0,
  };
  const { image, note, group } = pinned(card, nextIn(begun, held));
  const frame = { id: begun.id, ...holding(begun, [image, note.box]) };
  const on = { op: "create", kind: "object", parentId: begun.id } as const;
  const changes: PageChangesInput["changes"] = [
    section
      ? { op: "resize", ...frame }
      : { op: "create", kind: "section", parentId: null, name: REFERENCES_SECTION, ...frame },
    { ...on, id: crypto.randomUUID(), object: { kind: "image", fileKey, group }, ...image },
    {
      ...on,
      id: crypto.randomUUID(),
      object: { kind: "note", text: note.text, marks: note.marks, group },
      ...note.box,
    },
  ];
  await changePage(page.id, changes, { idempotencyKey: newIdempotencyKey(), organization });
  return "put";
}
