import type { Caller } from "../../auth";
import { requireBoard } from "../../boards";
import { boardFileUrl } from "../addresses";
import { galleryPathOf } from "../gallery";
import { SERVED_TAG, showing, shownBy } from "../html";
import { findVariables, partsOfBoard, screensOfBoard } from "../queries";
import { tokenOf } from "./common";
import { passesOneRead, type Sources, sheetText, textsOf, tooLarge } from "./sources";

interface ComponentSource {
  path: string;
  text: string;
  /** The page showing its variants, at an address that moves with it, what it uses and the sheet. */
  url: string;
  /** The screens that show it, by themselves or by a part that uses it. */
  screens: { id: string; pageId: string; path: string; title: string }[];
}

/** The board's parts a tag can name, as `design` shows them. */
export async function readComponents(caller: Caller, boardId: string): Promise<ComponentSource[]> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const [parts, screens, sheet] = await Promise.all([
    partsOfBoard(grant, boardId),
    screensOfBoard(grant, boardId),
    findVariables(grant, board.projectId),
  ]);
  if (passesOneRead(parts)) throw tooLarge();
  const files = await textsOf(grant, parts);
  const shown = shownBy(parts);
  const shownOn = screens.map((row) => ({ row, parts: new Set(shown(row.parts)) }));
  const token = tokenOf(grant, board);
  return parts.flatMap(({ path }) => {
    const gallery = galleryPathOf(path);
    if (!gallery) return [];
    const stamp = new Bun.CryptoHasher("sha256").update(`${SERVED_TAG}${sheet?.fileSha256 ?? ""}`);
    for (const one of shown([path])) stamp.update(files.get(one)?.sha256 ?? "");
    return [
      {
        path,
        text: files.get(path)?.text ?? "",
        url: `${boardFileUrl(token, gallery)}?v=${stamp.digest("hex").slice(0, 16)}`,
        screens: shownOn
          .filter((one) => one.parts.has(path))
          .map(({ row }) => ({
            id: row.id,
            pageId: row.pageId,
            path: row.path,
            title: row.title,
          })),
      },
    ];
  });
}

interface UsedPart extends Pick<Sources, "board" | "files" | "sheet"> {
  /** The screens that name the part themselves; the other files are parts. */
  screens: { id: string; pageId: string; path: string; title: string }[];
}

/** A part, with every file that names it: `null` when the board holds no such part. */
export async function readUsedPart(
  caller: Caller,
  boardId: string,
  path: string,
): Promise<UsedPart | null> {
  const { grant } = caller;
  const { board } = await requireBoard(caller, boardId, "view");
  const [parts, screens, sheet] = await Promise.all([
    partsOfBoard(grant, boardId),
    screensOfBoard(grant, boardId),
    findVariables(grant, board.projectId),
  ]);
  if (!parts.some((part) => part.path === path)) return null;
  const naming = screens.filter((row) => row.parts.includes(path));
  const around = new Set(showing([path], parts));
  const rows = [...naming, ...parts.filter((part) => around.has(part.path))];
  if (passesOneRead(rows)) throw tooLarge();
  return {
    board,
    files: await textsOf(grant, rows),
    sheet: await sheetText(grant, sheet),
    screens: naming.map(({ id, pageId, path, title }) => ({ id, pageId, path, title })),
  };
}
