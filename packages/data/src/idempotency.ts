/**
 * Resubmitting the same values before the API confirms reuses the key, so a lost answer never doubles the action.
 * Once confirmed, the next submit gets a new key even with the same values.
 */
export interface IdempotencyKeys {
  keyFor: (request: unknown) => string;
  /** Call once the API confirmed the action. */
  settle: () => void;
}

let randomUUID: () => string = () => crypto.randomUUID();

/** Hermes has no global `crypto`, so a phone registers `expo-crypto`'s `randomUUID` at boot. */
export function setRandomUUID(generator: () => string): void {
  randomUUID = generator;
}

/** Quoted, because the header is a structured-field string. */
export function newIdempotencyKey(): string {
  return `"${randomUUID()}"`;
}

/** Each file is told by itself: written as JSON, every one reads `{}`. */
const files = new WeakMap<Blob, string>();
function writtenOf(request: unknown): string {
  return JSON.stringify(request, (_, value: unknown) => {
    if (!(value instanceof Blob)) return value;
    const known = files.get(value) ?? newIdempotencyKey();
    files.set(value, known);
    return known;
  });
}

export function createIdempotencyKeys(next: () => string = newIdempotencyKey): IdempotencyKeys {
  let pending: { request: string; key: string } | null = null;
  return {
    keyFor(request) {
      const sent = writtenOf(request);
      if (pending?.request !== sent) pending = { request: sent, key: next() };
      return pending.key;
    },
    settle() {
      pending = null;
    },
  };
}
