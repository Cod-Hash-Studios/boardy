import type { BoardCopyDTO, CopyDestinationDTO } from "@app/types/modules/screens/dto";
import type { CopyBoardInput } from "@app/types/modules/screens/inputs";
import { SECOND } from "@app/utils/time";
import { eachOf } from "../../../common/each-of";
import { notFound } from "../../../common/errors";
import { opensProject } from "../../../common/reach";
import { enqueue } from "../../../db/jobs";
import { type Grant, withTransaction } from "../../../db/tenant";
import { recordAudit } from "../../audit";
import { type Caller, callerIn } from "../../auth";
import {
  type BoardCopy,
  boardGone,
  insertBoardCopy,
  livePagesOf,
  lockBoard,
  requireBoard,
  shownNodesOf,
} from "../../boards";
import { organizationsOfPerson } from "../../organizations";
import { listProjects } from "../../projects";
import type { ObjectKey, StoragePurpose } from "../../storage";
import { knownLoads, type Loads, loadsIn } from "../html";
import { askPreviews, drawScreenImageJob } from "../jobs";
import { clipOwed, imageStale, inWebp, sharpKeyOf, sharpOwed } from "../mappers";
import {
  assetsOfProject,
  boardFilesByKey,
  findVariables,
  insertBoardFile,
  insertFileRef,
  insertPart,
  insertScreen,
  markBoardFiles,
  partsOfBoard,
  type ScreenDrawing,
  type ScreenRow,
  screensOfBoard,
  upsertAsset,
  upsertVariables,
} from "../queries";
import { spendPlaced } from "./budget";
import {
  assertRoomFor,
  assertWithinBounds,
  copyStored,
  READS,
  readFile,
  requireProject,
  STORES,
} from "./common";

/**
 * Where the caller may write the copy: this organization, or another they belong to. One they do
 * not belong to, and any other for an agent link, answers as no project (0013).
 */
async function destinationOf(caller: Caller, organizationId: string | undefined): Promise<Caller> {
  const there = await callerIn(caller, organizationId ?? caller.grant.organizationId);
  if (!there) throw notFound("No such project", "PROJECT_NOT_FOUND");
  return there;
}

/** A project the caller may create a board in: `edit`, and for a link the project itself in its scope. */
async function requireBoardMaker(there: Caller, projectId: string): Promise<void> {
  await requireProject(there, projectId, "edit");
  if (there.agent && !opensProject(there.agent.scope, projectId))
    throw notFound("No such project", "PROJECT_NOT_FOUND");
}

/**
 * BRD-47: where a board may be copied to. A person reads every organization they belong to, a
 * guest's included, each with the projects of it they may create a board in; one with none is left
 * out. An agent link reads its own organization's, within its scope.
 */
export async function copyDestinations(
  caller: Caller,
  boardId: string,
): Promise<CopyDestinationDTO[]> {
  await requireBoard(caller, boardId, "view");
  const organizations = await organizationsOfPerson(caller.user.id);
  const mine = caller.agent
    ? organizations.filter((one) => one.id === caller.grant.organizationId)
    : organizations;
  const found: CopyDestinationDTO[] = [];
  for (const organization of mine) {
    const there = await callerIn(caller, organization.id);
    if (!there) continue;
    const projects = (await listProjects(there))
      .filter((project) => project.myAccess === "edit")
      .filter((project) => !there.agent || opensProject(there.agent.scope, project.id))
      .map((project) => ({ id: project.id, name: project.name }));
    if (projects.length > 0) found.push({ organization, projects });
  }
  // The organization the board is in first: where a copy goes most often.
  return found.sort(
    (a, b) =>
      Number(b.organization.id === caller.grant.organizationId) -
      Number(a.organization.id === caller.grant.organizationId),
  );
}

/** What files name of their project, as kept at their write, or read now for one written before that. */
async function namedBy(
  grant: Grant,
  purpose: StoragePurpose,
  files: readonly { fileKey: ObjectKey; fileSha256: string; loads: Loads | null }[],
): Promise<string[]> {
  const paths = await eachOf(files, READS, async (file) => {
    const known = knownLoads(file);
    if (known) return known;
    const bytes = await readFile(grant, purpose, file.fileKey);
    return loadsIn(new TextDecoder().decode(bytes), file.fileSha256).paths;
  });
  return paths.flat();
}

