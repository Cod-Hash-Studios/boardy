/**
 * A text as a search compares it, case and accents aside: "maquette" finds "Mâquette". As long as the
 * text it was for the letters a keyboard writes, so a place in one is a place in the other.
 */
export const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
