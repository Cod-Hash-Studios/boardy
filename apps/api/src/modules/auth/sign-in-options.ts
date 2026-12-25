import { APPLE_KEYS_URL, GOOGLE_KEYS_URL } from "../../integrations/id-tokens";

/**
 * The product's sign-in choices. A fork turns guest accounts on here.
 * Which providers a deployment offers comes from its environment.
 */
export const SIGN_IN_OPTIONS = {
  /** Opened without an address and linked later, keeping every row. */
  anonymous: false,
} as const satisfies { anonymous: boolean };

export interface SignInOptions {
  anonymous: boolean;
  /** The vendors' key URLs, or a test's local peer. */
  keys: { google: string; apple: string };
}

const DEFAULTS: SignInOptions = {
  anonymous: SIGN_IN_OPTIONS.anonymous,
  keys: { google: GOOGLE_KEYS_URL, apple: APPLE_KEYS_URL },
};

let current: SignInOptions = DEFAULTS;

export function signInOptions(): SignInOptions {
  return current;
}

/** A test seam. Returns the function that restores what it replaced. */
export function setSignInOptions(options: Partial<SignInOptions>): () => void {
  const before = current;
  current = { ...current, ...options, keys: { ...current.keys, ...options.keys } };
  return () => {
    current = before;
  };
}