/**
 * How long a copy goes on bringing its screens' images: it answers within the 30 s the web gives a
 * request, however many screens the board holds. The worker draws those left.
 */
const IMAGES_WITHIN_MS = 8 * SECOND;

/** The drawing a screen shows, its images and its clip copied by the store; `null` while a newer one is owed. */
async function drawingAgain(
  here: Grant,
  there: Grant,
  screen: ScreenRow,
): Promise<ScreenDrawing | null> {
  const { imageKey, imageLargeKey, imageThumbKey, imageDrawnAt, clipKey } = screen;
  if (!imageKey || !imageLargeKey || !imageThumbKey || !imageDrawnAt || imageStale(screen))
    return null;
  const again = async (key: ObjectKey) => (await copyStored(here, there, "screens.image", key)).key;
  // Not looked for yet, the copy's is asked for by the nightly pass, as any drawing's (`askClips`).
  const looked = !clipOwed(screen);
  const sharpKey = sharpKeyOf(screen);
  const clip = looked && clipKey ? await copyStored(here, there, "screens.clip", clipKey) : null;
  return {
    imageKey: await again(imageKey),
    imageLargeKey: await again(imageLargeKey),
    imageThumbKey: await again(imageThumbKey),
    imageSharpKey: sharpKey && (await again(sharpKey)),
    // Never made, the copy's is asked for as its page is read, as any drawing's.
    imageSharpAt: sharpOwed(screen) ? null : imageDrawnAt,
    imageDrawnAt,
    imageWebpAt: inWebp(screen) ? imageDrawnAt : null,
    clipKey: clip?.key ?? null,
    clipBytes: clip?.bytes ?? null,
    clipAt: looked ? imageDrawnAt : null,
    // Of the copy's own content, its first.
    contentRevision: 1,
    imageRevision: 1,
    imageW: screen.imageW,
    imageH: screen.imageH,
    drawnWarnings: screen.drawnWarnings,
    drawnFaults: screen.drawnFaults,
    viewportSized: screen.viewportSized,
  };
}

/**
 * BRD-47: a board copied whole into a project the caller may create a board in, of this
 * organization or of another they belong to. Its pages, its zones, sections and objects, its
 * screens and parts with their files, and the images placed on it are written anew, under ids of
 * their own, each arrow naming the copies of what it joined. The files are copied by the store
 * itself, none read here whatever its size, before any row is written, so the copy owns its bytes, in
 * its own organization's store, and counts in its bounds. Copied to another project, it brings the images and the variables sheet its
 * screens and parts name, where that project has none by that name, and no other of the project's:
 * who reads one board takes away what it shows. Copied to another organization, the one it leaves
 * is told in its own log. Its screens' images are copied too, so it is seen from afar at once, but
 * where the other project holds a file or a sheet of its own by a name they load: those are drawn
 * again by the worker, as is any with no image of what it shows. Nothing of the board's history,
 * comments, shares or public link is copied.
 */
