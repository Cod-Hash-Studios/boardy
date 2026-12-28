import type { PlayScreenDTO, PrototypeDTO } from "@app/types/modules/boards/dto";
import { eachOf } from "../../../common/each-of";
import type { Grant } from "../../../db/tenant";
import { versionToken } from "../addresses";
import { type Loads, loadsIn } from "../html";
import { toPlayThen } from "../mappers";
import {
  loadsOfParts,
  type ScreenRow,
  screensById,
  type VersionPart,
  type VersionPlace,
} from "../queries";
import { READS, readHtml, tokenOf } from "./common";
import { prototypeOf } from "./loads";

type Board = { id: string; projectId: string };

const nowOf = async (grant: Grant, places: readonly VersionPlace[]) =>
  new Map(
    (await screensById(grant, [...new Set(places.map(({ id }) => id))])).map((row) => [
      row.id,
      row,
    ]),
  );

const playedThen = (
  grant: Grant,
  board: Board,
  {
    versionId,
    place,
    now,
  }: { versionId: string; place: VersionPlace; now?: ScreenRow | undefined },
) =>
  toPlayThen(
    {
      version: versionToken({
        organizationId: grant.organizationId,
        boardId: board.id,
        projectId: board.projectId,
        versionId,
      }),
      board: tokenOf(grant, board),
    },
    place,
    now,
  );

/** Screens as versions of their board held them (HIS-09), in the order given. */
export async function screensThen(
  grant: Grant,
  board: Board,
  held: readonly { versionId: string; place: VersionPlace }[],
): Promise<PlayScreenDTO[]> {
  const now = await nowOf(
    grant,
    held.map(({ place }) => place),
  );
  return held.map((one) => playedThen(grant, board, { ...one, now: now.get(one.place.id) }));
}

/**
 * A page's prototype as a version held it. The links and the states of a file still shown are kept
 * with it; those of another are read in it.
 */
export async function prototypeThen(
  grant: Grant,
  board: Board,
  {
    versionId,
    places,
    parts,
    paths,
  }: {
    versionId: string;
    places: readonly VersionPlace[];
    /** Absent of a version made before they were kept. */
    parts: readonly VersionPart[] | undefined;
    /** Every screen's path in it, its other pages' too. */
    paths: ReadonlySet<string>;
  },
): Promise<{ screens: PlayScreenDTO[]; prototype: PrototypeDTO }> {
  const [now, partsNow] = await Promise.all([
    nowOf(grant, places),
    loadsOfParts(grant, [board.id]),
  ]);
  const known = new Map<string, Loads>();
  for (const { loads, fileSha256 } of [...now.values(), ...partsNow])
    if (loads?.sha256 === fileSha256) known.set(fileSha256, loads);
  const unread = [
    ...new Map(
      [...places, ...(parts ?? [])]
        .filter(({ sha256 }) => !known.has(sha256))
        .map((file) => [file.sha256, file]),
    ).values(),
  ];
  await eachOf(unread, READS, async ({ fileKey, sha256 }) => {
    known.set(sha256, loadsIn(await readHtml(grant, fileKey), sha256));
  });
  const loadsOf = (sha256: string) => ({ loads: known.get(sha256) ?? null, fileSha256: sha256 });
  return {
    screens: places.map((place) =>
      playedThen(grant, board, { versionId, place, now: now.get(place.id) }),
    ),
    prototype: await prototypeOf(
      places.map((place) => ({
        id: place.id,
        path: place.path,
        boardId: board.id,
        parts: place.parts,
        starts: now.get(place.id)?.starts ?? false,
        ...loadsOf(place.sha256),
      })),
      parts?.map(({ path, sha256 }) => ({ boardId: board.id, path, ...loadsOf(sha256) })) ??
        partsNow,
      async () => paths,
    ),
  };
}
