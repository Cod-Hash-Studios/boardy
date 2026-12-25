import { LIMITS } from "@app/types";

/** An address JSON writes as it is, each character one byte: no quote, no backslash, no space. */
const PLAIN_ADDRESS = /^https?:\/\/[\x21\x23-\x5b\x5d-\x7e]+$/;

/**
 * A person's name cut to `LIMITS.personName` characters, each at most 6 bytes once in JSON: an
 * OAuth profile's (Google's, GitHub's) comes unchecked, and `live` carries it in a notify.
 */
export function boundedName(name: string): string {
  return Array.from(name).slice(0, LIMITS.personName).join("");
}

/**
 * A person's image kept only as a plain address within `LIMITS.imageUrl`, else `null`, the avatar
 * showing initials: a cut address would point nowhere.
 */
export function boundedImage(image: string | null | undefined): string | null {
  return image && image.length <= LIMITS.imageUrl && PLAIN_ADDRESS.test(image) ? image : null;
}
