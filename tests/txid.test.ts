import { describe, expect, it } from "vitest";
import { normalizeTxid } from "@/lib/txid";

describe("TXID validation", () => {
  it("accepts a valid 64-character hex TXID", () => {
    const txid = "44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044";
    expect(normalizeTxid(txid)).toEqual({ ok: true, txid });
  });

  it("rejects 63 characters", () => {
    expect(normalizeTxid("a".repeat(63)).ok).toBe(false);
  });

  it("rejects 65 characters", () => {
    expect(normalizeTxid("a".repeat(65)).ok).toBe(false);
  });

  it("rejects non-hex characters", () => {
    expect(normalizeTxid(`${"a".repeat(63)}z`).ok).toBe(false);
  });
});
