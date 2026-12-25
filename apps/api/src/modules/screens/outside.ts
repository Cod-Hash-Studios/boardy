import { MINUTE, SECOND } from "@app/utils/time";
import { type PublicFile, publicFile } from "../../integrations/site-icon";
import type { Served } from "./origin";

/**
 * What a screen names on another site, for the renderer alone: a script from a CDN, an image by its
 * address. A visitor's browser asks the site itself (`screenPolicy()`); the renderer has no way out
 * (`integrations/headless-browser`), so the API reads the file for it through the public web's door,
 * which reaches no address of the server's own network, and a drawing shows what a visitor sees.
 * The screens' origin never answers such an address to anyone.
 */

/** Where a file of another site is read, which a test stands in for; `null` reads nothing. */
export type OutsideSource = (address: string, maxBytes: number) => Promise<PublicFile | null>;

const NETWORK: OutsideSource = (address, maxBytes) => publicFile(address, maxBytes);

let source: OutsideSource | null = NETWORK;

/** One file: a photograph, a library. A larger one is not drawn. */
const FILE_BYTES = 8 * 1024 * 1024;
/** One drawing: past these a page's further files are not read. */
const DRAWING_FILES = 80;
const DRAWING_BYTES = 40 * 1024 * 1024;
/**
 * From a drawing's first read of another site: past it the rest is not waited for, so a page that
 * names slow sites is still drawn within the renderer's own deadline, without them.
 */
const DRAWING_MS = 8 * SECOND;
/** What was read is held a while, so a board's hundred screens read a library once. */
const HELD_MS = 10 * MINUTE;
const HELD_FILE_BYTES = 4 * 1024 * 1024;
const HELD_BYTES = 96 * 1024 * 1024;
/** An address that answered nothing is not asked again at once by the next screen. */
const MISSED_MS = MINUTE;
/** One site in a minute, so a board's drawings are never a flood on it. */
const HOST_READS = 600;

interface Held {
  file: PublicFile | null;
  until: number;
}

const HELD = new Map<string, Held>();
let heldBytes = 0;
const READING = new Map<string, Promise<PublicFile | null>>();
const ASKED = new Map<string, { since: number; reads: number }>();

function forget(): void {
  HELD.clear();
  heldBytes = 0;
  ASKED.clear();
}

/** Stands another source in, or none; answers how to undo it. */
export function replaceOutsideSource(next: OutsideSource | null): () => void {
  const before = source;
  source = next;
  forget();
  return () => {
    source = before;
    forget();
  };
}

function drop(address: string): void {
  const held = HELD.get(address);
  if (!held) return;
  heldBytes -= held.file?.bytes.byteLength ?? 0;
  HELD.delete(address);
}

function hold(address: string, file: PublicFile | null, now: number): void {
  drop(address);
  const size = file?.bytes.byteLength ?? 0;
  if (size > HELD_FILE_BYTES) return;
  HELD.set(address, { file, until: now + (file ? HELD_MS : MISSED_MS) });
  heldBytes += size;
  for (const oldest of HELD.keys()) {
    if (heldBytes <= HELD_BYTES && HELD.size <= 4096) break;
    drop(oldest);
  }
}

/** Whether a site may be asked once more this minute. */
function mayAsk(host: string, now: number): boolean {
  const asked = ASKED.get(host);
  if (!asked || now - asked.since >= MINUTE) {
    if (ASKED.size > 4096) ASKED.clear();
    ASKED.set(host, { since: now, reads: 1 });
    return true;
  }
  asked.reads += 1;
  return asked.reads <= HOST_READS;
}

function read(address: string, host: string): Promise<PublicFile | null> {
  const now = Date.now();
  const held = HELD.get(address);
  if (held && held.until > now) return Promise.resolve(held.file);
  const going = READING.get(address);
  if (going) return going;
  const from = source;
  if (!from || !mayAsk(host, now)) return Promise.resolve(null);
  const started = from(address, FILE_BYTES)
    .catch(() => null)
    .then((file) => {
      hold(address, file, Date.now());
      return file;
    })
    .finally(() => READING.delete(address));
  READING.set(address, started);
  return started;
}

/**
 * A drawing's reader of other sites' files, with the drawing's own bounds: each drawing takes a new
 * one. It answers an `https` address alone, and what it reads as its site answered it.
 */
export function outsideReader(): (url: string) => Promise<Served | null> {
  let files = 0;
  let bytes = 0;
  let since: number | null = null;
  return async (url) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:") return null;
    if (files >= DRAWING_FILES || bytes >= DRAWING_BYTES) return null;
    since ??= Date.now();
    if (Date.now() - since > DRAWING_MS) return null;
    files += 1;
    const file = await read(parsed.href, parsed.hostname);
    if (!file) return null;
    bytes += file.bytes.byteLength;
    return {
      status: 200,
      body: file.bytes,
      headers: {
        ...(file.mediaType ? { "Content-Type": file.mediaType } : {}),
        ...(file.allowOrigin ? { "Access-Control-Allow-Origin": file.allowOrigin } : {}),
      },
    };
  };
}
