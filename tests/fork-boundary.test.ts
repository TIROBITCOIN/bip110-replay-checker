import { describe, expect, it } from "vitest";
import { BIP110_FIRST_SCAN_HEIGHT, type Bip110BlockPage } from "@/lib/bip110";
import { DirectBip110Indexer, type Bip110ScannerClient } from "@/lib/indexer";

describe("BIP-110 fork boundary", () => {
  it("locks the first scan height to the first divergent BIP-110 block", () => {
    expect(BIP110_FIRST_SCAN_HEIGHT).toBe(961632);
  });

  it("scans block 961632 first and finds a target there", async () => {
    const target = "44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044";
    const requestedHeights: number[] = [];
    const client: Bip110ScannerClient = {
      async getTipHeight() {
        return 961632;
      },
      async getBlockPage(height: number): Promise<Bip110BlockPage> {
        requestedHeights.push(height);
        return page(height, 0, 1, 1, false, [target]);
      },
      async getTransactionInBlock() {
        return { txid: target };
      }
    };

    const result = await new DirectBip110Indexer(client).findTransaction(target);

    expect(requestedHeights).toEqual([961632]);
    expect(result.status).toBe("FOUND");
    expect(result.blockHeight).toBe(961632);
  });

  it("returns NOT_FOUND when absent from block 961632 and later blocks", async () => {
    const target = "44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044";
    const requestedHeights: number[] = [];
    const client: Bip110ScannerClient = {
      async getTipHeight() {
        return 961633;
      },
      async getBlockPage(height: number): Promise<Bip110BlockPage> {
        requestedHeights.push(height);
        return page(height, 0, 1, 1, false, [makeTxid("a", height)]);
      },
      async getTransactionInBlock() {
        return undefined;
      }
    };

    const result = await new DirectBip110Indexer(client).findTransaction(target);

    expect(requestedHeights).toEqual([961632, 961633]);
    expect(result.status).toBe("NOT_FOUND");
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

function makeTxid(prefix: string, value: number) {
  return `${prefix}${value.toString(16).padStart(63, "0")}`;
}
