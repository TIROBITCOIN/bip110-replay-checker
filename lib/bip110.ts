import { fetchJson, HttpError } from "@/lib/http";
import type { MempoolReplaySummary } from "@/lib/types";

export const BIP110_FORK_HEIGHT = 961_632;
// 961631 is the last common block.
// 961632 is the first divergent BIP-110 block and must be scanned.
export const BIP110_FIRST_SCAN_HEIGHT = BIP110_FORK_HEIGHT;

const BLOCK_CACHE_MAX_ENTRIES = 1_000;
const BLOCK_CACHE_TTL_MS = 5 * 60 * 1_000;

export type Bip110BlockPage = {
  height: number;
  blockHash?: string;
  txids: string[];
  txOffset: number;
  txLimit: number;
  txTotal?: number;
  txHasMore: boolean;
  raw: unknown;
};

export type Bip110ClientOptions = {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

type BlockPageCacheEntry = {
  promise: Promise<Bip110BlockPage>;
  expiresAt: number;
  lastUsedAt: number;
};

const blockPageCache = new Map<string, BlockPageCacheEntry>();

export class Bip110Client {
  readonly baseUrl: string;
  private readonly fetchImpl?: typeof fetch;

  constructor({
    baseUrl = process.env.BIP110_EXPLORER_BASE ?? "https://110explorer.com",
    fetchImpl
  }: Bip110ClientOptions = {}) {
    this.baseUrl = trimSlash(baseUrl);
    this.fetchImpl = fetchImpl;
  }

  async getTipHeight(): Promise<number> {
    try {
      const status = await this.getJson<unknown>("/api/status");
      const statusTip = extractStatusTipHeight(status);

      if (statusTip && statusTip >= BIP110_FIRST_SCAN_HEIGHT) {
        return statusTip;
      }
    } catch {
      // Fall back to tips history below.
    }

    const history = await this.getJson<unknown>("/api/tips/history");
    const historyTip = maxHeight(history);

    if (!historyTip || historyTip < BIP110_FIRST_SCAN_HEIGHT) {
      throw new Error("Could not determine BIP-110 tip height");
    }

    return historyTip;
  }

  async getBlockPage(height: number, txOffset = 0): Promise<Bip110BlockPage> {
    const path = `/api/block/${height}?tx_offset=${txOffset}`;
    const cacheKey = `${this.baseUrl}${path}`;
    const now = Date.now();
    const cached = blockPageCache.get(cacheKey);

    if (cached && cached.expiresAt > now) {
      cached.lastUsedAt = now;
      return cached.promise;
    }

    if (cached) {
      blockPageCache.delete(cacheKey);
    }

    pruneBlockPageCache(now);
    const promise = this.getJson<unknown>(path).then((raw) =>
      normalizeBlockPage(raw, height, txOffset)
    );

    blockPageCache.set(cacheKey, {
      promise,
      expiresAt: now + BLOCK_CACHE_TTL_MS,
      lastUsedAt: now
    });

    return promise;
  }

  async getTransactionInBlock(txid: string, blockHash: string): Promise<unknown> {
    return this.getJson(`/api/tx/${txid}?block=${encodeURIComponent(blockHash)}`);
  }

  async checkMempoolTransaction(txid: string): Promise<MempoolReplaySummary> {
    try {
      const tx = await this.getJson<unknown>(`/api/tx/${txid}`);

      return {
        status: "FOUND",
        tx,
        message: "동일 TXID가 현재 확인한 BIP-110 node의 mempool에서 발견되었습니다."
      };
    } catch (error) {
      if (isNoSuchMempoolTransaction(error)) {
        return {
          status: "NOT_FOUND",
          message:
            "현재 확인한 BIP-110 node의 mempool에서 동일 TXID가 발견되지 않았습니다."
        };
      }

      return {
        status: "UNKNOWN",
        message: "BIP-110 mempool API를 안전하게 확인하지 못했습니다."
      };
    }
  }

  private getJson<T>(path: string): Promise<T> {
    return fetchJson<T>(`${this.baseUrl}${path}`, {
      timeoutMs: 12_000,
      retries: 1,
      fetchImpl: this.fetchImpl
    });
  }
}

export function isNoSuchMempoolTransaction(error: unknown): boolean {
  if (!(error instanceof HttpError) || error.status !== 404) {
    return false;
  }

  const body = error.body.toLowerCase();
  return (
    body.includes("no such mempool transaction") ||
    body.includes("use -txindex or provide a block hash") ||
    body.includes("transaction not found")
  );
}

export function normalizeBlockPage(
  raw: unknown,
  height: number,
  requestedOffset = 0
): Bip110BlockPage {
  if (!isRecord(raw)) {
    throw new Error(`Unexpected BIP-110 block response for ${height}`);
  }

  const txSource = findTxArray(raw);
  const txids = txSource.map(extractTxid).filter((txid): txid is string => Boolean(txid));
  const txLimit = numberFrom(raw.tx_limit) ?? txids.length;
  const txOffset = numberFrom(raw.tx_offset) ?? requestedOffset;
  const txTotal = numberFrom(raw.tx_total);
  const blockHash =
    stringFrom(raw.hash) ??
    stringFrom(raw.block_hash) ??
    stringFrom(raw.blockHash) ??
    stringFrom(raw.id) ??
    (isRecord(raw.block) ? stringFrom(raw.block.hash) : undefined);
  const txHasMore =
    booleanFrom(raw.tx_has_more) ??
    (txTotal !== undefined && txOffset + Math.max(txLimit, txids.length) < txTotal);

  if (txOffset !== requestedOffset) {
    throw new Error(
      `BIP-110 block ${height} returned tx_offset ${txOffset} for requested offset ${requestedOffset}`
    );
  }

  if (txLimit < 0) {
    throw new Error(`BIP-110 block ${height} returned a negative tx_limit`);
  }

  if (txTotal !== undefined && txTotal < txOffset + txids.length) {
    throw new Error(`BIP-110 block ${height} returned an inconsistent tx_total`);
  }

  if (txHasMore && txids.length === 0) {
    throw new Error(`BIP-110 block ${height} returned an empty page with tx_has_more=true`);
  }

  if (txHasMore && txLimit <= 0) {
    throw new Error(`BIP-110 block ${height} cannot advance pagination`);
  }

  return {
    height,
    blockHash,
    txids: txids.map((txid) => txid.toLowerCase()),
    txOffset,
    txLimit,
    txTotal,
    txHasMore,
    raw
  };
}

export function extractStatusTipHeight(raw: unknown): number | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }

  const candidates = [
    numberFromPath(raw, ["tip", "height"]),
    numberFromPath(raw, ["node", "blocks_validated"]),
    numberFromPath(raw, ["node", "headers"]),
    numberFromPath(raw, ["cockpit", "bip110", "height"]),
    firstArrayHeight(raw.tips),
    firstArrayHeight(raw.recent_blocks)
  ].filter((height): height is number => height !== undefined && height >= BIP110_FIRST_SCAN_HEIGHT);

  return candidates.length ? Math.max(...candidates) : undefined;
}

