import type { StartDTO } from "@app/types/modules/start/dto";
import type {
  AgainStartInput,
  BeginStartInput,
  UpdateStartInput,
} from "@app/types/modules/start/inputs";
import { AppError, notFound } from "../../common/errors";
import { type Tx, withTransaction } from "../../db/tenant";
import type { AuthUser } from "../../types";
import { finishOnboarding, readOnboarding } from "../access";
import { type Caller, callerOfPerson, onboardingStateOf } from "../auth";
import { createBoard, requireBoard } from "../boards";
import { createProject } from "../projects";
import { nameFromWords, studioOf } from "./names";
import { endStartRow, findStart, insertStart, type StartRow, updateStartRow } from "./queries";

/** The folder's logo until its person changes it: the colour the app offers first. */
const FIRST_COLOR = "#ff7a45";

const noStart = () => notFound("No start goes on", "START_NOT_FOUND");

/** `null` once its board is archived, or its person left the organization it was made in. */
async function toDTO(user: AuthUser, row: StartRow): Promise<StartDTO | null> {
  const caller = await callerOfPerson(user, row.organizationId);
  if (!caller) return null;
  try {
    const { board } = await requireBoard(caller, row.boardId, "edit");
    const { step, words, references, organizationId } = row;
    return { step, words, references, organizationId, board: { id: board.id, name: board.name } };
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

/** STA-14: where the person's start stands, `null` when none goes on. */
export async function readStart(user: AuthUser): Promise<StartDTO | null> {
  const row = await findStart(user.id);
  return row && toDTO(user, row);
}

/**
 * STA-01, STA-04: the onboarding finished, the person's organization, and their words' project and
 * board, all of it or nothing. Only for who was invited nowhere: what waits for them opens instead.
 */
export async function beginStart(
  person: { user: AuthUser; sessionId: string },
  { words, name }: BeginStartInput,
): Promise<StartDTO> {
  const user = { ...person.user, name };
  return withTransaction(async (tx) => {
    if ((await onboardingStateOf(user.id))?.onboardedAt)
      throw new AppError("The onboarding is done already", "ONBOARDING_DONE");
    if ((await readOnboarding(user.id)).form !== "maker")
      throw new AppError("Something waits for this person", "START_INVITED");
    const landing = await finishOnboarding(
      { userId: user.id, sessionId: person.sessionId },
      { name, organizationName: studioOf(name) },
    );
    const own = landing.kind === "organization" ? landing.id : null;
    const caller = own && (await callerOfPerson(user, own));
    if (!caller) throw new Error("a maker's onboarding makes an organization of theirs");
    return makeStart(caller, user.id, words, tx);
  });
}

/** STA-25: the same, for who has an organization: in the one they have open, as its rights allow. */
export async function beginAgain(caller: Caller, { words }: AgainStartInput): Promise<StartDTO> {
  return withTransaction((tx) => makeStart(caller, caller.user.id, words, tx));
}

/** STA-04: the project and the board of these words, and the start that goes on with them. */
async function makeStart(caller: Caller, userId: string, words: string, tx: Tx): Promise<StartDTO> {
  const called = nameFromWords(words);
  const project = await createProject(caller, { name: called, logo: { color: FIRST_COLOR } });
  const board = await createBoard(caller, project.id, { name: called });
  const row = await insertStart(
    { userId, organizationId: caller.grant.organizationId, boardId: board.id, words },
    tx,
  );
  const { step, references, organizationId } = row;
  return { step, words, references, organizationId, board: { id: board.id, name: called } };
}

/** The words, the references or the step, as the page leaves them. */
export async function updateStart(user: AuthUser, input: UpdateStartInput): Promise<StartDTO> {
  if (!(await readStart(user))) throw noStart();
  const row = await updateStartRow(user.id, input);
  const start = row && (await toDTO(user, row));
  if (!start) throw noStart();
  return start;
}

/** STA-16: left or ended for good; asked again, it is ended already. */
export async function endStart(user: AuthUser): Promise<void> {
  await endStartRow(user.id);
}
