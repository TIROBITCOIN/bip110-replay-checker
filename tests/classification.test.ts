import { describe, expect, it } from "vitest";
import { classifyReplay } from "@/lib/classification";
import type { BitcoinTxSummary, ConfirmedReplaySummary, MempoolReplaySummary } from "@/lib/types";

const bitcoin: BitcoinTxSummary = {
  status: "FOUND",
  txid: "a".repeat(64),
  confirmed: true,
  message: "Confirmed"
};

const confirmedBase: ConfirmedReplaySummary = {
  status: "NOT_FOUND",
  blocksScanned: 6,
  transactionsChecked: 480,
  message: "not found"
};

const mempoolBase: MempoolReplaySummary = {
  status: "NOT_FOUND",
  message: "not found"
};

describe("replay classification", () => {
  it("returns CONFIRMED_REPLAY when confirmed replay is found", () => {
    expect(
      classifyReplay({
        bitcoin,
        confirmed: { ...confirmedBase, status: "FOUND" },
        mempool: mempoolBase
      })
    ).toBe("CONFIRMED_REPLAY");
  });

  it("returns MEMPOOL_REPLAY when only mempool replay is found", () => {
    expect(
      classifyReplay({
        bitcoin,
        confirmed: confirmedBase,
        mempool: { ...mempoolBase, status: "FOUND" }
      })
    ).toBe("MEMPOOL_REPLAY");
  });

  it("returns NOT_OBSERVED when every lookup succeeds and nothing is found", () => {
    expect(classifyReplay({ bitcoin, confirmed: confirmedBase, mempool: mempoolBase })).toBe(
      "NOT_OBSERVED"
    );
  });

  it("returns UNKNOWN when any BIP-110 block lookup fails", () => {
    expect(
      classifyReplay({
        bitcoin,
        confirmed: { ...confirmedBase, status: "UNKNOWN" },
        mempool: mempoolBase
      })
    ).toBe("UNKNOWN");
  });

  it("returns UNKNOWN when the BIP-110 mempool lookup fails", () => {
    expect(
      classifyReplay({
        bitcoin,
        confirmed: confirmedBase,
        mempool: { ...mempoolBase, status: "UNKNOWN" }
      })
    ).toBe("UNKNOWN");
  });

  it("returns UNKNOWN when the Bitcoin lookup fails", () => {
    expect(
      classifyReplay({
        bitcoin: { ...bitcoin, status: "UNKNOWN" },
        confirmed: confirmedBase,
        mempool: mempoolBase
      })
    ).toBe("UNKNOWN");
  });

  it("returns BITCOIN_TX_NOT_FOUND when Bitcoin mainnet has no transaction", () => {
    expect(
      classifyReplay({
        bitcoin: { ...bitcoin, status: "NOT_FOUND", confirmed: false },
        confirmed: confirmedBase,
        mempool: mempoolBase
      })
    ).toBe("BITCOIN_TX_NOT_FOUND");
  });
});
