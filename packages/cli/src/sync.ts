import { createHash } from "node:crypto";
import { type FSWatcher, watch } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { LiveChangedSubject, LiveEvent } from "@app/types/modules/live/dto";
import type {
  AssetDTO,
  BoardOutlineDTO,
  ScreenFileDTO,
  UploadAddressDTO,
  VariablesDTO,
} from "@app/types/modules/screens/dto";
import { UnansweredError } from "@app/utils/outbound";
import { Api } from "./api.ts";
import { ApiRefusal, CliError } from "./errors.ts";
import {
  ASSET_TYPES,
  BASES_DIR,
  CONFLICTS_DIR,
  classify,
  type FileKind,
  openFolder,
  removeFile,
  STATE_DIR,
  type State,
  takeLock,
  writeAtomic,
  writeInstructions,
  writeState,
} from "./folder.ts";
import { merged } from "./merge.ts";
import { atMost, gathered } from "./pace.ts";
import { renderPlan } from "./plan.ts";
import { type Entry, type Outcome, SendQueue } from "./queue.ts";
import { listen } from "./room.ts";
import type { SecretStore } from "./secret.ts";

/**
 * The link between a folder and a board: each file written here is
 * sent, each file written there is pulled, and the board's version wins a conflict.
 */

export const REVOKED =
  "Ce lien a été retiré : boardy s'arrête et oublie son secret. Le dossier reste tel quel ; crée un nouveau lien dans les réglages pour reprendre.";
export const ACCESS_ENDED =
  "Tu n'as plus accès à ce tableau : boardy s'arrête. Le dossier reste tel quel.";

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

const KIND_OF: Record<LiveChangedSubject, FileKind> = {
  screen: "screen",
  part: "part",
  variables: "variables",
  asset: "asset",
};

export interface RelierOptions {
  dir: string;
  origin: string;
  board: string;
  secret: string;
  store: SecretStore;
  print: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
  debounceMs?: number;
  rescanMs?: number;
  /** How often the outline is compared while the room is joined, for a `changed` lost. */
  resyncMs?: number;
}

/** The files read from the board at once, as many as a folder sent by the connector's command. */
const READ_AT_ONCE = 6;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Links the folder and keeps it in step until stopped, the link revoked or the access ended. */
export async function relier(options: RelierOptions): Promise<Sync> {
  const known = await openFolder(options.dir);
  if (known && (known.boardId !== options.board || known.origin !== options.origin))
    throw new CliError(
      "Ce dossier est déjà relié à un autre tableau : choisis un dossier vide pour celui-ci.",
    );
  const release = await takeLock(options.dir);
  try {
    const api = new Api(options.origin, options.secret);
    const outline = await readOutline(api, options.board);
    const link = await options.store.keep(options.origin, options.secret);
    const state: State = known ?? {
      origin: options.origin,
      boardId: options.board,
      projectId: outline.projectId,
      link,
      files: {},
    };
    state.link = link;
    state.projectId = outline.projectId;
    await writeInstructions(options.dir);
    await writeState(options.dir, state);
    const sync = new Sync(options, api, state, release);
    if (!(await sync.start(outline))) return sync;
    options.print(
      `Dossier relié à « ${outline.name} » : ${outline.screens.length} écran${outline.screens.length > 1 ? "s" : ""}. Laisse cette commande tourner ; Ctrl-C pour arrêter.`,
    );
    return sync;
  } catch (error) {
    await release();
    throw error;
  }
}

async function readOutline(api: Api, board: string): Promise<BoardOutlineDTO> {
  try {
    return await api.call<BoardOutlineDTO>("GET", `/api/v1/boards/${board}/outline`);
  } catch (error) {
    if (error instanceof ApiRefusal && error.status === 404)
      throw new CliError(
        "Ce tableau est introuvable, ou ce lien ne l'ouvre pas : vérifie l'adresse et ce que le lien peut voir dans les réglages.",
      );
    throw error;
  }
}

