import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import {
  DESKTOP_AUTHORIZE_PAGE,
  desktopRequestSchema,
  desktopReturnAddress,
} from "@app/types/modules/auth/desktop";
import { DESKTOP_SCHEME } from "@app/types/modules/auth/desktop-links";
import { SignIn } from "../src/sign-in";

const CODE = "c".repeat(43);

function begun() {
  const signIn = new SignIn();
  const page = new URL(signIn.begin(), "https://board.codhash.com");
  return { signIn, page, asked: desktopRequestSchema.parse(Object.fromEntries(page.searchParams)) };
}

describe("the sign-in by the system's browser", () => {
  it("asks with a challenge, and exchanges the code with what it was made of", () => {
    const { signIn, page, asked } = begun();
    expect(page.pathname).toBe(DESKTOP_AUTHORIZE_PAGE);
    const taken = signIn.take(desktopReturnAddress(CODE, asked.state));
    expect(taken?.code).toBe(CODE);
    const verifier = taken?.codeVerifier ?? "";
    expect(page.href).not.toContain(verifier);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(asked.codeChallenge);
  });

  it("takes an answer once", () => {
    const { signIn, asked } = begun();
    const back = desktopReturnAddress(CODE, asked.state);
    expect(signIn.take(back)).not.toBeNull();
    expect(signIn.take(back)).toBeNull();
  });

  it("refuses a link nobody asked for, and still waits for its own", () => {
    const { signIn, asked } = begun();
    expect(new SignIn().take(desktopReturnAddress(CODE, asked.state))).toBeNull();
    expect(signIn.take(desktopReturnAddress(CODE, "x".repeat(43)))).toBeNull();
    expect(signIn.take(desktopReturnAddress(CODE, asked.state))).not.toBeNull();
  });

  it("forgets a first start once it starts again", () => {
    const { signIn, asked } = begun();
    signIn.begin();
    expect(signIn.take(desktopReturnAddress(CODE, asked.state))).toBeNull();
  });

  it("reads its own address alone", () => {
    const { signIn, asked } = begun();
    const query = `code=${CODE}&state=${asked.state}`;
    for (const address of [
      "",
      `${DESKTOP_SCHEME}://signed-in`,
      `${DESKTOP_SCHEME}://other?${query}`,
      `${DESKTOP_SCHEME}://signed-in/path?${query}`,
      `${DESKTOP_SCHEME}://signed-in?${query}&next=/boards`,
      `${DESKTOP_SCHEME}://signed-in?${query}&code=${"d".repeat(43)}`,
      `${DESKTOP_SCHEME}://signed-in?${query}#top`,
      `https://signed-in?${query}`,
      `${DESKTOP_SCHEME}://signed-in?code=short&state=${asked.state}`,
    ])
      expect(signIn.take(address)).toBeNull();
    expect(signIn.take(`${DESKTOP_SCHEME}://signed-in?${query}`)).not.toBeNull();
  });
});
