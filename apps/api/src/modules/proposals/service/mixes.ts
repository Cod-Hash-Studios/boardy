import type {
  MixedFrom,
  ProposalDifference,
  ProposalDTO,
  ProposalMixDTO,
} from "@app/types/modules/proposals/dto";
import { MIX_LAYERS, type MixLayer } from "@app/types/modules/proposals/enums";
import type { CreateMixInput, MixRecipe, ReadMixQuery } from "@app/types/modules/proposals/inputs";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { checkRevision } from "../../../common/revision";
import { type Grant, withTransaction } from "../../../db/tenant";
import type { Caller } from "../../auth";
import { type BoardRow, requireBoard } from "../../boards";
import {
  assertRoomFor,
  boardFileUrl,
  boundedText,
  readHtml,
  type ScreenRead,
  type ScreenRow,
  storeFile,
  tokenOf,
  versionsOf,
} from "../../screens";
import { groundOf } from "../ground";
import { type Mixed, mixed } from "../mix";
import {
  differencesOf,
  findProposal,
  type Kept,
  keptOn,
  lockBehind,
  type ProposalPageRow,
  type ProposalRow,
  type ProposalScreenValues,
  pageOfProposal,
  proposalsBehind,
  screensOfProposals,
  type Target,
} from "../queries";
import { refused, weightOf } from "../write";
import { partOf, proposalGone } from "./common";
import { holdRead, insertUnderLetter, screensBehind } from "./proposals";

/** The proposal each layer of a mix is taken from. */
function takenFrom({ block, ...layers }: MixRecipe): Map<MixLayer, string> {
  const all: Partial<Record<MixLayer, string>> = { ...layers, block: block?.split(".")[0] };
  return new Map(MIX_LAYERS.flatMap((layer) => (all[layer] ? [[layer, all[layer]] as const] : [])));
}

/** A screen as it is, its file read once it is what the mix is put on. */
interface Live {
  id: string;
  versions: readonly string[];
  html: () => Promise<string>;
}

/** One screen of a mix, and the file it is put on; `null` for a screen none of them changes. */
async function mixedOn(
  grant: Grant,
  live: Live,
  recipe: MixRecipe,
  {
    pages,
    mood,
    kept,
  }: {
    pages: ReadonlyMap<string, ProposalPageRow>;
    /** Of every screen of the mix: one its proposal knew nothing of is no exception. */
    mood: ProposalDifference["mood"];
    kept: readonly Kept[];
  },
) {
  const from = takenFrom(recipe);
  const of = (layer: MixLayer) => pages.get(from.get(layer) ?? "");
  // The file its layout stands on, else its words'; what another names and it lacks is said lost.
  const lead = of("layout") ?? of("content") ?? of("block") ?? of("mood");
  if (!lead) return null;
  const place = { screenId: lead.targetScreenId, sectionId: lead.sectionId };
  const ground = groundOf(live, lead, place, kept);
  const [layout, content] = [of("layout"), of("content")];
  const [, blockScreen, blockId] = recipe.block?.split(".") ?? [];
  const made = mixed("html" in ground ? await ground.html() : await readHtml(grant, ground.key), {
    file: layout?.fileKey ? await readHtml(grant, layout.fileKey) : null,
    layout: layout ? partOf(layout.difference, live.id).layout : [],
    content: content ? partOf(content.difference, live.id).content : [],
    mood,
    block:
      (blockScreen === live.id &&
        of("block")?.difference.layout.find(
          (one) => one.screenId === live.id && one.id === blockId,
        )) ||
      null,
  });
  const elements = new Map(
    [...pages.values()].flatMap((page) => page.elements.map((one) => [one.id, one] as const)),
  );
  return { made, ground, elements };
}

