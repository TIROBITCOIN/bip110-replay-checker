import { describe, expect, it } from "vitest";
import { BIP110_FIRST_SCAN_HEIGHT, type Bip110BlockPage } from "@/lib/bip110";
import { DirectBip110Indexer, type Bip110ScannerClient } from "@/lib/indexer";

describe("BIP-110 pagination scanner", () => {
  it("finds a target TXID on the last paginated block page", async () => {
    const target = "44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044";
    const client: Bip110ScannerClient = {
      async getTipHeight() {
        return BIP110_FIRST_SCAN_HEIGHT;
      },
      async getBlockPage(height: number, txOffset = 0): Promise<Bip110BlockPage> {
        const filler = (prefix: string, count: number) =>
          Array.from({ length: count }, (_, index) => `${prefix}${index.toString(16).padStart(62, "0")}`);

        if (txOffset === 0) {
          return page(height, txOffset, 80, 200, true, filler("a", 80));
        }

        if (txOffset === 80) {
          return page(height, txOffset, 80, 200, true, filler("b", 80));
        }

        return page(height, txOffset, 80, 200, false, [...filler("c", 39), target]);
      },
      async getTransactionInBlock() {
        return { txid: target };
      }
    };

    const result = await new DirectBip110Indexer(client).findTransaction(target);

    expect(result.status).toBe("FOUND");
    expect(result.blockHeight).toBe(BIP110_FIRST_SCAN_HEIGHT);
    expect(result.transactionsChecked).toBe(200);
  });
});

function page(
  height: number,
  txOffset: number,
  txLimit: number,
  txTotal: number,
  txHasMore: boolean,
  txids: string[]
): Bip110BlockPage {
  return {
    height,
    txOffset,
    txLimit,
    txTotal,
    txHasMore,
    txids,
    blockHash: "block-hash",
    raw: {}
  };
}
