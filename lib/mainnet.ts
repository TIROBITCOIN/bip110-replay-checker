import { fetchJson, HttpError } from "@/lib/http";
import type { BitcoinTxSummary } from "@/lib/types";

type MempoolSpaceTx = {
  txid?: string;
  status?: {
    confirmed?: boolean;
    block_height?: number;
    block_hash?: string;
    block_time?: number;
  };
  fee?: number;
  vsize?: number;
  vin?: unknown[];
  vout?: unknown[];
};

export class MainnetClient {
  readonly baseUrl: string;

  constructor(baseUrl = process.env.MAINNET_API_BASE ?? "https://mempool.space/api") {
    this.baseUrl = trimSlash(baseUrl);
  }

  async getTransaction(txid: string): Promise<BitcoinTxSummary> {
    const url = `${this.baseUrl}/tx/${txid}`;

    try {
      const tx = await fetchJson<MempoolSpaceTx>(url, { timeoutMs: 12_000, retries: 1 });
      const confirmed = tx.status?.confirmed === true;

      return {
        status: "FOUND",
        txid: tx.txid ?? txid,
        confirmed,
        blockHeight: tx.status?.block_height,
        blockHash: tx.status?.block_hash,
        blockTime: tx.status?.block_time,
        fee: tx.fee,
        vsize: tx.vsize,
        inputs: tx.vin?.length,
        outputs: tx.vout?.length,
        message: confirmed ? "Confirmed" : "Found in Bitcoin mempool"
      };
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        return {
          status: "NOT_FOUND",
          txid,
          confirmed: false,
          message: "Bitcoin mainnet transaction을 찾지 못했습니다. TXID를 다시 확인하세요."
        };
      }

      return {
        status: "UNKNOWN",
        txid,
        confirmed: false,
        message: "Bitcoin mainnet API를 안전하게 확인하지 못했습니다."
      };
    }
  }
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}
