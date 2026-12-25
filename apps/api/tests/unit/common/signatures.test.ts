import { describe, expect, it } from "bun:test";
import { sameInConstantTime } from "@app/utils/secrets";
import { mac, signStandardWebhook, verifyStandardWebhook } from "../../../src/common/signatures";

/**
 * Held to the specification's own vector (standardwebhooks.com, "Verifying webhook
 * authenticity"), an oracle the code under test did not write.
 */
const SPEC = {
  secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", // gitleaks:allow, the specification's published example
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};
const AT = SPEC.timestamp * 1000;

const headers = (signature: string, timestamp = SPEC.timestamp) =>
  new Headers({
    "webhook-id": SPEC.id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signature,
  });

describe("Standard Webhooks", () => {
  it("signs the specification's vector as the specification does", () => {
    expect(signStandardWebhook(SPEC.secret, SPEC)).toBe(SPEC.signature);
  });

  it("verifies the specification's vector, among other signatures", () => {
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, headers(SPEC.signature), AT)).toBe(
      SPEC.id,
    );
    expect(
      verifyStandardWebhook(SPEC.secret, SPEC.body, headers(`v1,bm90IGl0 ${SPEC.signature}`), AT),
    ).toBe(SPEC.id);
  });

  it("reads the vector under Svix's names of the headers, which sign Resend's events, and no other", () => {
    const svix = new Headers({
      "svix-id": SPEC.id,
      "svix-timestamp": String(SPEC.timestamp),
      "svix-signature": SPEC.signature,
    });
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, svix, AT, "svix")).toBe(SPEC.id);
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, svix, AT)).toBeNull();
    expect(
      verifyStandardWebhook(SPEC.secret, SPEC.body, headers(SPEC.signature), AT, "svix"),
    ).toBeNull();
  });

  it("refuses a tampered byte, of the body or of the signature", () => {
    expect(
      verifyStandardWebhook(SPEC.secret, '{"test": 2432232315}', headers(SPEC.signature), AT),
    ).toBeNull();
    const flipped = `${SPEC.signature.slice(0, 10)}${SPEC.signature[10] === "A" ? "B" : "A"}${SPEC.signature.slice(11)}`;
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, headers(flipped), AT)).toBeNull();
  });

  it("refuses the right MAC under another version than v1", () => {
    const mac = SPEC.signature.slice("v1,".length);
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, headers(`v1a,${mac}`), AT)).toBeNull();
  });

  it("refuses a timestamp outside its five minutes' tolerance, either way", () => {
    const at = (seconds: number) =>
      verifyStandardWebhook(SPEC.secret, SPEC.body, headers(SPEC.signature), AT + seconds * 1000);
    expect(at(300)).toBe(SPEC.id);
    expect(at(301)).toBeNull();
    expect(at(-301)).toBeNull();
  });

  it("refuses an unsigned callback, or one under another key", () => {
    expect(verifyStandardWebhook(SPEC.secret, SPEC.body, new Headers(), AT)).toBeNull();
    const other = `whsec_${Buffer.alloc(24, 7).toString("base64")}`;
    expect(verifyStandardWebhook(other, SPEC.body, headers(SPEC.signature), AT)).toBeNull();
  });
});

describe("a MAC compared in constant time", () => {
  it("answers equal values alone, a shorter one included", () => {
    const value = mac("key", "content");
    expect(sameInConstantTime(value, mac("key", "content"))).toBe(true);
    expect(sameInConstantTime(value, mac("key", "content!"))).toBe(false);
    expect(sameInConstantTime(value, value.subarray(1))).toBe(false);
    expect(sameInConstantTime("abc", "abc")).toBe(true);
  });
});