export async function copyBoard(
  caller: Caller,
  boardId: string,
  input: CopyBoardInput,
): Promise<BoardCopyDTO> {
  const here = caller.grant;
  const { board } = await requireBoard(caller, boardId, "view");
  const destination = await destinationOf(caller, input.organizationId);
  const there = destination.grant;
  await requireBoardMaker(destination, input.projectId);

  // What the board shows, read once: a change made meanwhile is in the copy or is not.
  const pages = await livePagesOf(here, [boardId]);
  const pageIds = pages.map((page) => page.id);
  const [nodes, allScreens, parts] = await Promise.all([
    shownNodesOf(here, pageIds),
    screensOfBoard(here, boardId),
    partsOfBoard(here, boardId),
  ]);
  const shownPages = new Set(pageIds);
  const screens = allScreens.filter((screen) => shownPages.has(screen.pageId));
  const imageKeys = nodes.flatMap((node) =>
    node.object?.kind === "image"
      ? node.object.video
        ? [node.object.fileKey, node.object.video.fileKey]
        : [node.object.fileKey]
      : [],
  );
  const images = await boardFilesByKey(here, boardId, [...new Set(imageKeys)]);
  // Another project: what the board names of its own, an image or the variables sheet, and no more.
  const leaves = there.organizationId !== here.organizationId;
  const named = new Set<string>();
  let sheet: Awaited<ReturnType<typeof findVariables>> = null;
  let missing: Awaited<ReturnType<typeof assetsOfProject>> = [];
  // Whether its screens load there what they load here: their images then show the copy as it is.
  let looksSame = true;
  if (leaves || input.projectId !== board.projectId) {
    for (const path of await namedBy(here, "screens.file", [...screens, ...parts])) named.add(path);
    if (named.has("variables.css") && !(await findVariables(there, input.projectId))) {
      sheet = await findVariables(here, board.projectId);
      for (const path of await namedBy(here, "screens.variables", sheet ? [sheet] : []))
        named.add(path);
    }
    const names = [...named].flatMap((path) =>
      path.startsWith("assets/") ? [path.slice("assets/".length)] : [],
    );
    const held = await assetsOfProject(there, input.projectId, names);
    const heldNames = new Set(held.map((asset) => asset.name));
    missing = (await assetsOfProject(here, board.projectId, names)).filter(
      (asset) => !heldNames.has(asset.name),
    );
    looksSame = held.length === 0 && (sheet !== null || !named.has("variables.css"));
  }

  const files = [...screens, ...parts, ...images, ...missing, ...(sheet ? [sheet] : [])];
  const bytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  await assertRoomFor(there, bytes, screens.length);
  await spendPlaced(there, bytes);

  // Every file again, in the destination's store, before a row names it.
  const again = (purpose: StoragePurpose) => (file: { fileKey: ObjectKey }) =>
    copyStored(here, there, purpose, file.fileKey);
  const screenFiles = await eachOf(screens, STORES, again("screens.file"));
  const partFiles = await eachOf(parts, STORES, again("screens.file"));
  const imageFiles = await eachOf(images, STORES, again("screens.board-file"));
  const assetFiles = await eachOf(missing, STORES, again("screens.asset"));
  const sheetFile = sheet ? await again("screens.variables")(sheet) : null;
  const imagesUntil = Date.now() + IMAGES_WITHIN_MS;
  const drawings = await eachOf(screens, STORES, async (screen) =>
    looksSame && Date.now() < imagesUntil ? drawingAgain(here, there, screen) : null,
  );

  // The copy's ids, drawn first: a screen names its section, an arrow what it joins.
  const ids = new Map<string, string>();
  const idOf = (id: string) => {
    const known = ids.get(id);
    if (known) return known;
    const drawn = crypto.randomUUID();
    ids.set(id, drawn);
    return drawn;
  };
  const kept = new Set([...nodes.map((node) => node.id), ...screens.map((screen) => screen.id)]);
  const joined = (id: string | null) => (id && kept.has(id) ? idOf(id) : null);
  const imageOf = new Map<string, ObjectKey | undefined>(
    images.map((image, at) => [image.fileKey, imageFiles[at]?.key]),
  );
  const copy: BoardCopy = {
    projectId: input.projectId,
    name: input.name,
    background: board.background,
    pages: pages.map((page, at) => ({ id: idOf(page.id), name: page.name, position: at })),
    nodes: nodes.map((node) => ({
      id: idOf(node.id),
      pageId: idOf(node.pageId),
      kind: node.kind,
      parentId: joined(node.parentId),
      depth: node.depth,
      name: node.name,
      x: node.x,
      y: node.y,
      w: node.w,
      h: node.h,
      color: node.color,
      held: node.held,
      object:
        node.object?.kind === "arrow"
          ? { ...node.object, fromId: joined(node.object.fromId), toId: joined(node.object.toId) }
          : node.object?.kind === "image"
            ? {
                ...node.object,
                fileKey: imageOf.get(node.object.fileKey) ?? node.object.fileKey,
                ...(node.object.video
                  ? {
                      video: {
                        fileKey:
                          imageOf.get(node.object.video.fileKey) ?? node.object.video.fileKey,
                      },
                    }
                  : {}),
              }
            : node.object,
    })),
  };

  const made = await withTransaction(async (tx) => {
    // The board held as it is copied: one deleted meanwhile is none, and nothing is written.
    if (!(await lockBoard(here, boardId, tx))) throw boardGone();
    await assertWithinBounds(there, bytes, screens.length, tx);
    const row = await insertBoardCopy(there, copy, tx);
    for (const [at, image] of images.entries()) {
      const file = imageFiles[at];
      if (file)
        await insertBoardFile(
          there,
          { boardId: row.id, fileKey: file.key, mediaType: image.mediaType, sizeBytes: file.bytes },
          tx,
        );
    }
    await markBoardFiles(there, row.id, new Set(imageFiles.map((file) => file.key as string)), tx);
    for (const [at, part] of parts.entries()) {
      const file = partFiles[at];
      if (file)
        await insertPart(
          there,
          {
            boardId: row.id,
            path: part.path,
            fileKey: file.key,
            fileSha256: file.sha256,
            sizeBytes: file.bytes,
            loads: part.loads,
            writtenByAgentLinkId: null,
          },
          tx,
        );
    }
    let written = 0;
    const undrawn: string[] = [];
    for (const [at, screen] of screens.entries()) {
      const file = screenFiles[at];
      if (!file) continue;
      const one = await insertScreen(
        there,
        {
          id: idOf(screen.id),
          boardId: row.id,
          pageId: idOf(screen.pageId),
          parentNodeId: joined(screen.parentNodeId),
          held: screen.held,
          title: screen.title,
          path: screen.path,
          fileKey: file.key,
          fileSha256: file.sha256,
          sizeBytes: file.bytes,
          warnings: screen.warnings,
          parts: screen.parts,
          loads: screen.loads,
          fileIds: screen.fileIds,
          x: screen.x,
          y: screen.y,
          w: screen.w,
          h: screen.h,
          frameH: screen.frameH,
          starts: screen.starts,
          writtenByAgentLinkId: null,
          placeChangedIn: 0,
          drawing: drawings[at] ?? undefined,
        },
        tx,
      );
      await insertFileRef(
        there,
        { fileKey: file.key, screenId: one.id, sizeBytes: file.bytes },
        tx,
      );
      written++;
      if (!drawings[at]) undrawn.push(one.id);
    }
    for (const [at, asset] of missing.entries()) {
      const file = assetFiles[at];
      if (file)
        await upsertAsset(
          there,
          {
            projectId: input.projectId,
            name: asset.name,
            fileKey: file.key,
            fileSha256: file.sha256,
            mediaType: asset.mediaType,
            sizeBytes: file.bytes,
          },
          true,
          tx,
        );
    }
    if (sheetFile)
      await upsertVariables(
        there,
        {
          projectId: input.projectId,
          fileKey: sheetFile.key,
          fileSha256: sheetFile.sha256,
          sizeBytes: sheetFile.bytes,
          loads: sheet?.loads ?? null,
          writtenByAgentLinkId: null,
        },
        tx,
        // That project's own, written since it was looked for, stays.
        { over: "none" },
      );
    // The images it did not bring, drawn a few at a time, then the card's picture.
    if (undrawn.length > 0)
      await enqueue(
        drawScreenImageJob,
        there,
        undrawn.map((screenId) => ({ screenId })),
        tx,
        { priority: -1 },
      );
    await askPreviews(there, [row.id], tx);
    await recordAudit(
      {
        grant: there,
        action: "board.copied",
        actor: destination.actor,
        targetType: "board",
        targetId: row.id,
        boards: [row],
        metadata: { name: row.name, from: board.name, screens: written },
      },
      tx,
    );
    if (leaves)
      await recordAudit(
        {
          grant: here,
          action: "board.copied_out",
          actor: caller.actor,
          targetType: "board",
          targetId: boardId,
          boards: [board],
          metadata: { name: board.name },
        },
        tx,
      );
    return { row, screens: written };
  });
  return {
    id: made.row.id,
    organizationId: there.organizationId,
    projectId: made.row.projectId,
    name: made.row.name,
    pages: pages.length,
    screens: made.screens,
  };
}
