import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { LOCAL_AGENT_IDS, LOCAL_KEY_IDS } from "@app/types/modules/agents/local";
import { safeStorage } from "electron";
import { z } from "zod";

/**
 * What the agents of the machine need kept: the person's keys, the links made for each, and which
 * they agreed to start. Written encrypted by the system's own safe, and never told to a page.
 */

const linkSchema = z.object({ id: z.uuid(), secret: z.string() });

const keptSchema = z.object({
  version: z.literal(1),
  agreed: z.array(z.enum(LOCAL_AGENT_IDS)),
  /** The tools of theirs they let an agent use, by the agent and the tool's seal. */
  tools: z.array(z.string()).default([]),
  keys: z.partialRecord(z.enum(LOCAL_KEY_IDS), z.string()),
  /** By agent and organization. */
  links: z.record(z.string(), linkSchema),
});
type Kept = z.infer<typeof keptSchema>;

const nothing = (): Kept => ({ version: 1, agreed: [], tools: [], keys: {}, links: {} });

/** Whether the system has a safe: some Linux desktops have none, and say so. */
async function safe(): Promise<boolean> {
  if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return false;
  return process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text";
}

export class Vault {
  readonly #file: string;
  #kept: Promise<Kept> | undefined;
  #written: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  read(): Promise<Kept> {
    this.#kept ??= this.#load();
    return this.#kept;
  }

  /** Answers whether it is on the disk; if not, it holds until the app quits. */
  async change(change: (kept: Kept) => void): Promise<boolean> {
    const kept = await this.read();
    change(kept);
    if (!(await safe())) return false;
    const writing = this.#written.then(async () => {
      // Forgotten meanwhile: written now, it would come back.
      if ((await this.#kept) !== kept) return;
      const sealed = await safeStorage.encryptStringAsync(JSON.stringify(kept));
      await writeFile(`${this.#file}.new`, sealed, { mode: 0o600 });
      await rename(`${this.#file}.new`, this.#file);
    });
    this.#written = writing.catch(() => {});
    return writing.then(
      () => true,
      () => false,
    );
  }

  forget(): Promise<void> {
    this.#kept = Promise.resolve(nothing());
    this.#written = this.#written.then(() => rm(this.#file, { force: true })).catch(() => {});
    return this.#written;
  }

  async #load(): Promise<Kept> {
    try {
      const { result } = await safeStorage.decryptStringAsync(await readFile(this.#file));
      return keptSchema.parse(JSON.parse(result));
    } catch {
      // None yet, or one this machine can no longer read.
      return nothing();
    }
  }
}
