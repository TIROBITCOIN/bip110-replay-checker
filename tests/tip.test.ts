import { describe, expect, it } from "vitest";
import { extractStatusTipHeight } from "@/lib/bip110";

describe("BIP-110 tip extraction", () => {
  it("prefers live tip fields instead of future schedule heights", () => {
    expect(
      extractStatusTipHeight({
        tip: { height: 961638 },
        node: { blocks_validated: 961638, headers: 961638 },
        schedule: {
          activation_height: 965664,
          expiry_height: 1018080
        },
        tips: [{ height: 961638 }],
        recent_blocks: [{ height: 961638 }]
      })
    ).toBe(961638);
  });
});
