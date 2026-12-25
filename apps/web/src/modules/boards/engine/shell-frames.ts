import type { ShellPackage } from "./packages";
import type { ViewMotion } from "./view-motion";

/** Pages kept on the machine (`./packages.ts`): what the live layer asks of them. */
export interface ShellSource {
  shellFor(id: string): string | null;
  packageOf(id: string): Promise<ShellPackage | null>;
  failed(id: string): void;
  want(view: readonly string[], ahead: readonly string[], resting: boolean): void;
  /** Whether the screen's page is on its way to the machine: laid from its address, it would read 75 files. */
  coming(id: string): boolean;
  /** Whether the view's lane reads the screen's page now. */
  reading(id: string): boolean;
  /** The shell's address, once the files index is read. */
  shellAddress(): string | null;
}

/**
 * How long a page looked at waits for its package (`./packages.ts`) before it is read from its
 * address, one request and the files missing against seventy-five: a moment for its read to be sent, then as long as the view's
 * lane reads it, up to `PACKAGE_READ_MS`.
 */
const PACKAGE_WAIT_MS = 1500;
const PACKAGE_READ_MS = 5000;
/**
 * A page laid ahead, hidden, is written from the machine once the view has rested this long, one
 * at a time: written at the 70 ms pauses of a gesture on a loaded machine, every page laid ahead
 * was parsed and run at once, the next frames slower, the pauses longer, more pages written.
 */
const AHEAD_WRITE_REST_MS = 400;
/**
 * A frame laid from the shell whose shell has said nothing this long, in milliseconds, failed to
 * load it (a lossy link, an address no longer served across a release): its screen is read from
 * its address, or its page would never show.
 */
const SHELL_SILENT_MS = 5000;

/** What the frames laid from the shell ask of the layer that lays them. */
interface ShellPages {
  /** Whether a screen's page is written at the view's first pause. */
  readonly showsAtRest: (id: string) => boolean;
  /** A frame whose page cannot be written from the machine: it is to be laid from its address. */
  readonly unwritten: (frame: HTMLIFrameElement, id: string) => void;
  /** A page waited long enough for its package: the view is looked at again. */
  readonly look: () => void;
}

/** The frames laid from the screens' shell, whose pages are written from the machine (`./packages.ts`). */
export class ShellFrames {
  /** Pages kept on the machine, written into the screens' shell (`./packages.ts`); none, from their address. */
  #shells: ShellSource | null = null;
  /** The frames laid from the shell, with their screen. */
  #fromShell = new Map<HTMLIFrameElement, string>();
  /** The frames whose shell was answered since they were laid: a page written may say it again. */
  #answered = new WeakSet<HTMLIFrameElement>();
  /** The shells laid that have not spoken yet, each with the moment it is given up on. */
  #silent = new Map<HTMLIFrameElement, ReturnType<typeof setTimeout>>();
  /** Pages the shell asked for while the view moved: written as it rests. */
  #toWrite: { id: string; write: () => void }[] = [];
  /** Pages laid ahead, hidden: written one at a time once the view has rested `AHEAD_WRITE_REST_MS`. */
  #toWriteAhead: { id: string; write: () => void }[] = [];
  #aheadTimer: ReturnType<typeof setTimeout> | undefined;
  /** Since when a page looked at waits for its package, by screen. */
  #waiting = new Map<string, number>();
  #waitTimer: ReturnType<typeof setTimeout> | undefined;
  #waitAt = Number.POSITIVE_INFINITY;
  /** The shell's address loaded once, ahead of any page: the first page laid from it reads it from the cache. */
  #warmed: string | null = null;
  readonly #root: HTMLElement;
  readonly #motion: ViewMotion;
  readonly #pages: ShellPages;

  constructor(root: HTMLElement, motion: ViewMotion, pages: ShellPages) {
    this.#root = root;
    this.#motion = motion;
    this.#pages = pages;
  }

  take(source: ShellSource | null): void {
    this.#shells = source;
  }

  /** Whether pages are kept on the machine at all. */
  get isOn(): boolean {
    return this.#shells !== null;
  }

  has(frame: HTMLIFrameElement): boolean {
    return this.#fromShell.has(frame);
  }

  /** The pages missing on the machine, in the order they are read, and the shell itself. */
  want(view: readonly string[], ahead: readonly string[], resting: boolean): void {
    this.#shells?.want(view, ahead, resting);
    this.#warm();
  }

  /**
   * Loads the shell once in a frame no one sees, then lets it go: at a first visit the first page
   * laid from the machine read it over a connection opened for it, a second and more on a slow link.
   */
  #warm(): void {
    const url = this.#shells?.shellAddress() ?? null;
    if (!url || url === this.#warmed) return;
    this.#warmed = url;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
    frame.addEventListener("load", () => frame.remove(), { once: true });
    frame.src = url;
    this.#root.append(frame);
  }

