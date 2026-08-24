import { Bip110Client } from "@/lib/bip110";
import { classifyReplay } from "@/lib/classification";
import { DirectBip110Indexer, type ReplaySearchResult } from "@/lib/indexer";
import { MainnetClient } from "@/lib/mainnet";
import { normalizeTxid } from "@/lib/txid";
import type { CheckResult, MempoolReplaySummary, ProgressEventPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const RATE_LIMIT_MAX_BUCKETS = 2_000;
const requestBuckets = new Map<string, number[]>();

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const normalized = normalizeTxid(searchParams.get("txid") ?? "");

  if (!normalized.ok) {
    return Response.json({ message: normalized.message }, { status: 400 });
  }

  if (!allowRequest(request)) {
    return Response.json(
      { message: "요청이 너무 많습니다. 잠시 후 다시 시도하세요." },
      { status: 429 }
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: "progress" | "result" | "error", payload: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
        );
      };

      const startedAt = new Date().toISOString();
      const mainnetClient = new MainnetClient();
      const bip110Client = new Bip110Client();
      const indexer = new DirectBip110Indexer(bip110Client);
      const apisUsed = [
        `${mainnetClient.baseUrl}/tx/{txid}`,
        `${bip110Client.baseUrl}/api/status`,
        `${bip110Client.baseUrl}/api/tips/history`,
        `${bip110Client.baseUrl}/api/block/{height}?tx_offset={offset}`,
        `${bip110Client.baseUrl}/api/tx/{txid}`,
        `${bip110Client.baseUrl}/api/tx/{txid}?block={blockhash}`
      ];

      try {
        sendProgress(send, {
          stage: "bitcoin",
          status: "running",
          message: "Bitcoin mainnet transaction 확인 중"
        });
        const bitcoin = await mainnetClient.getTransaction(normalized.txid);
        sendProgress(send, {
          stage: "bitcoin",
          status: bitcoin.status === "UNKNOWN" ? "error" : "done",
          message: bitcoin.message
        });

        let confirmed: ReplaySearchResult = {
          status: "NOT_FOUND",
          blocksScanned: 0,
          transactionsChecked: 0,
          message: "Bitcoin mainnet transaction이 확인되지 않아 BIP-110 block scan을 건너뜁니다."
        };
        let mempool: MempoolReplaySummary = {
          status: "NOT_FOUND",
          message: "Bitcoin mainnet transaction이 확인되지 않아 BIP-110 mempool 확인을 건너뜁니다."
        };
        let tipHeight: number | undefined;

        if (bitcoin.status === "FOUND") {
          sendProgress(send, {
            stage: "tip",
            status: "running",
            message: "BIP-110 tip 확인 중"
          });

          try {
            confirmed = await indexer.findTransaction(normalized.txid, (progress) => {
              tipHeight = progress.tipHeight;

              if (progress.blocksScanned === 1) {
                sendProgress(send, {
                  stage: "tip",
                  status: "done",
                  tipHeight: progress.tipHeight,
                  message: `BIP-110 tip: ${progress.tipHeight}`
                });
              }

              sendProgress(send, progress);
            });
            tipHeight = confirmed.tipHeight;

            sendProgress(send, {
              stage: "tip",
              status: "done",
              tipHeight,
              message: `BIP-110 tip: ${tipHeight}`
            });
            sendProgress(send, {
              stage: "blocks",
              status: "done",
              tipHeight,
              blocksScanned: confirmed.blocksScanned,
              transactionsChecked: confirmed.transactionsChecked,
              message: confirmed.message
            });
          } catch {
            confirmed = {
              status: "UNKNOWN",
              blocksScanned: confirmed.blocksScanned,
              transactionsChecked: confirmed.transactionsChecked,
              message: "BIP-110 confirmed block 일부를 안전하게 확인하지 못했습니다."
            };
            sendProgress(send, {
              stage: "blocks",
              status: "error",
              tipHeight,
              blocksScanned: confirmed.blocksScanned,
              transactionsChecked: confirmed.transactionsChecked,
              message: confirmed.message
            });
          }

          sendProgress(send, {
            stage: "mempool",
            status: "running",
            message: "BIP-110 mempool 확인 중"
          });
          mempool = await bip110Client.checkMempoolTransaction(normalized.txid);
          sendProgress(send, {
            stage: "mempool",
            status: mempool.status === "UNKNOWN" ? "error" : "done",
            message: mempool.message
          });
        }

        const result: CheckResult = {
          txid: normalized.txid,
          verdict: classifyReplay({ bitcoin, confirmed, mempool }),
          bitcoin,
          bip110: {
            tipHeight,
            confirmed,
            mempool
          },
          apisUsed,
          startedAt,
          finishedAt: new Date().toISOString()
        };

        send("result", result);
      } catch {
        send("error", {
          message: "조회 중 예기치 못한 오류가 발생했습니다."
        });
      } finally {
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    }
  });
}

function sendProgress(
  send: (event: "progress" | "result" | "error", payload: unknown) => void,
  payload: ProgressEventPayload
) {
  send("progress", payload);
}

function allowRequest(request: Request): boolean {
  cleanupRateLimitBuckets();
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip = forwardedFor?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  const now = Date.now();
  const recent = (requestBuckets.get(ip) ?? []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestBuckets.set(ip, recent);
    return false;
  }

  recent.push(now);
  requestBuckets.set(ip, recent);
  return true;
}

function cleanupRateLimitBuckets() {
  const now = Date.now();

  for (const [ip, timestamps] of requestBuckets.entries()) {
    const recent = timestamps.filter((time) => now - time < RATE_LIMIT_WINDOW_MS);

    if (recent.length === 0) {
      requestBuckets.delete(ip);
    } else {
      requestBuckets.set(ip, recent);
    }
  }

  while (requestBuckets.size > RATE_LIMIT_MAX_BUCKETS) {
    const oldestKey = requestBuckets.keys().next().value as string | undefined;

    if (!oldestKey) {
      break;
    }

    requestBuckets.delete(oldestKey);
  }
}
