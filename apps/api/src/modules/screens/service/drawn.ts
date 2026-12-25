import { drawingsFileSchema } from "@app/types/modules/screens/inputs";
import { AppError } from "../../../common/errors";
import { hashedId } from "../../../common/hashed-id";
import { type Caller, requireCapability } from "../../auth";
import { changePage, getPage, livePagesOf, nodesOf, shownNodesOf } from "../../boards";
import { drawerHook } from "../drawer";
import { spendPaced, spendSent } from "./budget";
import { oneCalled } from "./common";
import { addBoardFile } from "./files";

function parsedFile(text: string) {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new AppError("it is no JSON", "VALIDATION_ERROR");
  }
  const parsed = drawingsFileSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const why = parsed.error.issues
    .map((issue) => `${issue.path.join(".")} ${issue.message}`.trim())
    .join("; ");
  throw new AppError(`it takes \`page\` and \`add\` alone: ${why}`, "VALIDATION_ERROR");
}

/**
 * A file of drawings added to its page, by a link that may `arrange`. Each drawing's id comes from
 * the page, the file's name and what it says: sent again, twice at once or with a few more in it,
 * nothing is drawn twice.
 */
export async function putDrawings(
  caller: Caller,
  boardId: string,
  file: { path: string; text: string; bytes: number },
): Promise<string> {
  const { grant, agent } = caller;
  if (!agent) throw new Error("A file of drawings is sent by an agent link");
  requireCapability(agent, "arrange");
  const { page: called, add } = parsedFile(file.text);
  const page = oneCalled("page", called, await livePagesOf(grant, [boardId]));
  // The same drawing twice in a file is two of them.
  const nth = new Map<string, number>();
  const ids = add.map((one) => {
    const said = JSON.stringify(one);
    const rank = nth.get(said) ?? 0;
    nth.set(said, rank + 1);
    return hashedId(JSON.stringify([page.id, file.path, said, rank]));
  });
  const held = new Set((await nodesOf(grant, [page.id])).map((node) => node.id));
  const shown = new Set((await shownNodesOf(grant, [page.id])).map((node) => node.id));
  const archived = ids.filter((id) => held.has(id) && !shown.has(id)).length;
  const waiting = archived ? `; ${archived} wait in the archives with their section` : "";
  if (ids.every((id) => held.has(id))) return `unchanged${waiting}`;
  await spendSent(caller, file.bytes);
  let there = 0;
  const { applied, notes } = await drawerHook.get()({
    add,
    page: await getPage(caller, page.id),
    idAt: (index) => ids[index] ?? "",
    fileOf: async (input) => {
      await spendPaced(agent.linkId, grant.organizationId);
      return addBoardFile(caller, boardId, input);
    },
    apply: async (changes) => {
      const result = await changePage(caller, page.id, { changes });
      const skipped = result.skipped.filter((one) => one.reason !== "exists");
      there = result.skipped.length - skipped.length;
      return { ...result, skipped };
    },
  });
  if (applied === 0 && !notes && there > 0) return `unchanged${waiting}`;
  const kept = there > archived ? `; ${there - archived} there already` : "";
  const said = `added, ${applied} drawing${applied === 1 ? "" : "s"}${kept}${waiting}`;
  return notes ? `${said}; ${notes}` : said;
}
