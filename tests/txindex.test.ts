import { describe, expect, it } from "vitest";
import { isNoSuchMempoolTransaction } from "@/lib/bip110";
import { HttpError } from "@/lib/http";

describe("BIP-110 txindex disabled 404 handling", () => {
  it("treats no-such-mempool txindex responses as mempool NOT_FOUND", () => {
    const body = JSON.stringify({
      detail:
        "Transaction not found. This node has txindex disabled; for confirmed txs use /api/tx/{txid}?block=<blockhash>. ({'code': -5, 'message': 'No such mempool transaction. Use -txindex or provide a block hash to enable blockchain transaction queries.'})"
    });

    expect(isNoSuchMempoolTransaction(new HttpError("not found", 404, body, "/api/tx/x"))).toBe(
      true
    );
  });
});
