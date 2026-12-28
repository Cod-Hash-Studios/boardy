import type { BoardNodeDTO } from "@app/types/modules/boards/dto";
import type { PageChangesInput } from "@app/types/modules/boards/inputs";
import { REFERENCES_SECTION } from "@app/types/modules/library/pinned";
import { newIdempotencyKey } from "../../idempotency";
import { changePage, getBoard } from "../boards/service";
import { uploadBoardFile } from "../screens/service";

const HEIGHT = 320;
const GAP = 40;
/** Under the section's name. */
const TOP = 80;

export interface PictureToPlace {
  /** The reference's own id, which its picture on the board takes. */
  id: string;
  width: number;
  height: number;
  file: () => Promise<Blob>;
}

interface Place {
  boardId: string;
  organization: string;
}

/** The board's first page, its section of references, and what stands in it. */
async function sectionOf({ boardId, organization }: Place) {
  const { page } = await getBoard(boardId, undefined, { organization });
  const section = page.nodes.find(
    ({ kind, name, parentId }) =>
      kind === "section" && parentId === null && name === REFERENCES_SECTION,
  );
  const held = section ? page.nodes.filter(({ parentId }) => parentId === section.id) : [];
  return { page, section, held };
}

/** The addresses of the pictures placed, by their reference's id: what a dropped one shows again. */
export async function placedPictures(place: Place): Promise<Record<string, string>> {
  const { held } = await sectionOf(place);
  return Object.fromEntries(
    held.flatMap(({ id, object }) =>
      object?.kind === "image" && object.url ? [[id, object.url]] : [],
    ),
  );
}

/** One at a time: two dropped together would each make the section, or take the same place in it. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = turn.then(work);
  turn = done.catch(() => undefined);
  return done;
}

/** Right of what the section holds already, in one row, each at one height and its own width. */
function row(pictures: readonly PictureToPlace[], from: number) {
  let x = from;
  return pictures.map((picture) => {
    const w = Math.round((HEIGHT * picture.width) / picture.height);
    const box = { picture, x, w };
    x += w + GAP;
    return box;
  });
}

/**
 * STA-09: the pictures on the board, in a section of their own. Asked again, it places what is
 * missing alone: each is found by its reference's id.
 */
export function placePictures(place: Place, pictures: readonly PictureToPlace[]): Promise<void> {
  return inTurn(() => placeMissing(place, pictures));
}

async function placeMissing(place: Place, pictures: readonly PictureToPlace[]): Promise<void> {
  const { page, section, held } = await sectionOf(place);
  const there = new Set(held.map(({ id }) => id));
  const missing = pictures.filter(({ id }) => !there.has(id));
  if (missing.length === 0) return;
  const origin = section ?? { id: crypto.randomUUID(), x: 0, y: 0, w: 0, h: 0 };
  const right = Math.max(origin.x, ...held.map(({ x, w }: BoardNodeDTO) => x + w));
  const boxes = row(missing, right + GAP);
  const files = await Promise.all(
    // One whose placing then fails names nothing: the store lets it go after a day.
    missing.map(async ({ file }) =>
      uploadBoardFile(place.boardId, await file(), {
        idempotencyKey: newIdempotencyKey(),
        organization: place.organization,
      }),
    ),
  );
  const last = boxes.at(-1);
  const w = Math.max(origin.w, last ? last.x + last.w + GAP - origin.x : 0);
  const h = Math.max(origin.h, TOP + HEIGHT + GAP);
  const box = { id: origin.id, x: origin.x, y: origin.y, w, h };
  const changes: PageChangesInput["changes"] = [
    section
      ? { op: "resize", ...box }
      : { op: "create", kind: "section", parentId: null, name: REFERENCES_SECTION, ...box },
    ...boxes.map(({ picture, x, w }, at) => ({
      op: "create" as const,
      kind: "object" as const,
      id: picture.id,
      parentId: origin.id,
      object: { kind: "image" as const, fileKey: files[at]?.fileKey ?? "" },
      x,
      y: origin.y + TOP,
      w,
      h: HEIGHT,
    })),
  ];
  await changePage(page.id, changes, {
    idempotencyKey: newIdempotencyKey(),
    organization: place.organization,
  });
}

/** A reference taken back: its picture leaves the board, if it was there. */
export function removePicture(place: Place, id: string): Promise<void> {
  return inTurn(() => takeOff(place, id));
}

async function takeOff(place: Place, id: string): Promise<void> {
  const { page, held } = await sectionOf(place);
  if (!held.some((node) => node.id === id)) return;
  await changePage(page.id, [{ op: "remove", id }], {
    idempotencyKey: newIdempotencyKey(),
    organization: place.organization,
  });
}
