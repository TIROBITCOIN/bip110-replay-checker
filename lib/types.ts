export type ApiStatus = "FOUND" | "NOT_FOUND" | "UNKNOWN";

export type ReplayVerdict =
  | "CONFIRMED_REPLAY"
  | "MEMPOOL_REPLAY"
  | "NOT_OBSERVED"
  | "UNKNOWN"
  | "BITCOIN_TX_NOT_FOUND";

export type ProgressStage = "bitcoin" | "tip" | "blocks" | "mempool";

export type ProgressEventPayload = {
  stage: ProgressStage;
  status: "pending" | "running" | "done" | "error";
  message: string;
  currentHeight?: number;
  tipHeight?: number;
  blocksScanned?: number;
  transactionsChecked?: number;
};

export type BitcoinTxSummary = {
  status: ApiStatus;
  txid: string;
  confirmed: boolean;
  blockHeight?: number;
  blockHash?: string;
  blockTime?: number;
  fee?: number;
  vsize?: number;
  inputs?: number;
  outputs?: number;
  message: string;
};

export type ConfirmedReplaySummary = {
  status: ApiStatus;
  blockHeight?: number;
  blockHash?: string;
  tx?: unknown;
  blocksScanned: number;
  transactionsChecked: number;
  message: string;
};

export type MempoolReplaySummary = {
  status: ApiStatus;
  tx?: unknown;
  message: string;
};

export type ReplayabilityResult = {
  status: "NOT_CHECKED" | "ACCEPTED" | "REJECTED" | "UNKNOWN";
  message: string;
};

export interface ReplayabilityChecker {
  checkTransaction(rawTx: string): Promise<ReplayabilityResult>;
}

export type CheckResult = {
  txid: string;
  verdict: ReplayVerdict;
  bitcoin: BitcoinTxSummary;
  bip110: {
    tipHeight?: number;
    confirmed: ConfirmedReplaySummary;
    mempool: MempoolReplaySummary;
  };
  apisUsed: string[];
  startedAt: string;
  finishedAt: string;
};