/** PRP-18: a screen's file as several proposals of its board mixed show it, for the screens' origin. */
export async function mixPage(
  grant: Grant,
  { html, versions, boardId, screenId, recipe }: ScreenRead & { recipe: MixRecipe },
): Promise<string | null> {
  const ids = [...new Set(takenFrom(recipe).values())];
  const rows = await Promise.all(
    ids.map((proposalId) => pageOfProposal(grant, { boardId, proposalId, screenId })),
  );
  const pages = new Map(rows.flatMap((row) => (row ? [[row.proposalId, row] as const] : [])));
  const live = { id: screenId, versions, html: async () => html };
  const ambiance = recipe.mood === undefined ? null : await findProposal(grant, recipe.mood);
  if (recipe.mood !== undefined && ambiance?.boardId !== boardId) return null;
  const [moods, kept] = await Promise.all([
    differencesOf(grant, ambiance ? [ambiance.id] : []),
    keptOn(grant, [screenId]),
  ]);
  const mood = moods.get(ambiance?.id ?? "")?.mood ?? {};
  const on = await mixedOn(grant, live, recipe, { pages, mood, kept });
  return on?.made.html ?? null;
}

interface PlaceMixed {
  target: Target;
  behind: ProposalRow[];
  /** What each proposal behind the place that is open, or taken from, changes. */
  pages: ProposalPageRow[];
  screens: readonly ScreenRow[];
  on: ({ screen: ScreenRow } & NonNullable<Awaited<ReturnType<typeof mixedOn>>>)[];
}

/** A place's screens mixed as asked, each proposal named being one that stands behind it. */
async function placeMixed(
  grant: Grant,
  board: BoardRow,
  {
    screen,
    section,
    ...recipe
  }: MixRecipe & { screen?: string | undefined; section?: string | undefined },
): Promise<PlaceMixed> {
  const { target, screens } = await screensBehind(
    grant,
    board,
    section === undefined ? { screenId: screen ?? "" } : { sectionId: section },
  );
  const behind = await proposalsBehind(grant, target);
  const taken = new Set(takenFrom(recipe).values());
  if ([...taken].some((id) => behind.every((row) => row.id !== id))) throw proposalGone();
  const ids = behind.flatMap((row) => (row.state === "open" || taken.has(row.id) ? row.id : []));
  const [rows, differences, kept] = await Promise.all([
    screensOfProposals(grant, ids),
    differencesOf(grant, ids),
    keptOn(grant, target),
  ]);
  const mood = differences.get(recipe.mood ?? "")?.mood ?? {};
  const pages = rows.flatMap((row): ProposalPageRow[] => {
    const difference = differences.get(row.proposalId);
    const { screenId: targetScreenId, sectionId } = behind.find(
      (one) => one.id === row.proposalId,
    ) ?? {
      screenId: null,
      sectionId: null,
    };
    return difference ? [{ ...row, difference, targetScreenId, sectionId }] : [];
  });
  const on = await Promise.all(
    screens.map(async (row) => {
      const mine = new Map(
        pages.flatMap((page) =>
          page.screenId === row.id && taken.has(page.proposalId)
            ? [[page.proposalId, page] as const]
            : [],
        ),
      );
      const live = {
        id: row.id,
        versions: versionsOf(row),
        html: () => readHtml(grant, row.fileKey),
      };
      const one = await mixedOn(grant, live, recipe, { pages: mine, mood, kept });
      return one ? [{ screen: row, ...one }] : [];
    }),
  );
  return { target, behind, pages, screens, on: on.flat() };
}

/** PRP-18: a place's proposals mixed as asked, and the blocks that may be taken from them. */
export async function readMix(
  caller: Caller,
  boardId: string,
  query: ReadMixQuery,
): Promise<ProposalMixDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const { behind, pages, screens, on } = await placeMixed(grant, board, query);
  const { screen: _screen, section: _section, ...recipe } = query;
  const taken = new Set(takenFrom(recipe).values());
  const read = behind.flatMap((row) => (taken.has(row.id) ? row.revision : [])).join(".");
  const token = tokenOf(grant, board);
  const open = new Set(behind.flatMap((row) => (row.state === "open" ? row.id : [])));
  return {
    screens: on.map(({ screen, made, elements }) => ({
      id: screen.id,
      path: screen.path,
      title: screen.title,
      lost: made.lost.flatMap((id) => {
        const one = elements.get(id);
        return one ? { kind: one.kind, words: one.words } : [];
      }),
      // Another address once one of them or the screen changed: a frame showing it loads it again.
      url: boardFileUrl(
        token,
        `${screen.path}?${new URLSearchParams({ ...recipe, r: `${read}.${screen.contentRevision}` })}`,
      ),
    })),
    blocks: pages.flatMap((page) =>
      open.has(page.proposalId) && screens.some((screen) => screen.id === page.screenId)
        ? page.difference.layout.flatMap(({ screenId, id }) => {
            const one = screenId === page.screenId && page.elements.find((each) => each.id === id);
            return one
              ? [{ proposalId: page.proposalId, screenId, id, kind: one.kind, words: one.words }]
              : [];
          })
        : [],
    ),
  };
}