function findTxArray(raw: Record<string, unknown>): unknown[] {
  const direct = raw.tx ?? raw.txs ?? raw.transactions ?? raw.txids;

  if (Array.isArray(direct)) {
    return direct;
  }

  if (isRecord(raw.block)) {
    const nested = raw.block.tx ?? raw.block.txs ?? raw.block.transactions ?? raw.block.txids;

    if (Array.isArray(nested)) {
      return nested;
    }
  }

  throw new Error("BIP-110 block response did not include a transaction array");
}

function extractTxid(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  return (
    stringFrom(value.txid) ??
    stringFrom(value.hash) ??
    stringFrom(value.tx_hash) ??
    stringFrom(value.id)
  );
}

function maxHeight(value: unknown): number | undefined {
  const heights: number[] = [];
  collectHeights(value, heights);
  return heights.length ? Math.max(...heights) : undefined;
}

function numberFromPath(value: unknown, path: string[]): number | undefined {
  let current = value;

  for (const key of path) {
    if (!isRecord(current)) {
      return undefined;
    }

    current = current[key];
  }

  return numberFrom(current);
}

function firstArrayHeight(value: unknown): number | undefined {
  if (!Array.isArray(value) || !isRecord(value[0])) {
    return undefined;
  }

  return numberFrom(value[0].height);
}

function collectHeights(value: unknown, heights: number[]) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectHeights(item, heights);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    if (
      /height/i.test(key) &&
      typeof child === "number" &&
      Number.isFinite(child) &&
      child >= BIP110_FIRST_SCAN_HEIGHT
    ) {
      heights.push(child);
    }

    if (Array.isArray(child) || isRecord(child)) {
      collectHeights(child, heights);
    }
  }
}

function pruneBlockPageCache(now: number) {
  for (const [key, entry] of blockPageCache.entries()) {
    if (entry.expiresAt <= now) {
      blockPageCache.delete(key);
    }
  }

  while (blockPageCache.size >= BLOCK_CACHE_MAX_ENTRIES) {
    let oldestKey: string | undefined;
    let oldestUsedAt = Number.POSITIVE_INFINITY;

    for (const [key, entry] of blockPageCache.entries()) {
      if (entry.lastUsedAt < oldestUsedAt) {
        oldestKey = key;
        oldestUsedAt = entry.lastUsedAt;
      }
    }

    if (!oldestKey) {
      break;
    }

    blockPageCache.delete(oldestKey);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberFrom(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringFrom(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function booleanFrom(value: unknown) {
  return typeof value === "boolean" ? value : undefined;
}

function trimSlash(value: string) {
  return value.replace(/\/+$/, "");
}
