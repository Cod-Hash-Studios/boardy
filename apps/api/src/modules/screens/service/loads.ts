import type { ChangedBoard } from "@app/types";
import type { PrototypeDTO } from "@app/types/modules/boards/dto";
import type { ScreenFaultDTO } from "@app/types/modules/screens/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { enqueue } from "../../../db/jobs";
import type { Grant, Tx } from "../../../db/tenant";
import { liveBoardsOf, lockBoard } from "../../boards";
import { announce } from "../../realtime";
import { knownLoads, type Loads, shownBy } from "../html";
import { drawScreenImageJob } from "../jobs";
import {
  findVariables,
  loadsOfParts,
  loadsOfScreens,
  staleDrawings,
  touchLoading,
} from "../queries";

/**
 * How far behind every written screen a sheet's or an image's redraws wait: past the most screens an
 * organization holds, so a write anywhere is drawn before the rest of a project of hundreds.
 */
const REDRAWS_BEHIND = 10_000;

interface Holding {
  screens: readonly { boardId: string; parts: string[]; loads: Loads | null; fileSha256: string }[];
  parts: readonly { boardId: string; path: string; loads: Loads | null; fileSha256: string }[];
}

/** What each screen loads, by itself or by its parts; `null` when one of these files is not read yet. */
export function loadsWithParts({ screens, parts }: Holding): (ReadonlySet<string> | null)[] {
  const ofPart = new Map(parts.map((part) => [`${part.boardId}/${part.path}`, knownLoads(part)]));
  const shownOn = new Map(
    [...new Set(screens.map((screen) => screen.boardId))].map((boardId) => [
      boardId,
      shownBy(parts.filter((part) => part.boardId === boardId)),
    ]),
  );
  return screens.map((screen) => {
    const shown = shownOn.get(screen.boardId)?.(screen.parts) ?? screen.parts;
    const loads = [
      knownLoads(screen),
      ...shown.map((path) => ofPart.get(`${screen.boardId}/${path}`) ?? missing(path)),
    ];
    return loads.includes(null) ? null : new Set(loads.flatMap((one) => one ?? []));

    // A part the board does not hold loads nothing; one held but not read is not known.
    function missing(path: string): string[] | null {
      return ofPart.has(`${screen.boardId}/${path}`) ? null : [];
    }
  });
}

/** What a board's screens name, each by itself or by the parts it shows, once each. */
function namedBy(
  parts: Holding["parts"],
  what: "links" | "states",
): (screen: Pick<Holding["screens"][number], "loads" | "parts">) => string[] {
  const ofPart = new Map(parts.map((part) => [part.path, part.loads?.[what] ?? []]));
  const shown = shownBy(parts);
  return (screen) => [
    ...new Set([
      ...(screen.loads?.[what] ?? []),
      ...shown(screen.parts).flatMap((path) => ofPart.get(path) ?? []),
    ]),
  ];
}

/** The screens a board's screen links to, by itself or by the parts it shows, by the paths named. */
export const linkedBy = (parts: Holding["parts"]) => namedBy(parts, "links");

/** The links a screen's board holds no screen for, as what does not hold in it (BRD-66). */
export const brokenIn = (paths: readonly string[]): ScreenFaultDTO[] =>
  paths.length > 0
    ? [
        {
          kind: "link_broken",
          named: paths.slice(0, SCREEN_LIMITS.faultsNamed),
          count: paths.length,
        },
      ]
    : [];

/**
 * How a page's prototype goes (PRO-11, PRO-12): the screen it starts at, each link of a screen, or of
 * a part it shows, to another screen of the page, and each to one its board does not hold (BRD-66):
 * `elsewhere` answers which of the paths named are of its other pages. And the states a screen may be
 * shown in (PRO-23).
 */
export async function prototypeOf(
  screens: readonly (Holding["screens"][number] & { id: string; path: string; starts: boolean })[],
  parts: Holding["parts"],
  elsewhere: (paths: string[]) => Promise<ReadonlySet<string>>,
): Promise<PrototypeDTO> {
  const idOf = new Map(screens.map((screen) => [screen.path, screen.id]));
  const linked = linkedBy(parts);
  const statesOf = namedBy(parts, "states");
  const named = screens.flatMap((screen) =>
    linked(screen).map((path) => ({ from: screen.id, path, to: idOf.get(path) })),
  );
  const away = named.filter(({ to }) => to === undefined);
  const held = away.length > 0 ? await elsewhere([...new Set(away.map(({ path }) => path))]) : null;
  return {
    startId: screens.find((screen) => screen.starts)?.id ?? null,
    links: named.flatMap(({ from, to }) => (to !== undefined && to !== from ? [{ from, to }] : [])),
    broken: away.flatMap(({ from, path }) => (held?.has(path) ? [] : [{ from, path }])),
    states: screens.flatMap((screen) => {
      const names = statesOf(screen);
      return names.length > 0 ? [{ id: screen.id, names }] : [];
    }),
  };
}

/** Holds a project's live boards, before the file of its own a write locks: the lock ranks (`../tables.ts`). */
export async function holdBoardsOf(
  grant: Grant,
  projectId: string,
  tx: Tx,
): Promise<ChangedBoard[]> {
  const ids = (await liveBoardsOf(grant, [projectId], tx)).map((board) => board.id).sort();
  for (const id of ids) await lockBoard(grant, id, tx);
  return ids.map((id) => ({ id, projectId }));
}

/**
 * The screens that load a file of the project just written, drawn again: once for
 * several writes in a row (`touchLoading`), behind what was just written elsewhere. A screen whose
 * files are not all read yet is taken for one that loads the sheet, and for none that loads an image.
 */
export async function redrawLoading(
  grant: Grant,
  boards: readonly ChangedBoard[],
  loads: (paths: ReadonlySet<string>) => boolean,
  /** A sheet changes how their frames look, so they are touched; an image, their drawing alone. */
  file: "sheet" | "image",
  tx: Tx,
): Promise<void> {
  const boardIds = boards.map((board) => board.id);
  const screens = await loadsOfScreens(grant, boardIds, tx);
  const parts = await loadsOfParts(grant, boardIds, tx);
  const held = loadsWithParts({ screens, parts });
  const loading = screens.filter((_, index) => {
    const paths = held[index];
    return paths ? loads(paths) : file === "sheet";
  });
  const ids = loading.map((screen) => screen.id);
  const undrawn = await (file === "sheet" ? touchLoading : staleDrawings)(grant, ids, tx);
  await enqueue(
    drawScreenImageJob,
    grant,
    undrawn.map((screenId) => ({ screenId })),
    tx,
    { priorities: undrawn.map((_, index) => -(REDRAWS_BEHIND + index)) },
  );
  if (file === "sheet")
    announce(
      loading.map(({ id, boardId }) => ({
        grant,
        action: "screen.changed",
        targetId: id,
        boards: boards.filter((board) => board.id === boardId),
      })),
    );
}

/** The same for images of the project, by their paths, the sheet's own included. */
export async function redrawShowing(
  grant: Grant,
  projectId: string,
  boards: readonly ChangedBoard[],
  images: readonly string[],
  tx: Tx,
): Promise<void> {
  const sheet = await findVariables(grant, projectId, tx);
  const bySheet = sheet !== null && images.some((path) => knownLoads(sheet)?.includes(path));
  await redrawLoading(
    grant,
    boards,
    (paths) => images.some((path) => paths.has(path)) || (bySheet && paths.has("variables.css")),
    "image",
    tx,
  );
}