export class Sync {
  /** Resolves with the sentence it stopped on, empty when stopped by `stop()`. */
  readonly done: Promise<string>;
  private finish!: (message: string) => void;
  private readonly options: RelierOptions;
  private readonly api: Api;
  private readonly state: State;
  private readonly release: () => Promise<void>;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly dir: string;
  private queue!: SendQueue;
  private outline!: BoardOutlineDTO;
  private readonly refused = new Map<string, { sha256: string; reason: string; scope: boolean }>();
  private readonly badNames = new Map<string, string>();
  private readonly conflicts: { copy: string; path: string }[] = [];
  private readonly chains = new Map<string, Promise<void>>();
  private readonly running = new Set<Promise<void>>();
  private readonly debounces = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly abort = new AbortController();
  private watcher: FSWatcher | null = null;
  private rescan: ReturnType<typeof setInterval> | null = null;
  private compare: ReturnType<typeof setInterval> | null = null;
  private resyncing: Promise<void> | null = null;
  private stopped = false;
  private firstSync!: () => void;
  private readonly synced = new Promise<void>((resolve) => {
    this.firstSync = resolve;
  });
  private saving: Promise<void> = Promise.resolve();
  private readonly write = gathered(async () => {
    const plan = renderPlan(this.outline, {
      refused: new Map([...this.refused].map(([path, { reason }]) => [path, reason])),
      badNames: this.badNames,
      conflicts: this.conflicts,
    });
    await writeState(this.dir, this.state);
    await writeAtomic(this.dir, "PLAN.md", plan);
  });
  private readonly reading = atMost(READ_AT_ONCE);

  constructor(options: RelierOptions, api: Api, state: State, release: () => Promise<void>) {
    this.options = options;
    this.api = api;
    this.state = state;
    this.release = release;
    this.dir = options.dir;
    this.wait = options.wait ?? sleep;
    this.done = new Promise((resolve) => {
      this.finish = resolve;
    });
  }

  /**
   * Joins the room, then fills the folder from the outline read on that join: a change committed
   * before the room listened is in that read. Answers false when stopped before.
   */
  async start(outline: BoardOutlineDTO): Promise<boolean> {
    this.outline = outline;
    this.queue = await SendQueue.open({
      journal: join(this.dir, STATE_DIR, "queue.json"),
      link: this.state.link,
      send: (entry) => this.send(entry),
      wait: this.wait,
      onRefused: (entry, reason, scope) => this.refuse(entry, reason, scope),
      onFault: (error) => this.fault(error),
    });
    void this.listen();
    await Promise.race([this.synced, this.done]);
    if (this.stopped) return false;
    this.watcher = watch(this.dir, { recursive: true }, (_event, name) => {
      if (name) this.touched(name.toString().split(sep).join("/"));
    });
    this.watcher.on("error", () => {
      // The rescan catches what a watcher lost.
    });
    this.rescan = setInterval(() => void this.scan(), this.options.rescanMs ?? 30_000);
    return true;
  }

  /** Whether a version of the path waits to be sent, or is being sent. */
  queued(path: string): boolean {
    return this.queue.has(path);
  }

  async stop(): Promise<void> {
    await this.end("");
  }

  /** Resolves once what was heard and written is handled: for tests and the integration run. */
  async settled(): Promise<void> {
    await sleep((this.options.debounceMs ?? 150) * 3);
    for (;;) {
      await Promise.allSettled([...this.running]);
      await this.queue.idle().catch(() => {});
      await this.saving;
      if (this.running.size === 0 && this.debounces.size === 0) return;
      await sleep(10);
    }
  }