  /**
   * Whether a page waits for its package rather than being read from its address now: one laid
   * ahead until its package is on the machine; one looked at `PACKAGE_WAIT_MS` for its read to
   * start, then while the view's lane reads it, `PACKAGE_READ_MS` at most.
   */
  awaits(id: string, ahead: boolean, isUsed: boolean): boolean {
    const shells = this.#shells;
    if (!shells || isUsed || shells.shellFor(id) || !shells.coming(id)) {
      this.#waiting.delete(id);
      return false;
    }
    if (ahead) return true;
    const now = performance.now();
    const since = this.#waiting.get(id) ?? now;
    this.#waiting.set(id, since);
    const at = since + (shells.reading(id) ? PACKAGE_READ_MS : PACKAGE_WAIT_MS);
    if (now >= at) return false;
    // The earliest of the pages waiting: each looks again at its own time.
    if (at < this.#waitAt) {
      clearTimeout(this.#waitTimer);
      this.#waitAt = at;
      this.#waitTimer = setTimeout(() => {
        this.#waitAt = Number.POSITIVE_INFINITY;
        this.#pages.look();
      }, at - now);
    }
    return true;
  }

  /** Where a screen's frame is laid from: the shell when its page is on the machine, else its address. */
  source(frame: HTMLIFrameElement, id: string, url: string, editing: boolean): string {
    // A screen used in place, or changed by its own page, stays on its address.
    const shell = editing ? null : (this.#shells?.shellFor(id) ?? null);
    this.#heard(frame);
    if (shell) {
      this.#fromShell.set(frame, id);
      this.#answered.delete(frame);
      this.#silent.set(
        frame,
        setTimeout(() => {
          this.#silent.delete(frame);
          if (this.#fromShell.get(frame) !== id) return;
          this.#shells?.failed(id);
          this.#toAddress(frame, id);
        }, SHELL_SILENT_MS),
      );
    } else this.#fromShell.delete(frame);
    return shell ?? url;
  }

  /** A frame's shell heard from, sent to its address or taken away: no longer waited for. */
  #heard(frame: HTMLIFrameElement): void {
    clearTimeout(this.#silent.get(frame));
    this.#silent.delete(frame);
  }

  /**
   * A frame laid from the shell asks for its page (`boardy:shell`), or says the page could not be
   * written from the machine (`boardy:fallback`). Only the frame laid for that screen is answered,
   * with its own screen's page, its bytes transferred. Whether the message was one of these.
   */
  said(event: MessageEvent): boolean {
    const type = (event.data as { type?: unknown } | null)?.type;
    if (type !== "boardy:shell" && type !== "boardy:fallback") return false;
    for (const [frame, id] of this.#fromShell) {
      if (!frame.contentWindow || frame.contentWindow !== event.source) continue;
      this.#heard(frame);
      if (type === "boardy:fallback" || !this.#shells) {
        this.#shells?.failed(id);
        this.#toAddress(frame, id);
        return true;
      }
      // Once per laying: a page written into the shell posting the shell's message is not answered.
      if (this.#answered.has(frame)) return true;
      this.#answered.add(frame);
      const source = this.#shells;
      const write = () =>
        void source.packageOf(id).then((laid) => {
          if (this.#fromShell.get(frame) !== id) return;
          if (!laid) return this.#toAddress(frame, id);
          frame.contentWindow?.postMessage(laid, "*", [
            laid.document,
            ...laid.files.map((one) => one.bytes),
          ]);
        });
      // Written as the view rests: a page parsed and drawn in a gesture slows the gesture's frames.
      const resting = this.#motion.isResting;
      const rested = resting && performance.now() - this.#motion.movedAt >= AHEAD_WRITE_REST_MS;
      if (rested || (resting && this.#pages.showsAtRest(id))) write();
      else if (resting) {
        this.#toWriteAhead.push({ id, write });
        this.#writeAhead();
      } else this.#toWrite.push({ id, write });
      return true;
    }
    return true;
  }

  /** A frame that goes, or loads its page from elsewhere. */
  forget(frame: HTMLIFrameElement): void {
    this.#fromShell.delete(frame);
    this.#heard(frame);
  }

  #toAddress(frame: HTMLIFrameElement, id: string): void {
    this.forget(frame);
    this.#pages.unwritten(frame, id);
  }

  /** What shows as the view rests is written now; what was laid ahead, hidden, once it has rested. */
  rest(): void {
    for (const one of this.#toWrite.splice(0))
      if (this.#pages.showsAtRest(one.id)) one.write();
      else this.#toWriteAhead.push(one);
    this.#writeAhead();
  }

  #writeAhead(): void {
    clearTimeout(this.#aheadTimer);
    if (this.#toWriteAhead.length === 0) return;
    this.#aheadTimer = setTimeout(
      () => {
        // Written as the hand lets go, by the rest that follows.
        if (this.#motion.isHeld) return;
        // Moved meanwhile: waits for the view to rest again.
        if (performance.now() - this.#motion.movedAt < AHEAD_WRITE_REST_MS)
          return this.#writeAhead();
        this.#toWriteAhead.shift()?.write();
        this.#writeAhead();
      },
      Math.max(0, this.#motion.movedAt + AHEAD_WRITE_REST_MS - performance.now()),
    );
  }

  dispose(): void {
    clearTimeout(this.#aheadTimer);
    clearTimeout(this.#waitTimer);
    for (const timer of this.#silent.values()) clearTimeout(timer);
    this.#silent.clear();
  }
}
