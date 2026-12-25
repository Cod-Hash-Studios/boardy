/**
 * Anything but the writings whose letters each keep one shape and stand side by side: joined
 * (Arabic), reordered or stacked (those of India, Thai), read from the right (Hebrew), a mark
 * apart from its letter, an emoji.
 */
const DRAWN_WHOLE =
  /[^\p{Script=Common}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\p{Emoji_Presentation}/u;

/** Whether a text is right only drawn at once, never letter by letter. */
export function isDrawnWhole(text: string): boolean {
  return DRAWN_WHOLE.test(text);
}

const readers = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** What a reader counts as its characters: half of an emoji, or a letter without its vowel, is none. */
export function charactersOf(text: string): string[] {
  return Array.from(readers.segment(text), ({ segment }) => segment);
}
