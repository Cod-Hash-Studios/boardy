import { createHash, randomBytes } from "node:crypto";
import {
  DESKTOP_AUTHORIZE_PAGE,
  type DesktopExchange,
  type DesktopRequest,
  readDesktopReturn,
} from "@app/types/modules/auth/desktop";
import { sameInConstantTime } from "@app/utils/secrets";

/**
 * The app's half of its sign-in (docs/desktop.md): the verifier and the state never leave this
 * process but for the exchange, so a link another program sends is worth nothing.
 */
export class SignIn {
  #asked: { state: string; codeVerifier: string } | null = null;

  /** The page to open in the system's browser. A second start forgets the first. */
  begin(): string {
    const codeVerifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    this.#asked = { state, codeVerifier };
    const request: DesktopRequest = {
      codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
      state,
    };
    return `${DESKTOP_AUTHORIZE_PAGE}?${new URLSearchParams({ ...request })}`;
  }

  /** What to exchange for the session, once; `null` for a link this app did not ask for. */
  take(address: string): DesktopExchange | null {
    const back = readDesktopReturn(address);
    const asked = this.#asked;
    if (!back || !asked || !sameInConstantTime(back.state, asked.state)) return null;
    this.#asked = null;
    return { code: back.code, codeVerifier: asked.codeVerifier };
  }
}
