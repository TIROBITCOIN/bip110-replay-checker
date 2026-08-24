export const TXID_PATTERN = /^[0-9a-fA-F]{64}$/;

export type NormalizedTxid =
  | {
      ok: true;
      txid: string;
    }
  | {
      ok: false;
      message: string;
    };

export function normalizeTxid(input: string): NormalizedTxid {
  const trimmed = input.trim();

  if (!TXID_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message: "올바른 Bitcoin TXID를 입력하세요."
    };
  }

  return {
    ok: true,
    txid: trimmed.toLowerCase()
  };
}
