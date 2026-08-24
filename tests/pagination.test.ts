import { describe, expect, it } from "vitest";
import {
  BIP110_FIRST_SCAN_HEIGHT,
  normalizeBlockPage,
  type Bip110BlockPage
} from "@/lib/bip110";
import { DirectBip110Indexer, type Bip110ScannerClient } from "@/lib/indexer";

const target = "44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044";

describe("BIP-110 pagination scanner", () => {
  it("finds a target TXID on the first page", async () => {
    const result = await scannerWithPages([
      page(BIP110_FIRST_SCAN_HEIGHT, 0, 2, 2, false, [target, makeTxid("a", 1)])
    ]).findTransaction(target);

    expect(result.status).toBe("FOUND");
    expect(result.blockHeight).toBe(BIP110_FIRST_SCAN_HEIGHT);
    expect(result.transactionsChecked).toBe(2);
  });

  it("finds a target TXID on the middle page", async () => {
    const result = await scannerWithPages([
      page(BIP110_FIRST_SCAN_HEIGHT, 0, 2, 6, true, [makeTxid("a", 1), makeTxid("a", 2)]),
      page(BIP110_FIRST_SCAN_HEIGHT, 2, 2, 6, true, [makeTxid("b", 1), target]),
      page(BIP110_FIRST_SCAN_HEIGHT, 4, 2, 6, false, [makeTxid("c", 1), makeTxid("c", 2)])
    ]).findTransaction(target);

    expect(result.status).toBe("FOUND");
    expect(result.transactionsChecked).toBe(4);
  });

  it("finds a target TXID on the last paginated block page", async () => {
    const result = await scannerWithPages([
      page(BIP110_FIRST_SCAN_HEIGHT, 0, 80, 200, true, filler("a", 80)),
      page(BIP110_FIRST_SCAN_HEIGHT, 80, 80, 200, true, filler("b", 80)),
      page(BIP110_FIRST_SCAN_HEIGHT, 160, 80, 200, false, [...filler("c", 39), target])
    ]).findTransaction(target);

    expect(result.status).toBe("FOUND");
    expect(result.blockHeight).toBe(BIP110_FIRST_SCAN_HEIGHT);
    expect(result.transactionsChecked).toBe(200);
  });

  it("rejects a repeated offset loop instead of returning NOT_FOUND", async () => {
    await expect(
      scannerWithPages([
        page(BIP110_FIRST_SCAN_HEIGHT, 0, 0, 2, true, [makeTxid("a", 1)])
      ]).findTransaction(target)
    ).rejects.toThrow(/pagination did not advance/);
  });

  it("rejects tx_limit zero with tx_has_more", () => {
    expect(() =>
      normalizeBlockPage(
        {
          tx: [makeTxid("a", 1)],
          tx_offset: 0,
          tx_limit: 0,
          tx_total: 2,
          tx_has_more: true
        },
        BIP110_FIRST_SCAN_HEIGHT,
        0
      )
    ).toThrow(/cannot advance pagination/);
  });

  it("rejects empty pages that still claim more transactions", () => {
    expect(() =>
      normalizeBlockPage(
        {
          tx: [],
          tx_offset: 0,
          tx_limit: 25,
          tx_total: 100,
          tx_has_more: true
        },
        BIP110_FIRST_SCAN_HEIGHT,
        0
      )
    ).toThrow(/empty page/);
  });

  it("rejects inconsistent totals and returned offsets", () => {
    expect(() =>
      normalizeBlockPage(
        {
          tx: [makeTxid("a", 1), makeTxid("a", 2)],
          tx_offset: 10,
          tx_limit: 2,
          tx_total: 11,
          tx_has_more: false
        },
        BIP110_FIRST_SCAN_HEIGHT,
        10
      )
    ).toThrow(/inconsistent tx_total/);

    expect(() =>
      normalizeBlockPage(
        {
          tx: [makeTxid("a", 1)],
          tx_offset: 5,
          tx_limit: 1,
          tx_total: 10,
          tx_has_more: true
        },
        BIP110_FIRST_SCAN_HEIGHT,
        0
      )
    ).toThrow(/requested offset/);
  });
});

function scannerWithPages(pages: Bip110BlockPage[]) {
  const client: Bip110ScannerClient = {
    async getTipHeight() {
      return BIP110_FIRST_SCAN_HEIGHT;
    },
    async getBlockPage(_height: number, txOffset = 0): Promise<Bip110BlockPage> {
      const found = pages.find((item) => item.txOffset === txOffset);

      if (!found) {
        throw new Error(`Unexpected offset ${txOffset}`);
      }

      return found;
    },
    async getTransactionInBlock() {
      return { txid: target };
    }
  };

  return new DirectBip110Indexer(client);
}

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

function filler(prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => makeTxid(prefix, index));
}

function makeTxid(prefix: string, value: number) {
  return `${prefix}${value.toString(16).padStart(63, "0")}`;
}
