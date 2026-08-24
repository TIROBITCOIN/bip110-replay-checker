import {
  BIP110_FIRST_SCAN_HEIGHT,
  Bip110Client,
  type Bip110BlockPage
} from "@/lib/bip110";
import type { ConfirmedReplaySummary, ProgressEventPayload } from "@/lib/types";

const MAX_BLOCK_PAGES = 20_000;

export type ReplaySearchResult = ConfirmedReplaySummary & {
  tipHeight?: number;
};

export interface Bip110Indexer {
  findTransaction(
    txid: string,
    onProgress?: (progress: ProgressEventPayload) => void
  ): Promise<ReplaySearchResult>;
}

export type Bip110ScannerClient = {
  getTipHeight(): Promise<number>;
  getBlockPage(height: number, txOffset?: number): Promise<Bip110BlockPage>;
  getTransactionInBlock(txid: string, blockHash: string): Promise<unknown>;
};

export class DirectBip110Indexer implements Bip110Indexer {
  constructor(private readonly client: Bip110ScannerClient = new Bip110Client()) {}

  async findTransaction(
    txid: string,
    onProgress?: (progress: ProgressEventPayload) => void
  ): Promise<ReplaySearchResult> {
    const targetTxid = txid.toLowerCase();
    const tipHeight = await this.client.getTipHeight();
    let blocksScanned = 0;
    let transactionsChecked = 0;

    for (let height = BIP110_FIRST_SCAN_HEIGHT; height <= tipHeight; height += 1) {
      let txOffset = 0;
      let hasMore = false;
      let pagesScanned = 0;
      const seenOffsets = new Set<number>();
      blocksScanned += 1;

      do {
        if (seenOffsets.has(txOffset)) {
          throw new Error(`BIP-110 block ${height} repeated tx_offset ${txOffset}`);
        }

        if (pagesScanned >= MAX_BLOCK_PAGES) {
          throw new Error(`BIP-110 scan exceeded ${MAX_BLOCK_PAGES} pages`);
        }

        seenOffsets.add(txOffset);
        pagesScanned += 1;

        const page = await this.client.getBlockPage(height, txOffset);
        transactionsChecked += page.txids.length;

        onProgress?.({
          stage: "blocks",
          status: "running",
          currentHeight: height,
          tipHeight,
          blocksScanned,
          transactionsChecked,
          message: `Checking BIP-110 block ${height} / ${tipHeight}. Transactions checked: ${transactionsChecked.toLocaleString()}`
        });

        if (page.txids.includes(targetTxid)) {
          let tx: unknown;

          if (page.blockHash) {
            try {
              tx = await this.client.getTransactionInBlock(txid, page.blockHash);
            } catch {
              tx = undefined;
            }
          }

          return {
            status: "FOUND",
            blockHeight: height,
            blockHash: page.blockHash,
            tx,
            blocksScanned,
            transactionsChecked,
            tipHeight,
            message: `Confirmed replay observed in BIP-110 block ${height}.`
          };
        }

        hasMore = page.txHasMore;
        const nextOffset = txOffset + page.txLimit;

        if (hasMore && nextOffset <= txOffset) {
          throw new Error(`BIP-110 block ${height} pagination did not advance`);
        }

        txOffset = nextOffset;
      } while (hasMore);
    }

    return {
      status: "NOT_FOUND",
      blocksScanned,
      transactionsChecked,
      tipHeight,
      message: "No identical TXID was observed in scanned BIP-110 confirmed blocks."
    };
  }
}
