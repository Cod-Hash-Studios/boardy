import type { FileLinesDTO } from "@app/types/modules/screens/dto";
import { clipped } from "../../../common/clipped";
import { eachOf } from "../../../common/each-of";
import type { Caller } from "../../auth";
import { requireBoard } from "../../boards";
import { partsOfBoard, screensOfBoard } from "../queries";
import { READS, readHtml } from "./common";

const FILES_SHOWN = 40;
const LINES_SHOWN = 5;
const LINE_SHOWN = 160;

/**
 * The lines of a board's screens and parts that hold one of `texts`, case ignored. Read here, a few
 * files at once: asked for one by one, a thousand outlast the wait an answer has.
 */
export async function boardLines(
  caller: Caller,
  boardId: string,
  texts: readonly string[],
): Promise<FileLinesDTO> {
  const { grant } = caller;
  await requireBoard(caller, boardId, "view");
  const [screens, parts] = await Promise.all([
    screensOfBoard(grant, boardId),
    partsOfBoard(grant, boardId),
  ]);
  const lowered = texts.map((text) => text.toLowerCase());
  // As written too: a letter's lower case may depend on what follows it.
  const holds = (held: string) => {
    const low = held.toLowerCase();
    return texts.some((text) => held.includes(text)) || lowered.some((text) => low.includes(text));
  };
  const files = await eachOf([...screens, ...parts], READS, async ({ path, fileKey }) => {
    const html = await readHtml(grant, fileKey);
    if (!holds(html)) return [];
    const found = html.split("\n").flatMap((text, at) => (holds(text) ? [{ at, text }] : []));
    const lines = found
      .slice(0, LINES_SHOWN)
      .map(({ at, text }) => ({ line: at + 1, text: clipped(text.trim(), LINE_SHOWN) }));
    return found.length ? [{ path, count: found.length, lines }] : [];
  });
  const found = files.flat().sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    total: found.reduce((sum, file) => sum + file.count, 0),
    paths: found.map((file) => file.path),
    shown: found.slice(0, FILES_SHOWN).map(({ path, lines }) => ({ path, lines })),
  };
}
