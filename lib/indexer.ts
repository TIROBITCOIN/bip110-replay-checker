import {
  BIP110_FIRST_SCAN_HEIGHT,
  Bip110Client,
  type Bip110BlockPage
} from "@/lib/bip110";
import type { ConfirmedReplaySummary, ProgressEventPayload } from "@/lib/types";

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
    const tipHeight = await this.client.getTipHeight();
    let blocksScanned = 0;
    let transactionsChecked = 0;

    for (let height = BIP110_FIRST_SCAN_HEIGHT; height <= tipHeight; height += 1) {
      let txOffset = 0;
      let hasMore = false;
      blocksScanned += 1;

      do {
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

        if (page.txids.includes(txid.toLowerCase())) {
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
            message: `BIP-110 block ${height}에서 동일 TXID를 발견했습니다.`
          };
        }

        hasMore = page.txHasMore;

        if (hasMore && page.txLimit <= 0) {
          throw new Error(`BIP-110 block ${height} pagination did not include tx_limit`);
        }

        txOffset += page.txLimit;
      } while (hasMore);
    }

    return {
      status: "NOT_FOUND",
      blocksScanned,
      transactionsChecked,
      tipHeight,
      message: "BIP-110 confirmed blocks에서 동일 TXID가 발견되지 않았습니다."
    };
  }
}
