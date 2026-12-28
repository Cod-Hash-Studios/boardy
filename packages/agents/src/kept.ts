import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostedRunSchema } from "@app/types/modules/hosted/dto";
import { DAY } from "@app/utils/time";
import { z } from "zod";
import type { Kept as Conversation } from "./runs";

/** Past it, a conversation nobody went on with is deleted. */
const KEPT_FOR = 180 * DAY;

const BOARD = /^[0-9a-f-]{36}$/;

/**
 * What each person and their agent said on each board, a file a board, so that it is found again after
 * a night, a release or a quit. Beside the folders the programs see, never in one: no program reads it.
 */
export class Kept<S = string> {
  readonly #folder: string;
  readonly #conversation: z.ZodType<Conversation<S>>;
  /** The last write to each file: they land in the order they were asked. */
  readonly #writing = new Map<string, Promise<void>>();

  /** `session` reads what names one, as it was written. */
  constructor(folder: string, session: z.ZodType<S>) {
    this.#folder = folder;
    this.#conversation = z.object({
      run: hostedRunSchema,
      organizationId: z.string(),
      session: session.nullable(),
      told: z.boolean(),
    });
  }

  #file(person: string, boardId: string): string {
    return join(this.#folder, person, `${boardId}.json`);
  }

  /** `null` for none, or for one of a form no longer read. */
  async read(person: string, boardId: string): Promise<Conversation<S> | null> {
    if (!BOARD.test(boardId)) return null;
    const file = this.#file(person, boardId);
    await this.#writing.get(file);
    try {
      return this.#conversation.parse(JSON.parse(await readFile(file, "utf8")));
    } catch {
      return null;
    }
  }

  write(person: string, conversation: Conversation<S>): void {
    const file = this.#file(person, conversation.run.boardId);
    const written = (this.#writing.get(file) ?? Promise.resolve())
      .then(async () => {
        await mkdir(join(this.#folder, person), { recursive: true, mode: 0o700 });
        // Whole or not at all: a stop in the middle leaves the last one.
        await writeFile(`${file}.new`, JSON.stringify(conversation), { mode: 0o600 });
        await rename(`${file}.new`, file);
      })
      // The conversation goes on without it: a full disk stops no drawing.
      .catch(() => {})
      .finally(() => {
        if (this.#writing.get(file) === written) this.#writing.delete(file);
      });
    this.#writing.set(file, written);
  }

  /** Everything asked so far is on the disk. */
  async settled(): Promise<void> {
    await Promise.all(this.#writing.values());
  }

  async forget(person: string): Promise<void> {
    await this.settled();
    await rm(join(this.#folder, person), { recursive: true, force: true, maxRetries: 3 });
  }

  async sweep(): Promise<void> {
    const names = (folder: string) => readdir(folder).catch((): string[] => []);
    for (const person of await names(this.#folder))
      for (const name of await names(join(this.#folder, person))) {
        const file = join(this.#folder, person, name);
        const { mtimeMs } = await stat(file);
        if (Date.now() - mtimeMs > KEPT_FOR) await rm(file, { force: true });
      }
  }
}
