import type { fetchPicture } from "@app/canvas/render/tile-cutter";
import type { Picture } from "@app/canvas/render/tiles";
import type { FarCopy, KeptPictures, NearCopy } from "@/lib/kept-pictures";
import { hasRoomAhead, hasRoomForSharp, savesData } from "../engine/ahead";
import type { FarCut } from "./far-pictures";
import type { PictureSize } from "./page-scene";

/** What a screen's images are kept under on this machine: their addresses change at every read. */
export interface KeptScreen {
  readonly page: string;
  readonly screen: string;
  readonly version: string;
}

/** One of a screen's images; `kept` is absent for one no visit after this one could name. */
export interface ScreenPicture extends Picture {
  readonly size: PictureSize;
  readonly kept?: KeptScreen;
}

/** A cut of the page's far view, and the screen's own image it stands in for. */
export interface FarPicture extends FarCut {
  readonly own: ScreenPicture;
}

/**
 * What is read of a screen before it is looked at: its widest image, and a lighter one beside it. A
 * wide screen's sharp image is read while there is room for it, its widest then the lighter one.
 */
export interface AheadScreen extends KeptScreen {
  readonly sharp?: Picture | null;
  readonly widest: Picture;
  readonly mid: Picture | null;
}

/** What the board tells the worker: the screens to read ahead, the nearest first; none while the view moves. */
export interface AheadMessage {
  readonly ahead: readonly AheadScreen[];
}

/** What of `KeptPictures` this reads and writes. */
export type CopyStore = Pick<
  KeptPictures,
  "far" | "near" | "nearOf" | "keepFar" | "keepNear" | "prune" | "trim"
>;

const AT_ONCE = 2;
/** A picture asked for in vain is asked for again, this many times in all, a while apart. */
const TRIES = 4;
const AGAIN_MS = 5000;
/** How long what is read ahead waits before it looks again whether the view still reads. */
const LOOK_MS = 100;

/** The far view's pictures held decoded, at most: a view of the board at a level lies on fewer. */
const SHEETS_AT_MOST = 24;
/** They are given back once nothing was cut from them for this long. */
const SHEETS_MS = 5000;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The screens' images, read from what this machine kept of them (`lib/kept-pictures.ts`), else from
 * their address, then kept. Every screen of the page is read ahead (asked by the owner on
 * 11/12/2026): a view coming close shows none soft while it waits, nor does the next visit.
 */
export class KeptCopies {
  readonly #store: CopyStore | null;
  readonly #fetch: typeof fetchPicture;
  readonly #againMs: number;
  readonly #far = new Map<string, Promise<ReadonlyMap<string, FarCopy>>>();
  /** Reads the view waits for: they come first. */
  #viewing = 0;
  /** What is kept of the page, read once: the version each screen is kept at, how wide, its weight, and all of theirs. */
  #opened: Promise<void> | null = null;
  readonly #held = new Map<string, { version: string; width: number; bytes: number }>();
  #bytes = 0;
  readonly #tries = new Map<string, number>();
  /** The far view's pictures, decoded once for all the screens cut from them. */
  readonly #sheets = new Map<string, Promise<ImageBitmap>>();
  #sheetsTimer: ReturnType<typeof setTimeout> | undefined;
  #stop = new AbortController();

  constructor(store: CopyStore | null, fetch: typeof fetchPicture, againMs = AGAIN_MS) {
    this.#store = store;
    this.#fetch = fetch;
    this.#againMs = againMs;
  }