  private async end(message: string): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.abort.abort();
    this.watcher?.close();
    if (this.rescan) clearInterval(this.rescan);
    this.stopComparing();
    for (const timer of this.debounces.values()) clearTimeout(timer);
    this.debounces.clear();
    this.queue.stop(new CliError(message || "Arrêté."));
    await Promise.allSettled([...this.running]);
    await this.saving;
    await this.release();
    if (message) this.options.print(message);
    this.finish(message);
  }

  /** One operation on a path at a time, tracked so `settled()` and `end()` wait for it. */
  private onPath(path: string, work: () => Promise<void>): Promise<void> {
    const previous = this.chains.get(path) ?? Promise.resolve();
    const next = previous.then(work).catch((error: unknown) => this.fault(error));
    this.chains.set(path, next);
    this.running.add(next);
    void next.finally(() => {
      this.running.delete(next);
      if (this.chains.get(path) === next) this.chains.delete(path);
    });
    return next;
  }

  /** Never awaits the end: the operation that failed is among those the end waits for. */
  private fault(error: unknown): void {
    if (error instanceof ApiRefusal && error.status === 401) return void this.revoked(error);
    if (error instanceof ApiRefusal && error.status === 403) return void this.end(forbidden(error));
    if (error instanceof CliError) return void this.end(error.message);
    if (error instanceof UnansweredError || error instanceof ApiRefusal) {
      this.options.print(`Une lecture a échoué (${error.message}) : elle sera reprise.`);
      return;
    }
    void this.end(`boardy s'arrête sur une erreur inattendue : ${String(error)}`);
  }

  private async revoked(error: ApiRefusal): Promise<void> {
    if (error.code === "AGENT_LINK_REVOKED")
      await this.options.store.forget(this.state.origin, this.state.link);
    await this.end(
      error.code === "AGENT_LINK_REVOKED"
        ? REVOKED
        : "Le tableau refuse ce lien : boardy s'arrête. Crée un nouveau lien dans les réglages.",
    );
  }

  private save(): Promise<void> {
    this.saving = this.write();
    return this.saving;
  }

  // The local side: what the watcher and the rescan see.

  private touched(path: string): void {
    if (this.stopped) return;
    const classified = classify(path);
    if ("ignored" in classified) return;
    const pending = this.debounces.get(path);
    if (pending) clearTimeout(pending);
    this.debounces.set(
      path,
      setTimeout(() => {
        this.debounces.delete(path);
        void this.onPath(path, () => this.changedHere(path));
      }, this.options.debounceMs ?? 150),
    );
  }

  /**
   * Reads the folder now, as the periodic rescan does, without waiting for the system's file watch:
   * what was written is queued before this returns. The tests write then call it.
   */
  async scanNow(): Promise<void> {
    if (!this.stopped) await this.scan();
  }

  private async scan(): Promise<void> {
    for (const path of await this.files()) void this.onPath(path, () => this.changedHere(path));
  }

  private async files(): Promise<string[]> {
    const entries = await readdir(this.dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(this.dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
      .filter((path) => !("ignored" in classify(path)));
  }

  private async local(path: string): Promise<Buffer | null> {
    try {
      return await readFile(join(this.dir, path));
    } catch {
      return null;
    }
  }

  /** A file of the folder written: queued when its content differs from the last known. */
  private async changedHere(path: string): Promise<void> {
    if (this.stopped) return;
    const classified = classify(path);
    if ("ignored" in classified) return;
    const bytes = await this.local(path);
    if (bytes === null) return;
    if ("refused" in classified) {
      if (this.badNames.has(path)) return;
      this.badNames.set(path, classified.refused);
      await this.save();
      return;
    }
    const hash = sha(bytes);
    if (hash === this.state.files[path]) return;
    const refusal = this.refused.get(path);
    if (refusal?.sha256 === hash) return;
    if (refusal) {
      this.refused.delete(path);
      await this.save();
    }
    await this.queue.add(path, classified.kind, hash);
  }

  // The send.

  private routeOf(kind: FileKind, name: string): string {
    const board = `/api/v1/boards/${this.state.boardId}`;
    const project = `/api/v1/projects/${this.state.projectId}`;
    if (kind === "screen") return `${board}/screens/${encodeURIComponent(name)}`;
    if (kind === "part") return `${board}/parts/${encodeURIComponent(name)}`;
    if (kind === "variables") return `${project}/variables`;
    return `${project}/assets/${encodeURIComponent(name)}`;
  }

  private async send(entry: Entry): Promise<Outcome> {
    const bytes = await this.local(entry.path);
    // Removed or changed since: the newer version is queued by the watcher, a removal is never sent.
    if (bytes === null || sha(bytes) !== entry.sha256) return { kind: "sent" };
    // The room told it before its answer came, which was lost: the board holds it.
    if (this.state.files[entry.path] === entry.sha256) return { kind: "sent" };
    const name = entry.path.split("/").at(-1) ?? entry.path;
    const mediaType = ASSET_TYPES[name.split(".").at(-1) ?? ""] ?? "application/octet-stream";
    const text = Buffer.from(bytes).toString("utf8");
    // The board's version this one was made from: a part or the sheet someone else wrote since is
    // refused, never written over. A screen's is in the board's versions.
    const base = this.state.files[entry.path];
    const body = () =>
      entry.kind === "variables"
        ? { css: text, base }
        : entry.kind === "asset"
          ? { mediaType, data: Buffer.from(bytes).toString("base64") }
          : { html: text, ...(entry.kind === "part" ? { base } : {}) };
    try {
      // A video goes in raw bytes to an upload address, never in base64, which no route takes for one.
      if (entry.kind === "asset" && mediaType.startsWith("video/")) {
        const query = new URLSearchParams({ name, mediaType, size: String(bytes.length) });
        const address = await this.api.call<UploadAddressDTO>(
          "GET",
          `/api/v1/projects/${this.state.projectId}/upload-address?${query}`,
        );
        await this.api.upload(address.url, bytes, mediaType);
      } else
        await this.api.call<AssetDTO>("PUT", this.routeOf(entry.kind, name), {
          json: body(),
          headers: { "idempotency-key": entry.key },
        });
    } catch (error) {
      if (error instanceof ApiRefusal && error.code === "REVISION_CHANGED")
        return this.overtaken(entry);
      return this.outcomeOf(error, entry.kind);
    }
    await this.onPath(entry.path, async () => {
      this.refused.delete(entry.path);
      await this.holds(entry.kind, entry.path, bytes);
    });
    return { kind: "sent" };
  }

  /**
   * Refused because someone else wrote the file meanwhile: theirs is read at once and dealt with as
   * one the room tells. What the board holds is still what this version was made from when the other
   * write was a screen's, which names none, or was taken back: the same is sent again.
   */
  private async overtaken({ kind, path }: Entry): Promise<Outcome> {
    let outcome: Outcome = { kind: "retry" };
    if (kind !== "part" && kind !== "variables") return outcome;
    await this.onPath(path, async () => {
      const theirs = await this.fetch(kind, path, null);
      if ((theirs === null ? undefined : sha(theirs)) === this.state.files[path]) return;
      await this.take(kind, path, theirs);
      outcome = { kind: "sent" };
    });
    return outcome;
  }

  private outcomeOf(error: unknown, kind: FileKind): Outcome {
    if (error instanceof UnansweredError) return { kind: "retry" };
    if (!(error instanceof ApiRefusal)) throw error;
    if (error.status === 429) return { kind: "budget", seconds: error.retryAfter ?? 1 };
    if (error.status >= 500) return { kind: "retry" };
    if (error.status === 401) {
      void this.revoked(error);
      return { kind: "stop", error };
    }
    if (error.status === 403) {
      void this.end(forbidden(error));
      return { kind: "stop", error };
    }
    // A link opened on boards alone reads the project's sheet and assets but never writes them.
    if (error.status === 404 && (kind === "variables" || kind === "asset"))
      return {
        kind: "refused",
        scope: true,
        reason:
          "`variables.css` et `assets/` appartiennent au projet, et ce lien n'ouvre que des tableaux. Demande à la personne un lien ouvert sur le projet.",
      };
    if (error.status === 404)
      return {
        kind: "refused",
        scope: true,
        reason: "hors de ce que le lien ouvre (le tableau ou le projet n'est pas dans sa portée).",
      };
    return { kind: "refused", reason: refusalOf(error, kind) };
  }

  private async refuse(entry: Entry, reason: string, scope: boolean): Promise<void> {
    this.refused.set(entry.path, { sha256: entry.sha256, reason, scope });
    await this.save();
    this.options.print(`${entry.path} n'est pas parti : ${reason}`);
  }

  // The pull.

  private async listen(): Promise<void> {
    try {
      const result = await listen({
        api: this.api,
        boardId: this.state.boardId,
        signal: this.abort.signal,
        wait: this.wait,
        onEvent: (event) => this.heard(event),
        onCut: () => {
          this.stopComparing();
          this.options.print("La connexion au tableau est coupée : nouvelle tentative.");
        },
      });
      if (result === "ended") await this.end(ACCESS_ENDED);
    } catch (error) {
      this.fault(error);
    }
  }

  private async heard(event: LiveEvent): Promise<void> {
    if (this.stopped) return;
    if (event.type === "joined") {
      // Read after the room listens, the first join's included: nothing committed falls between.
      this.stopComparing();
      await this.resyncNow();
      if (this.stopped) return;
      await this.retryScoped();
      // Stopped while the refused files were tried again: no comparison is left running after the end.
      if (this.stopped) return;
      this.firstSync();
      this.compare = setInterval(
        () => {
          if (!this.resyncing)
            this.resyncNow()
              .then(() => this.retryScoped())
              .catch((error: unknown) => this.fault(error));
        },
        this.options.resyncMs ?? 5 * 60_000,
      );
      return;
    }
    if (event.type === "changed")
      await this.onPath(event.path, () =>
        this.pull(KIND_OF[event.subject], event.path, event.sha256, null),
      );
  }

  /**
   * The files refused as outside the link, tried again at each join and each comparison: a scope
   * widened changes nothing the room says, so this is how a widened link's files leave.
   */
  private async retryScoped(): Promise<void> {
    const paths = [...this.refused].filter(([, refusal]) => refusal.scope).map(([path]) => path);
    for (const path of paths) this.refused.delete(path);
    if (paths.length > 0) await this.save();
    await Promise.all(paths.map((path) => this.onPath(path, () => this.changedHere(path))));
  }

  private stopComparing(): void {
    if (this.compare) clearInterval(this.compare);
    this.compare = null;
  }

  /** The outline read again and compared, after the one running: its read may predate a join. */
  private resyncNow(): Promise<void> {
    const run = (this.resyncing ?? Promise.resolve())
      .catch(() => {})
      .then(() => readOutline(this.api, this.state.boardId))
      .then((outline) => this.resync(outline))
      .finally(() => {
        if (this.resyncing === run) this.resyncing = null;
      });
    this.resyncing = run;
    return run;
  }

  /** The outline read, every hash compared: what changed there is pulled, what changed here sent. */
  private async resync(outline: BoardOutlineDTO): Promise<void> {
    this.outline = outline;
    const there = new Map<string, { kind: FileKind; sha256: string; url: string | null }>();
    for (const screen of outline.screens)
      there.set(screen.path, { kind: "screen", sha256: screen.sha256, url: null });
    for (const part of outline.parts)
      there.set(part.path, { kind: "part", sha256: part.sha256, url: null });
    if (outline.variables.sha256)
      there.set("variables.css", {
        kind: "variables",
        sha256: outline.variables.sha256,
        url: null,
      });
    for (const asset of outline.assets)
      there.set(asset.path, { kind: "asset", sha256: asset.sha256, url: asset.url });
    const work: Promise<void>[] = [];
    for (const [path, file] of there)
      work.push(this.onPath(path, () => this.pull(file.kind, path, file.sha256, file.url)));
    for (const path of Object.keys(this.state.files))
      if (!there.has(path))
        work.push(this.onPath(path, () => this.pull(classifiedKind(path), path, null, null)));
    await Promise.all(work);
    for (const path of await this.files())
      if (!there.has(path)) work.push(this.onPath(path, () => this.changedHere(path)));
    await Promise.all(work);
    // A stop released the folder while this read ran: nothing is written after.
    if (this.stopped) return;
    await this.save();
  }

  /** The board holds `sha256` at `path` (`null`: removed there): the folder follows, the board's version winning. */
  private async pull(
    kind: FileKind,
    path: string,
    sha256: string | null,
    url: string | null,
  ): Promise<void> {
    if (this.stopped) return;
    // A name the folder would not send is not one it writes or takes away either: what the board
    // says, and the state this folder came with, name its own files alone.
    const named = classify(path);
    if (!("kind" in named) || named.kind !== kind) {
      delete this.state.files[path];
      return;
    }
    const bytes = await this.local(path);
    const here = bytes === null ? null : sha(bytes);
    if (here === sha256) {
      if (sha256 === null && path in this.state.files) {
        delete this.state.files[path];
        this.forget(path);
        await this.save();
      }
      if (bytes !== null && this.state.files[path] !== sha256) await this.holds(kind, path, bytes);
      return;
    }
    // Our own write told by the room before its PUT answered: a newer version queued stays queued.
    if (sha256 !== null && sha256 === this.queue.inFlight(path)) {
      this.state.files[path] = sha256;
      this.know(kind, path, sha256, bytes?.length ?? 0);
      await this.save();
      return;
    }
    // A version of ours the board already holds, while a newer one waits to be sent.
    if (sha256 !== null && this.state.files[path] === sha256 && here !== null) {
      await this.changedHere(path);
      return;
    }
    const content = sha256 === null ? null : await this.fetch(kind, path, url);
    if (sha256 !== null && content === null) return;
    await this.take(kind, path, content);
  }

  /**
   * Another's version (`null`: removed) takes the file's place here, what was not sent put with it
   * or aside. The folder first, then the state that says so: cut between the two, the next run finds
   * the board's version there. The other way round it would find an older file the state calls newer
   * than the board's, and send it.
   */
  private async take(kind: FileKind, path: string, theirs: Buffer | null): Promise<void> {
    // Read once theirs is here: what was written while it came is not lost under it.
    const mine = await this.local(path);
    if (theirs && mine?.equals(theirs)) return this.holds(kind, path, theirs);
    const here = mine && sha(mine);
    const unsent = this.queue.has(path) || here !== this.state.files[path];
    if (unsent && mine !== null && here !== null) {
      const both = theirs && (await this.together(kind, path, mine, theirs));
      if (theirs && both) {
        await writeAtomic(this.dir, path, both);
        await this.holds(kind, path, theirs);
        this.options.print(
          `${path} a changé sur le tableau en même temps qu'ici, à un autre endroit : les deux changements y sont.`,
        );
        return this.changedHere(path);
      }
      await this.setAside(path, mine, here);
    }
    this.refused.delete(path);
    if (theirs === null) {
      await removeFile(this.dir, path);
      delete this.state.files[path];
      this.forget(path);
      await this.save();
      return;
    }
    await writeAtomic(this.dir, path, theirs);
    await this.holds(kind, path, theirs);
  }

  /** The board holds `bytes` at `path`: what the next version written here is made from. */
  private async holds(kind: FileKind, path: string, bytes: Uint8Array): Promise<void> {
    const sha256 = sha(bytes);
    this.state.files[path] = sha256;
    this.know(kind, path, sha256, bytes.length);
    await this.save();
    if (kind === "part" || kind === "variables")
      await writeAtomic(this.dir, `${BASES_DIR}/${path}`, bytes);
  }

  /** The two versions of a part or of the sheet in one text; `null` where a person has to choose. */
  private async together(
    kind: FileKind,
    path: string,
    mine: Buffer,
    theirs: Buffer,
  ): Promise<string | null> {
    if (kind !== "part" && kind !== "variables") return null;
    const base = await this.local(`${BASES_DIR}/${path}`);
    if (base === null || sha(base) !== this.state.files[path]) return null;
    return merged(kind, base.toString("utf8"), mine.toString("utf8"), theirs.toString("utf8"));
  }

  private async setAside(path: string, bytes: Buffer, hash: string): Promise<void> {
    await this.queue.drop(path);
    const copy = `${CONFLICTS_DIR}/${path}.${hash.slice(0, 12)}.html`;
    await writeAtomic(this.dir, copy, bytes);
    this.conflicts.push({ copy, path });
    this.options.print(
      `${path} a été changé sur le tableau pendant que tu le modifiais : sa version gagne, la tienne est dans ${copy}.`,
    );
  }

  private fetch(kind: FileKind, path: string, url: string | null): Promise<Buffer | null> {
    return this.reading(() => {
      // Its turn came after the stop: nothing is known of the file, which is not to say it is gone.
      if (this.stopped) throw new CliError("Arrêté.");
      return this.readFile(kind, path, url);
    });
  }

  private async readFile(kind: FileKind, path: string, url: string | null): Promise<Buffer | null> {
    const name = path.split("/").at(-1) ?? path;
    try {
      if (kind === "screen" || kind === "part") {
        const file = await this.api.call<ScreenFileDTO>("GET", this.routeOf(kind, name));
        return Buffer.from(file.html, "utf8");
      }
      if (kind === "variables") {
        const sheet = await this.api.call<VariablesDTO>(
          "GET",
          `/api/v1/projects/${this.state.projectId}/variables`,
        );
        return Buffer.from(sheet.css, "utf8");
      }
      // An asset is read at the board's signed address, which only the outline gives.
      const address =
        url ??
        (await readOutline(this.api, this.state.boardId)).assets.find((a) => a.path === path)?.url;
      return address ? Buffer.from(await this.api.download(address)) : null;
    } catch (error) {
      if (error instanceof ApiRefusal && error.status === 404) return null;
      throw error;
    }
  }

  /** The outline kept in step with what the room told, until the next resync reads it whole. */
  private know(kind: FileKind, path: string, sha256: string, size: number): void {
    const outline = this.outline;
    if (kind === "screen") {
      const screen = outline.screens.find((s) => s.path === path);
      if (screen) screen.sha256 = sha256;
      else
        outline.screens.push({
          id: "",
          path,
          title: path.replace(/\.html$/, ""),
          pageId: "",
          page: outline.screens.at(-1)?.page ?? "Page",
          sections: [],
          sha256,
          warnings: [],
          faults: [],
          missingParts: [],
          writtenByAgent: true,
        });
    } else if (kind === "part") {
      const part = outline.parts.find((p) => p.path === path);
      if (part) part.sha256 = sha256;
      else outline.parts.push({ path, sha256, usedBy: [] });
    } else if (kind === "variables") outline.variables.sha256 = sha256;
    else {
      const asset = outline.assets.find((a) => a.path === path);
      if (asset) Object.assign(asset, { sha256, size });
      else outline.assets.push({ path, sha256, size, url: "", used: null });
    }
  }

  private forget(path: string): void {
    const outline = this.outline;
    outline.screens = outline.screens.filter((s) => s.path !== path);
    outline.parts = outline.parts.filter((p) => p.path !== path);
    outline.assets = outline.assets.filter((a) => a.path !== path);
    if (path === "variables.css") outline.variables.sha256 = null;
  }
}

function classifiedKind(path: string): FileKind {
  const classified = classify(path);
  return "kind" in classified ? classified.kind : "screen";
}

/** The API's bounds (`SCREEN_LIMITS`), copied since Node loads none of `@app/types`. */
const SIZE_LIMITS: Record<FileKind, string> = {
  screen: "2 Mo",
  part: "512 Ko",
  variables: "256 Ko",
  asset: "10 Mo",
};

/**
 * Why the API refused a file, in French: its detail is English, and a body past the route's
 * ceiling answers `PAYLOAD_TOO_LARGE` with no bound named.
 */
function refusalOf(error: ApiRefusal, kind: FileKind): string {
  if (error.code === "FILE_TOO_LARGE" || error.code === "PAYLOAD_TOO_LARGE")
    return `il dépasse ${SIZE_LIMITS[kind]} : réduis-le, puis enregistre-le de nouveau.`;
  if (error.code === "FILE_TYPE_REFUSED")
    return "son contenu n'est pas celui que son extension annonce : remplace-le par un vrai fichier de ce type, ou corrige son extension.";
  return error.message;
}

function forbidden(error: ApiRefusal): string {
  if (error.code === "ORGANIZATION_BOUNDS_REACHED")
    return "L'organisation est pleine : la bêta s'arrête à 5 000 écrans et 5 Go de fichiers. Ouvre Boardy, qui dit comment avoir plus de place, puis relance boardy.";
  return `Le tableau refuse cet envoi (${error.message}) : vérifie ce que le lien peut faire dans les réglages, puis relance boardy.`;
}
