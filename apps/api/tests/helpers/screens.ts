import { sql } from "drizzle-orm";
import { boardPages, boards, projects, screens, storedObjects } from "../../src/db/schema";
import { webpShape } from "../../src/integrations/headless-browser";
import { createObjectStore } from "../../src/integrations/object-storage";
import type { ObjectKey } from "../../src/modules/storage";
import { replaceProcessStore } from "../../src/modules/storage";
import { db } from "./db";
import { type StorageStandIn, startStorageStandIn } from "./storage-stand-in";

/**
 * The screens' store: a stand-in of S3 the process's storage door writes to, started once per file
 * and left to the process's end, since the shared suites (isolation, concurrency) call it too.
 */
let standIn: StorageStandIn | null = null;

export function startScreensStore(): StorageStandIn {
  standIn ??= startStorageStandIn();
  replaceProcessStore(createObjectStore(standIn.config));
  return standIn;
}

/** Pomelo and its board Maquettes app, two pages, in an organization. */
export async function maquettesOf(organizationId: string) {
  const [project] = await db
    .insert(projects)
    .values({ organizationId, name: "Pomelo", logoColor: "#ff7a45" })
    .returning({ id: projects.id });
  if (!project) throw new Error("no project");
  const [board] = await db
    .insert(boards)
    .values({ organizationId, projectId: project.id, name: "Maquettes app" })
    .returning({ id: boards.id });
  if (!board) throw new Error("no board");
  const [pageId = "", otherPageId = ""] = (
    await db
      .insert(boardPages)
      .values([
        { organizationId, boardId: board.id, name: "Page 1", position: 0 },
        { organizationId, boardId: board.id, name: "Page 2", position: 1 },
      ])
      .returning({ id: boardPages.id, position: boardPages.position })
  )
    .sort((a, b) => a.position - b.position)
    .map((page) => page.id);
  return { projectId: project.id, boardId: board.id, pageId, otherPageId };
}

/** A screen's HTML, small and complete. */
export function screenHtml(title: string, body = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;
}

/** The smallest PNG: one transparent pixel. */
export const ONE_PIXEL_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);

export const base64 = (bytes: Uint8Array | string) =>
  Buffer.from(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).toString(
    "base64",
  );

/** A PNG's width, from its header. */
export function pngWidth(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(16);
}

/** A PNG's height, from its header. */
export function pngHeight(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(20);
}

/**
 * A screen's image as it is stored: a lossless WebP, its size read from its header. Anything else
 * (a PNG, a lossy WebP) fails the test that reads it.
 */
export function screenWebp(bytes: Uint8Array): { width: number; height: number } {
  const shape = webpShape(bytes);
  if (!shape?.lossless) throw new Error("a screen's image is a lossless WebP, and this is not one");
  return { width: shape.width, height: shape.height };
}

/** One screen written straight on a page, on it or in a zone or a section, `bytes` counted in the bounds. */
export async function screenOn(
  organizationId: string,
  boardId: string,
  pageId: string,
  {
    parentNodeId = null,
    x = 0,
    y = 0,
    bytes = 1,
  }: Partial<{
    parentNodeId: string | null;
    x: number;
    y: number;
    bytes: number;
  }> = {},
): Promise<string> {
  const fileKey = `${organizationId}/screens.file/${crypto.randomUUID()}` as ObjectKey;
  await db.insert(storedObjects).values({
    key: fileKey,
    organizationId,
    purpose: "screens.file",
    bytes: 1,
    sha256: "0",
    mediaType: "text/html",
  });
  const [row] = await db
    .insert(screens)
    .values({
      organizationId,
      boardId,
      pageId,
      parentNodeId,
      title: "Accueil",
      path: `${crypto.randomUUID()}.html`,
      fileKey,
      fileSha256: "0",
      sizeBytes: bytes,
      x,
      y,
      w: 390,
      h: 844,
    })
    .returning({ id: screens.id });
  if (!row) throw new Error("no screen");
  return row.id;
}

/** Rows written straight, many and large, on one stored file: what the routes would take hours to. */
export async function fillScreens(
  organizationId: string,
  boardId: string,
  pageId: string,
  count: number,
  bytes: number,
): Promise<void> {
  const fileKey = `${organizationId}/screens.file/${crypto.randomUUID()}` as ObjectKey;
  await db.insert(storedObjects).values({
    key: fileKey,
    organizationId,
    purpose: "screens.file",
    bytes: 1,
    sha256: "0",
    mediaType: "text/html",
  });
  await db.execute(sql`
    insert into screen (organization_id, board_id, page_id, title, path, file_key, file_sha256, size_bytes, x, y, w, h)
    select ${organizationId}, ${boardId}, ${pageId}, 'filler', 'filler-' || n || '.html', ${fileKey}, '0',
      case when n = 1 then ${bytes}::bigint else 0 end, 0, 0, 390, 844
    from generate_series(1, ${count}) as n`);
}
