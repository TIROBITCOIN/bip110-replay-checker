import type {
  BitcoinTxSummary,
  ConfirmedReplaySummary,
  MempoolReplaySummary,
  ReplayVerdict
} from "@/lib/types";

export function classifyReplay({
  bitcoin,
  confirmed,
  mempool
}: {
  bitcoin: BitcoinTxSummary;
  confirmed: ConfirmedReplaySummary;
  mempool: MempoolReplaySummary;
}): ReplayVerdict {
  if (bitcoin.status === "NOT_FOUND") {
    return "BITCOIN_TX_NOT_FOUND";
  }

  if (confirmed.status === "FOUND") {
    return "CONFIRMED_REPLAY";
  }

  if (confirmed.status === "UNKNOWN" || mempool.status === "UNKNOWN" || bitcoin.status === "UNKNOWN") {
    return "UNKNOWN";
  }

  if (mempool.status === "FOUND") {
    return "MEMPOOL_REPLAY";
  }

  return "NOT_OBSERVED";
}