/** What a mix says it is made of, by letter, each with what was taken from it. */
function originOf(recipe: MixRecipe, behind: readonly ProposalRow[]): MixedFrom[] {
  const from = [...takenFrom(recipe)];
  return behind.flatMap(({ id, letter, name }) => {
    const layers = from.flatMap(([layer, proposalId]) => (proposalId === id ? layer : []));
    return layers.length > 0 ? [{ letter, name, layers }] : [];
  });
}

/** PRP-18: a mix written as one proposal more behind its place, which says what it is made of. */
export async function createMix(
  caller: Caller,
  boardId: string,
  { name, revisions, ...asked }: CreateMixInput,
): Promise<ProposalDTO> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "edit");
  const { target, behind, on } = await placeMixed(grant, board, asked);
  const taken = [...new Set(takenFrom(asked).values())];
  const asRead = (rows: readonly ProposalRow[]) => {
    for (const id of taken) {
      const row = rows.find((one) => one.id === id);
      if (!row) throw proposalGone();
      const revision = revisions[id];
      if (revision === undefined)
        throw refused(`Send the revision you read of ${row.letter} in \`revisions\``);
      checkRevision({ revision }, row.revision);
    }
  };
  asRead(behind);
  const difference = differenceOf(on);
  const files = new Map(
    on.flatMap(({ screen, made }) =>
      made.file === null
        ? []
        : [[screen.id, boundedText(made.file, SCREEN_LIMITS.htmlBytes)] as const],
    ),
  );
  if (
    files.size === 0 &&
    difference.layout.length + difference.content.length + Object.keys(difference.mood).length === 0
  )
    throw refused("This mix changes nothing: take something from a proposal");
  const sizeBytes = weightOf(difference);
  const sent = [...files.values()].reduce((all, file) => all + file.byteLength, sizeBytes);
  const bytes = on.reduce(
    (all, { screen, ground }) => all + ("key" in ground ? ground.bytes : screen.sizeBytes),
    sent,
  );
  await assertRoomFor(grant, bytes);
  const rows: ProposalScreenValues[] = [];
  for (const { screen, made, ground, elements } of on) {
    const file = files.get(screen.id);
    const whole = file && (await storeFile(grant, "screens.file", file, "text/html"));
    const live = !("key" in ground);
    const named = new Set([...made.layout, ...made.content].map((one) => one.id));
    rows.push({
      screenId: screen.id,
      baseKey: live ? screen.fileKey : ground.key,
      baseSha256: (live ? undefined : ground.versions[0]) ?? screen.fileSha256,
      baseBytes: live ? screen.sizeBytes : ground.bytes,
      fileKey: whole?.key ?? null,
      fileBytes: whole?.bytes ?? 0,
      elements: [...elements.values()].filter((one) => named.has(one.id)),
    });
  }
  const mixedFrom = originOf(asked, behind);
  return withTransaction(async (tx) => {
    await holdRead(grant, board, { read: on.map(({ screen }) => screen), ids: [], bytes }, tx);
    asRead(await lockBehind(grant, target, tx));
    return insertUnderLetter(
      caller,
      board,
      target,
      { values: { name, note: "", difference, sizeBytes, mixedFrom }, on: rows },
      tx,
    );
  });
}

function differenceOf(on: readonly { screen: ScreenRow; made: Mixed }[]) {
  const each = <T>(of: (made: Mixed) => readonly T[]) =>
    on.flatMap(({ screen, made }) => of(made).map((one) => ({ screenId: screen.id, ...one })));
  return {
    mood: { ...on[0]?.made.mood },
    layout: each((made) => made.layout),
    content: each((made) => made.content),
  };
}
