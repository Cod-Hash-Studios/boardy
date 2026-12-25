import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** A rectangle of the window. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The worker that draws a board's tiles, asked for as its canvas opens and nowhere else. */
export const CANVAS_WORKER = /worker[^/]*\.js$/;

/** A board as a person has it open on `page`. */
export class BoardCanvas {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** Opens a board, and returns once it is drawn. */
  async open(boardId: string, query: Record<string, string> = {}): Promise<void> {
    const asked = new URLSearchParams(query).toString();
    await this.page.goto(`/fr/tableaux/${boardId}${asked && `?${asked}`}`);
    await this.shown();
  }

  async shown(): Promise<void> {
    await expect(this.surface).toBeVisible({ timeout: 20_000 });
    await expect(this.page.locator("[data-board-loading]")).toHaveCount(0);
  }

  /** The field words are typed in, on the board. */
  get words(): Locator {
    return this.page.locator("[data-board-words]");
  }

  /** The field a zone's or a section's name is typed in, on the board. */
  get name(): Locator {
    return this.page.locator("[data-board-canvas] input");
  }

  /** A screen's live page, by its name: the canvas draws the name, the page is titled so. */
  screenNamed(name: string): Locator {
    return this.page.locator(`[data-board-layer="live"] iframe[title="${name}"]`);
  }

  /** What hears the pointer. */
  get surface(): Locator {
    return this.page.locator("[data-board-canvas] canvas").first();
  }

  /**
   * How far the board is from a token's colour at a point of the window, in the channel furthest from
   * it. Under 8, it is that colour: the ground is 15 from a zone's.
   */
  async paintedAs(at: { x: number; y: number }, token: string): Promise<number> {
    const point = { x: Math.floor(at.x), y: Math.floor(at.y), w: 1, h: 1 };
    return (await this.#distancesIn(point, token)).indexOf(1);
  }

  /** How many pixels of `rect` the selection is drawn on: what of the board is in the accent, off the pointer. */
  async selectionIn(rect: Rect): Promise<number> {
    await this.page.mouse.move(1, 1);
    return this.#pixelsIn(rect, "--info", (near) => near < 24);
  }

  /**
   * How many pixels of `rect` show ink against the theme's backdrop, by more than 40 in a channel: an
   * outline lost in the backdrop counts none.
   */
  inkIn(rect: Rect): Promise<number> {
    return this.#pixelsIn(rect, "--backdrop", (far) => far > 40);
  }

  /** How many pixels of `rect` stand as far from a token's colour as `counts` asks. */
  async #pixelsIn(rect: Rect, token: string, counts: (far: number) => boolean): Promise<number> {
    const distances = await this.#distancesIn(rect, token);
    return distances.reduce((sum, count, far) => (counts(far) ? sum + count : sum), 0);
  }

  /**
   * How many pixels of the window inside `rect` stand at each distance from a token's colour, in the
   * channel furthest from it. A screenshot: the canvas lies over the screens' own pages.
   */
  async #distancesIn(rect: Rect, token: string): Promise<number[]> {
    const clip = { x: rect.x, y: rect.y, width: rect.w, height: rect.h };
    const shot = [...(await this.page.screenshot({ clip }))];
    return this.page.evaluate(
      async ([png, token]) => {
        const host = document.querySelector<HTMLElement>("[data-board-canvas]");
        if (!host) throw new Error("no canvas");
        const blob = new Blob([new Uint8Array(png)], { type: "image/png" });
        const bitmap = await createImageBitmap(blob);
        const pen = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        if (!pen) throw new Error("no pen");
        pen.fillStyle = getComputedStyle(host).getPropertyValue(token).trim();
        pen.fillRect(0, 0, 1, 1);
        const of = pen.getImageData(0, 0, 1, 1).data;
        pen.drawImage(bitmap, 0, 0);
        const { data } = pen.getImageData(0, 0, bitmap.width, bitmap.height);
        // How many pixels stand at each distance.
        const counted = Array<number>(256).fill(0);
        for (let i = 0; i < data.length; i += 4) {
          const far = Math.max(
            ...[0, 1, 2].map((c) => Math.abs((data[i + c] ?? 0) - (of[c] ?? 0))),
          );
          counted[far] = (counted[far] ?? 0) + 1;
        }
        return counted;
      },
      [shot, token] as const,
    );
  }
}

/** The camera the board settled on and keeps (`board-view`), and where its canvas stands. */
export async function viewOf(page: Page) {
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("board-view")?.includes("zoom") ?? false))
    .toBe(true);
  return page.evaluate(() => {
    const box = document.querySelector<HTMLElement>("[data-board-canvas]")?.getBoundingClientRect();
    const kept = JSON.parse(localStorage.getItem("board-view") ?? "{}") as {
      state?: { cameras?: Record<string, { x: number; y: number; zoom: number }> };
    };
    const camera = Object.values(kept.state?.cameras ?? {})[0];
    if (!box || !camera) throw new Error("no view");
    return { left: box.left, top: box.top, ...camera };
  });
}

export async function drag(
  page: Page,
  from: [number, number],
  to: [number, number],
): Promise<void> {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 12 });
  await page.mouse.up();
}