  async read(picture: Picture | ScreenPicture | FarPicture): Promise<ImageBitmap> {
    this.#viewing++;
    try {
      if (!("own" in picture)) return await this.#readOwn(picture);
      const { own } = picture;
      const held = own.kept && (await this.#keptImage(own, own.kept));
      return held || (await this.#cut(picture).catch(() => this.#readOwn(own)));
    } finally {
      this.#viewing--;
    }
  }

  async #readOwn(picture: Picture | ScreenPicture): Promise<ImageBitmap> {
    if (!("kept" in picture && picture.kept)) return decoded(await this.#fetch(picture));
    const held = await this.#keptImage(picture, picture.kept);
    if (held) return held;
    const [file, beside] = await Promise.all([
      this.#fetch(picture),
      picture.size === "thumb" ? null : this.#store?.near(picture.kept.screen),
    ]);
    const read = await decoded(file);
    this.#keep(picture, picture.kept, file, beside ?? null);
    return read;
  }

  /** A copy the browser no longer reads is as good as none. */
  async #keptImage(picture: ScreenPicture, kept: KeptScreen): Promise<ImageBitmap | null> {
    const held = await this.#heldOf(picture, kept);
    return held && decoded(held).catch(() => null);
  }

  async #cut({ pieces, width, height }: FarPicture): Promise<ImageBitmap> {
    const canvas = new OffscreenCanvas(width, height);
    const ink = canvas.getContext("2d");
    if (!ink) throw new Error("The browser gave no 2D canvas to cut a screen on");
    const sheets = await Promise.all(pieces.map(({ url }) => this.#sheetOf(url)));
    for (const [at, { x, y, w, h, left, top }] of pieces.entries())
      ink.drawImage(sheets[at] as ImageBitmap, x, y, w, h, left, top, w, h);
    return canvas.transferToImageBitmap();
  }

  /** One refused is not asked again while others are cut: their screens go to their own images. */
  #sheetOf(url: string): Promise<ImageBitmap> {
    const sheet = this.#sheets.get(url) ?? this.#fetch({ url }).then(decoded);
    // The longest unused gives way: it comes first.
    this.#sheets.delete(url);
    this.#sheets.set(url, sheet);
    const [oldest] = this.#sheets.keys();
    if (oldest !== undefined && this.#sheets.size > SHEETS_AT_MOST) this.#sheets.delete(oldest);
    clearTimeout(this.#sheetsTimer);
    this.#sheetsTimer = setTimeout(() => this.#sheets.clear(), SHEETS_MS);
    return sheet;
  }

  /** Reads these, in this order and behind what the view asks for, until told again. */
  ahead(screens: readonly AheadScreen[]): void {
    this.#stop.abort();
    this.#stop = new AbortController();
    if (this.#store && screens.length > 0)
      void this.#readAhead(this.#store, screens, this.#stop.signal);
  }

  async #heldOf({ size, width }: ScreenPicture, kept: KeptScreen): Promise<Blob | null> {
    if (!this.#store) return null;
    const { page, screen, version } = kept;
    if (size === "thumb") {
      let far = this.#far.get(page);
      if (!far) {
        far = this.#store.far(page);
        this.#far.set(page, far);
      }
      const copy = (await far).get(screen);
      return copy?.version === version && copy.width >= Math.floor(width) ? copy.blob : null;
    }
    return copyFor(await this.#store.near(screen), version, width)?.blob ?? null;
  }

  /** `beside` is what was kept of the screen: narrower, of the same drawing, it stays with the new one. */
  #keep({ size, width }: ScreenPicture, kept: KeptScreen, blob: Blob, beside: NearCopy | null) {
    const { page, screen, version } = kept;
    const copy = { version, blob, width: Math.round(width) };
    if (size === "thumb") return this.#store?.keepFar(page, screen, copy);
    const isLighter = beside?.version === version && beside.width < copy.width;
    const mid = isLighter ? { blob: beside.blob, width: beside.width } : null;
    this.#store?.keepNear(page, screen, { ...copy, mid });
    this.#count(kept, copy.width, blob.size + (mid?.blob.size ?? 0));
  }

  #count({ screen, version }: KeptScreen, width: number, bytes: number): void {
    // A copy takes the place of the one before it.
    this.#bytes += bytes - (this.#held.get(screen)?.bytes ?? 0);
    this.#held.set(screen, { version, width, bytes });
  }

  /** What is still to be read ahead of a screen, for the room there is: `null` where nothing is. */
  #dueOf({ screen, version, sharp, widest, mid }: AheadScreen) {
    if ((this.#tries.get(`${screen}@${version}`) ?? 0) >= TRIES) return null;
    const held = this.#held.get(screen);
    const width = held?.version === version ? held.width : 0;
    if (sharp && width < Math.floor(sharp.width) && hasRoomForSharp(this.#bytes))
      return { widest: sharp, mid: widest };
    return width < Math.floor(widest.width) ? { widest, mid } : null;
  }

  async #readAhead(
    store: CopyStore,
    screens: readonly AheadScreen[],
    signal: AbortSignal,
  ): Promise<void> {
    this.#opened ??= this.#open(store, screens);
    await this.#opened;
    let read = 0;
    for (let round = 0; !signal.aborted; round++) {
      const left = screens.filter((one) => this.#dueOf(one));
      if (left.length === 0) break;
      if (round > 0) await pause(this.#againMs);
      const lane = async () => {
        for (let next = left.shift(); next; next = left.shift()) {
          while (this.#viewing > 0 && !signal.aborted) await pause(LOOK_MS);
          if (signal.aborted) return;
          if (savesData() || !(await hasRoomAhead(this.#bytes))) return;
          const due = this.#dueOf(next);
          // None: read by the view meanwhile.
          if (due && (await this.#readOne(store, next, due, signal))) read++;
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, lane));
      // Out of room: what is left waits for a visit that has some.
      if (left.length > 0) break;
    }
    if (read > 0) await store.trim();
  }

  /** What the page shows no more is dropped. */
  async #open(store: CopyStore, screens: readonly AheadScreen[]): Promise<void> {
    const versions = new Map(screens.map(({ screen, version }) => [screen, version]));
    for (const page of new Set(screens.map((one) => one.page))) {
      store.prune(page, versions);
      for (const [screen, { version, width, bytes }] of await store.nearOf(page))
        this.#count({ page, screen, version }, width, bytes);
    }
  }

  async #readOne(
    store: CopyStore,
    kept: KeptScreen,
    { widest, mid }: Pick<AheadScreen, "widest" | "mid">,
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      const init = { signal, priority: "low" } as const;
      const held = mid && copyFor(await store.near(kept.screen), kept.version, mid.width);
      const [blob, lighter] = await Promise.all([
        this.#fetch(widest, init),
        held?.blob ?? (mid && this.#fetch(mid, init)),
      ]);
      // A file the browser does not read is not kept: no other of its version would replace it.
      for (const file of [blob, lighter]) if (file) (await decoded(file)).close();
      store.keepNear(kept.page, kept.screen, {
        version: kept.version,
        blob,
        width: Math.round(widest.width),
        mid: mid && lighter && { blob: lighter, width: Math.round(mid.width) },
      });
      this.#count(kept, Math.round(widest.width), blob.size + (lighter?.size ?? 0));
      return true;
    } catch {
      const name = `${kept.screen}@${kept.version}`;
      // Stopped by the view, it was not in vain.
      if (!signal.aborted) this.#tries.set(name, (this.#tries.get(name) ?? 0) + 1);
      return false;
    }
  }
}

/** The lightest file of a copy of this drawing at least `width` wide; a narrower one is as good as none. */
function copyFor(copy: NearCopy | null, version: string, width: number) {
  if (copy?.version !== version) return null;
  return [copy.mid, copy].find((one) => one && one.width >= Math.floor(width)) ?? null;
}

const decoded = (file: Blob) => createImageBitmap(file);
