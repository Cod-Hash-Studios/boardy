import type { BoardPlayDTO } from "@app/types/modules/boards/dto";
import type { ScreenVersionDTO } from "@app/types/modules/versions/dto";
import { VERSION_LIMITS } from "@app/types/modules/versions/limits";
import { notFound } from "../../common/errors";
import type { Grant } from "../../db/tenant";
import type { Caller } from "../auth";
import { flowsOf, requireBoard } from "../boards";
import { prototypeThen, screensById, screensThen, type VersionFiles } from "../screens";
import { toVersionDTO } from "./mappers";
import { erasedOf, findVersion, versionsOfScreen } from "./queries";
import { without } from "./snapshot";

/** A version played, and one screen through them all (HIS-09): `./service.ts` keeps and restores them. */

const versionGone = () => notFound("No such version", "VERSION_NOT_FOUND");
const screenGone = () => notFound("No such screen", "SCREEN_NOT_FOUND");

async function heldBy(grant: Grant, id: string) {
  const row = await findVersion(grant, id);
  return row && { row, snapshot: without(row.snapshot, await erasedOf(grant, row.boardId)) };
}

/** Filled into `screens`: what a version's address serves, less what was deleted for good since. */
export async function filesOfVersion(grant: Grant, id: string): Promise<VersionFiles | null> {
  const held = await heldBy(grant, id);
  return (
    held && {
      screens: new Map(held.snapshot.screens.map((screen) => [screen.path, screen])),
      parts: held.snapshot.parts
        ? new Map(held.snapshot.parts.map((part) => [part.path, part]))
        : null,
    }
  );
}

/** A version's page played as it was, the page asked for or its first. */
export async function playVersion(
  caller: Caller,
  id: string,
  pageId: string | undefined,
): Promise<BoardPlayDTO> {
  const { grant } = caller;
  const held = await heldBy(grant, id);
  if (!held) throw versionGone();
  const { row, snapshot } = held;
  const { board, access } = await requireBoard(caller, row.boardId, "view", versionGone);
  const pages = [...snapshot.pages].sort((a, b) => a.position - b.position);
  const page = pages.find((one) => one.id === pageId) ?? pages[0];
  if (!page) throw versionGone();
  // In the board's order, as `screensOfPages` reads them.
  const places = snapshot.screens
    .filter((screen) => screen.pageId === page.id)
    .sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  const { screens, prototype } = await prototypeThen(grant, board, {
    versionId: id,
    places,
    parts: snapshot.parts,
    paths: new Set(snapshot.screens.map(({ path }) => path)),
  });
  return {
    boardId: board.id,
    pageId: page.id,
    screens,
    prototype: access === "edit" ? prototype : { ...prototype, broken: [] },
    flows: flowsOf(
      snapshot.nodes.filter((node) => node.pageId === page.id && node.kind !== "object"),
      places,
    ),
  };
}

/** The versions kept of a screen's board, the newest first, each with the screen as it was. */
export async function screenVersions(
  caller: Caller,
  screenId: string,
): Promise<ScreenVersionDTO[]> {
  const { grant } = caller;
  const [screen] = await screensById(grant, [screenId]);
  if (!screen) throw screenGone();
  const { board } = await requireBoard(caller, screen.boardId, "view", screenGone);
  // One more than told: the oldest told is compared with it.
  const rows = await versionsOfScreen(grant, board.id, screenId, VERSION_LIMITS.ofScreen + 1);
  const told = rows.slice(0, VERSION_LIMITS.ofScreen);
  const held = told.flatMap(({ id, place }) => (place ? [{ versionId: id, place }] : []));
  const shown = await screensThen(grant, board, held);
  const byVersion = new Map(held.map(({ versionId }, index) => [versionId, shown[index]]));
  return told.map((row, index) => {
    const before = rows[index + 1];
    return {
      ...toVersionDTO(row),
      changed: before !== undefined && row.place?.sha256 !== before.place?.sha256,
      screen: byVersion.get(row.id) ?? null,
    };
  });
}
