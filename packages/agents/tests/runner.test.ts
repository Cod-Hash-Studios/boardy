import { describe, expect, it } from "bun:test";
import { providerAddressOf } from "../src/runner";

describe("the address a person is sent to", () => {
  it("is the provider's own sign-in page, as the program prints it", () => {
    for (const address of [
      "https://claude.ai/oauth/authorize?z-v98HVmvXBGas92FFQ",
      "https://claude.com/cai/oauth/authorize?code=true&state=a",
      "https://platform.claude.com/oauth/authorize?T-oEMgH1ENW",
    ])
      expect(providerAddressOf(`If the browser didn't open, visit:\n${address}\nPaste`)).toBe(
        address,
      );
  });

  it("or nothing", () => {
    for (const text of [
      "",
      "Opening browser to sign in…",
      "http://claude.ai/oauth/authorize?a",
      "https://claude.ai.evil.test/oauth/authorize?a",
      "https://evil.test/https://claude.ai/oauth/authorize",
      "https://claude.ai@evil.test/oauth/authorize",
      "https://me:you@claude.ai/oauth/authorize",
      "https://claude.ai:8443/oauth/authorize",
      "https://claude.ai/share/1?next=/oauth/authorize",
      "https://claude.ai/redirect/../x/y/oauth/authorize",
      "javascript:alert(1)//https:/claude.ai/oauth/authorize",
    ])
      expect(`${text} → ${providerAddressOf(text)}`).toBe(`${text} → null`);
  });
});
