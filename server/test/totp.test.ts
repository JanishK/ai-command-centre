import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, verifyTotp, totp } from "../src/lib/totp.js";

describe("TOTP (RFC 4226/6238)", () => {
  // RFC 4226 Appendix D test vectors, secret "12345678901234567890"
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  it("matches RFC 4226 HOTP vectors", () => {
    expect([0, 1, 2, 3, 9].map((c) => hotp(secret, c))).toEqual(["755224", "287082", "359152", "969429", "520489"]);
  });
  it("round-trips base32", () => {
    expect(base32Decode(secret).toString()).toBe("12345678901234567890");
  });
  it("accepts ±1 step and rejects others", () => {
    const now = 1_700_000_000_000;
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).toBe(true);
    expect(verifyTotp(secret, totp(secret, now - 90_000), now)).toBe(false);
    expect(verifyTotp(secret, "abc123", now)).toBe(false);
  });
});
