import { BitmapFont, BitmapText, Cache, Text, type TextStyleOptions } from "pixi.js";
import { unheard } from "./drawn-texture";
import { isDrawnWhole } from "./writing";

export const FONT_SIZE = 12;
const FONT_WEIGHT = "600";
/** Around what is drawn whole, for the marks that stand far above or below their letters. */
const PADDING = 6;
/** Their words are read in their own direction, the ellipsis of a cut one at its end. */
const ISOLATE = "\u2068";
const END_OF_ISOLATE = "\u2069";

export type Words = BitmapText | Text;

let fonts = 0;

/**
 * Writes the board's words, one size at any zoom. Most are laid letter by letter from one picture
 * of the font, any number of them one draw. What cannot be, joined or stacked letters, is drawn
 * whole by the browser, a picture for each.
 */
export class Lettering {
  readonly #font = `board-title-${fonts++}`;
  readonly #ruler: CanvasRenderingContext2D;
  readonly #style: TextStyleOptions;
  readonly #dpr: number;
  readonly #spare: BitmapText[] = [];

  constructor(fontFamily: string, dpr: number) {
    this.#dpr = dpr;
    this.#style = { fontFamily, fontSize: FONT_SIZE, fontWeight: FONT_WEIGHT };
    BitmapFont.install({
      name: this.#font,
      resolution: dpr,
      dynamicFill: true,
      style: { ...this.#style, fill: 0xffffff },
    });
    const ruler = document.createElement("canvas").getContext("2d");
    if (!ruler) throw new Error("The browser gave no 2D canvas to measure words on");
    ruler.font = `${FONT_WEIGHT} ${FONT_SIZE}px ${fontFamily}`;
    this.#ruler = ruler;
  }

  readonly measure = (text: string): number => this.#ruler.measureText(text).width;

  /** Words that say `text`, made from `former` when it can say them. */
  write(text: string, ink: number, former?: Words): Words {
    const whole = isDrawnWhole(text);
    let words = former;
    if (words && words instanceof Text !== whole) {
      this.drop(words);
      words = undefined;
    }
    words ??= whole ? this.#whole() : (this.#spare.pop() ?? this.#lettered());
    const said = whole ? `${ISOLATE}${text}${END_OF_ISOLATE}` : text;
    if (words.text !== said) words.text = said;
    this.paint(words, ink);
    return words;
  }

  paint(words: Words, ink: number): void {
    // Drawn whole, in its ink and never tinted: an emoji keeps its own colours.
    if (words instanceof Text) words.style.fill = ink;
    else words.tint = ink;
  }

  drop(words: Words): void {
    words.removeFromParent();
    if (words instanceof BitmapText) this.#spare.push(words);
    else words.destroy();
  }

  /** After every layer it wrote for. */
  destroy(): void {
    for (const words of this.#spare) words.destroy();
    const { pages } = Cache.get<BitmapFont>(`${this.#font}-bitmap`);
    for (const { texture } of pages) unheard(texture.source);
    BitmapFont.uninstall(this.#font);
  }

  #whole(): Text {
    return new Text({
      resolution: this.#dpr,
      roundPixels: true,
      style: { ...this.#style, padding: PADDING },
    });
  }

  #lettered(): BitmapText {
    return new BitmapText({
      roundPixels: true,
      style: { fontFamily: this.#font, fontSize: FONT_SIZE, fill: 0xffffff },
    });
  }
}
