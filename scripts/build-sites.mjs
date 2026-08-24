import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const output = join(root, "dist", "server", "index.js");

const worker = String.raw`
const TXID_PATTERN = /^[0-9a-fA-F]{64}$/;
const BIP110_FIRST_SCAN_HEIGHT = 961633;
const MAINNET_API_BASE = "https://mempool.space/api";
const BIP110_EXPLORER_BASE = "https://110explorer.com";
const blockPageCache = new Map();

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/api/check") {
      return checkReplay(request, url);
    }

    return new Response(renderHtml(), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store"
      }
    });
  }
};

function normalizeTxid(input) {
  const txid = String(input || "").trim().toLowerCase();
  return TXID_PATTERN.test(txid) ? txid : null;
}

async function checkReplay(_request, url) {
  const txid = normalizeTxid(url.searchParams.get("txid"));

  if (!txid) {
    return Response.json({ message: "올바른 Bitcoin TXID를 입력하세요." }, { status: 400 });
  }

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, payload) => {
        controller.enqueue(new TextEncoder().encode("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"));
      };
      const startedAt = new Date().toISOString();

      try {
        send("progress", { stage: "bitcoin", status: "running", message: "Bitcoin mainnet TX 확인 중" });
        const bitcoin = await getBitcoinTx(txid);
        send("progress", { stage: "bitcoin", status: bitcoin.status === "UNKNOWN" ? "error" : "done", message: bitcoin.message });

        let confirmed = {
          status: "NOT_FOUND",
          blocksScanned: 0,
          transactionsChecked: 0,
          message: "Bitcoin mainnet transaction이 확인되지 않아 BIP-110 block scan을 건너뜁니다."
        };
        let mempool = {
          status: "NOT_FOUND",
          message: "Bitcoin mainnet transaction이 확인되지 않아 BIP-110 mempool 확인을 건너뜁니다."
        };
        let tipHeight;

        if (bitcoin.status === "FOUND") {
          send("progress", { stage: "tip", status: "running", message: "BIP-110 tip 확인 중" });

          try {
            tipHeight = await getTipHeight();
            send("progress", { stage: "tip", status: "done", tipHeight, message: "BIP-110 tip: " + tipHeight });
            confirmed = await scanConfirmed(txid, tipHeight, (progress) => send("progress", progress));
            send("progress", {
              stage: "blocks",
              status: "done",
              tipHeight,
              blocksScanned: confirmed.blocksScanned,
              transactionsChecked: confirmed.transactionsChecked,
              message: confirmed.message
            });
          } catch (_error) {
            confirmed = {
              status: "UNKNOWN",
              blocksScanned: confirmed.blocksScanned,
              transactionsChecked: confirmed.transactionsChecked,
              message: "BIP-110 confirmed block 일부를 확인하지 못했습니다."
            };
            send("progress", { stage: "blocks", status: "error", tipHeight, message: confirmed.message });
          }

          send("progress", { stage: "mempool", status: "running", message: "BIP-110 mempool 확인 중" });
          mempool = await checkMempool(txid);
          send("progress", { stage: "mempool", status: mempool.status === "UNKNOWN" ? "error" : "done", message: mempool.message });
        }

        const verdict = classify(bitcoin, confirmed, mempool);
        send("result", {
          txid,
          verdict,
          bitcoin,
          bip110: { tipHeight, confirmed, mempool },
          startedAt,
          finishedAt: new Date().toISOString()
        });
      } catch (_error) {
        send("error", { message: "조회 중 예기치 못한 오류가 발생했습니다." });
      } finally {
        controller.close();
      }
    }
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-cache, must-revalidate",
      "x-accel-buffering": "no"
    }
  });
}

async function getBitcoinTx(txid) {
  try {
    const tx = await fetchJson(MAINNET_API_BASE + "/tx/" + txid);
    const confirmed = tx.status?.confirmed === true;
    return {
      status: "FOUND",
      txid: tx.txid || txid,
      confirmed,
      blockHeight: tx.status?.block_height,
      blockHash: tx.status?.block_hash,
      fee: tx.fee,
      vsize: tx.vsize,
      inputs: tx.vin?.length,
      outputs: tx.vout?.length,
      message: confirmed ? "Confirmed" : "Found in Bitcoin mempool"
    };
  } catch (error) {
    if (error.status === 404) {
      return { status: "NOT_FOUND", txid, confirmed: false, message: "Bitcoin mainnet에서 해당 TXID를 찾지 못했습니다." };
    }
    return { status: "UNKNOWN", txid, confirmed: false, message: "Bitcoin mainnet API를 확인하지 못했습니다." };
  }
}

async function getTipHeight() {
  try {
    const status = await fetchJson(BIP110_EXPLORER_BASE + "/api/status");
    const tip = extractStatusTipHeight(status);
    if (tip) return tip;
  } catch (_error) {
  }

  const history = await fetchJson(BIP110_EXPLORER_BASE + "/api/tips/history");
  const heights = [];
  collectHeights(history, heights);
  const tip = heights.length ? Math.max(...heights) : undefined;
  if (!tip) throw new Error("Could not determine BIP-110 tip");
  return tip;
}

async function scanConfirmed(txid, tipHeight, onProgress) {
  let blocksScanned = 0;
  let transactionsChecked = 0;

  for (let height = BIP110_FIRST_SCAN_HEIGHT; height <= tipHeight; height += 1) {
    let offset = 0;
    let hasMore = false;
    blocksScanned += 1;

    do {
      const page = await getBlockPage(height, offset);
      transactionsChecked += page.txids.length;
      onProgress({
        stage: "blocks",
        status: "running",
        currentHeight: height,
        tipHeight,
        blocksScanned,
        transactionsChecked,
        message: "Checking BIP-110 block " + height + " / " + tipHeight + ". Transactions checked: " + transactionsChecked.toLocaleString()
      });

      if (page.txids.includes(txid)) {
        return {
          status: "FOUND",
          blockHeight: height,
          blockHash: page.blockHash,
          blocksScanned,
          transactionsChecked,
          message: "BIP-110 block " + height + "에서 동일 TXID를 발견했습니다."
        };
      }

      hasMore = page.txHasMore;
      if (hasMore && page.txLimit <= 0) throw new Error("Invalid pagination");
      offset += page.txLimit;
    } while (hasMore);
  }

  return {
    status: "NOT_FOUND",
    blocksScanned,
    transactionsChecked,
    message: "BIP-110 confirmed blocks에서 동일 TXID가 발견되지 않았습니다."
  };
}

async function getBlockPage(height, offset) {
  const cacheKey = height + ":" + offset;
  if (!blockPageCache.has(cacheKey)) {
    blockPageCache.set(cacheKey, fetchJson(BIP110_EXPLORER_BASE + "/api/block/" + height + "?tx_offset=" + offset).then((raw) => normalizeBlockPage(raw, height, offset)));
  }
  return blockPageCache.get(cacheKey);
}

async function checkMempool(txid) {
  try {
    const tx = await fetchJson(BIP110_EXPLORER_BASE + "/api/tx/" + txid);
    return { status: "FOUND", tx, message: "동일 TXID가 BIP-110 mempool에서 발견되었습니다." };
  } catch (error) {
    const body = String(error.body || "").toLowerCase();
    if (error.status === 404 && (body.includes("no such mempool transaction") || body.includes("use -txindex or provide a block hash") || body.includes("transaction not found"))) {
      return { status: "NOT_FOUND", message: "BIP-110 mempool에서 동일 TXID가 발견되지 않았습니다." };
    }
    return { status: "UNKNOWN", message: "BIP-110 mempool API를 확인하지 못했습니다." };
  }
}

function classify(bitcoin, confirmed, mempool) {
  if (bitcoin.status === "NOT_FOUND") return "BITCOIN_TX_NOT_FOUND";
  if (confirmed.status === "FOUND") return "CONFIRMED_REPLAY";
  if (confirmed.status === "UNKNOWN" || mempool.status === "UNKNOWN" || bitcoin.status === "UNKNOWN") return "UNKNOWN";
  if (mempool.status === "FOUND") return "MEMPOOL_REPLAY";
  return "NOT_OBSERVED";
}

async function fetchJson(url, retries = 1) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
      const body = await response.text();
      if (!response.ok) {
        const error = new Error("HTTP " + response.status);
        error.status = response.status;
        error.body = body;
        if (attempt < retries && (response.status === 408 || response.status === 429 || response.status >= 500)) {
          lastError = error;
          continue;
        }
        throw error;
      }
      return body ? JSON.parse(body) : {};
    } catch (error) {
      lastError = error;
      if (attempt >= retries) throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

function normalizeBlockPage(raw, height, requestedOffset) {
  const txSource = raw.tx || raw.txs || raw.transactions || raw.txids || raw.block?.tx || raw.block?.txs || raw.block?.transactions || raw.block?.txids;
  if (!Array.isArray(txSource)) throw new Error("Unexpected block schema " + height);
  const txids = txSource.map((tx) => typeof tx === "string" ? tx : (tx.txid || tx.hash || tx.tx_hash || tx.id)).filter(Boolean).map((txid) => txid.toLowerCase());
  const txLimit = Number.isFinite(raw.tx_limit) ? raw.tx_limit : txids.length;
  const txOffset = Number.isFinite(raw.tx_offset) ? raw.tx_offset : requestedOffset;
  const txTotal = Number.isFinite(raw.tx_total) ? raw.tx_total : undefined;
  const blockHash = raw.hash || raw.block_hash || raw.blockHash || raw.id || raw.block?.hash;
  return {
    height,
    blockHash,
    txids,
    txOffset,
    txLimit,
    txTotal,
    txHasMore: typeof raw.tx_has_more === "boolean" ? raw.tx_has_more : txTotal !== undefined && txOffset + Math.max(txLimit, txids.length) < txTotal
  };
}

function extractStatusTipHeight(raw) {
  const candidates = [
    raw?.tip?.height,
    raw?.node?.blocks_validated,
    raw?.node?.headers,
    raw?.cockpit?.bip110?.height,
    raw?.tips?.[0]?.height,
    raw?.recent_blocks?.[0]?.height
  ].filter((height) => Number.isFinite(height) && height >= BIP110_FIRST_SCAN_HEIGHT);
  return candidates.length ? Math.max(...candidates) : undefined;
}

function collectHeights(value, heights) {
  if (Array.isArray(value)) {
    for (const item of value) collectHeights(item, heights);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (/height/i.test(key) && Number.isFinite(child) && child >= BIP110_FIRST_SCAN_HEIGHT) heights.push(child);
    if (Array.isArray(child) || (child && typeof child === "object")) collectHeights(child, heights);
  }
}

function renderHtml() {
  return ${"`"}<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>BIP-110 Replay Checker</title>
  <style>
    :root{--bg:#f5f1e8;--ink:#171717;--muted:#605a52;--panel:#fffdf7;--line:#d8d0c2;--green:#0f8a5f;--red:#c7443e;--teal:#127b88;--charcoal:#242424}
    *{box-sizing:border-box}body{margin:0;color:var(--ink);background:linear-gradient(90deg,rgba(23,23,23,.035) 1px,transparent 1px),linear-gradient(0deg,rgba(23,23,23,.035) 1px,transparent 1px),var(--bg);background-size:36px 36px;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    main{width:min(1120px,calc(100% - 32px));margin:0 auto;padding:28px 0 48px}.hero{min-height:260px;display:flex;align-items:flex-end;padding:26px 0 18px;border-bottom:1px solid var(--line)}.eyebrow{width:fit-content;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:rgba(255,253,247,.78);color:var(--teal);font-size:.86rem;font-weight:800;text-transform:uppercase}
    h1{margin:14px 0;font-size:clamp(2.25rem,7vw,5.6rem);line-height:.94;letter-spacing:0;max-width:840px}p{line-height:1.6;color:var(--muted)}.hero p{max-width:650px;margin:0;font-size:1.1rem;line-height:1.7}.checker{padding:24px 0;border-bottom:1px solid var(--line)}form{display:grid;gap:10px}label{font-weight:850}.input-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px}
    input{width:100%;min-height:52px;border:2px solid var(--charcoal);border-radius:8px;padding:0 14px;background:var(--panel);color:var(--ink);font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.95rem}button{min-height:52px;border:2px solid var(--charcoal);border-radius:8px;padding:0 18px;background:var(--charcoal);color:#fff;font-weight:850;cursor:pointer}button:disabled{cursor:wait;opacity:.72}
    .grid{display:grid;grid-template-columns:minmax(280px,.85fr) minmax(0,1.15fr);gap:18px;padding:24px 0}.panel,.advanced{border:1px solid var(--line);border-radius:8px;background:rgba(255,253,247,.9);box-shadow:0 18px 50px rgba(36,36,36,.08)}.panel{padding:20px}.panel h2{margin:0;font-size:1.1rem}.steps{list-style:none;margin:18px 0 0;padding:0;display:grid;gap:12px}.step{min-height:58px;display:grid;grid-template-columns:24px minmax(0,1fr);gap:10px;align-items:start;padding:11px;border-radius:8px;background:#f8f4eb;border:1px solid var(--line)}.step small{display:block;margin-top:3px;color:var(--muted);line-height:1.4}.done .icon{color:var(--green)}.running .icon{color:var(--teal)}.error .icon{color:var(--red)}
    .verdict{display:block;margin-top:18px;font-size:clamp(1.5rem,4vw,2.75rem);line-height:1;letter-spacing:0}.summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:18px}.summary div{min-height:112px;padding:12px;border:1px solid var(--line);border-radius:8px;background:#f8f4eb}.summary span,.summary small{display:block;color:var(--muted)}.summary strong{display:block;margin:8px 0 5px;overflow-wrap:anywhere}.advanced{padding:0;overflow:hidden}.advanced summary{cursor:pointer;padding:16px 18px;font-weight:850}.advanced dl{margin:0;display:grid;grid-template-columns:minmax(190px,.45fr) minmax(0,1fr);border-top:1px solid var(--line)}.advanced div{display:contents}.advanced dt,.advanced dd{margin:0;padding:11px 14px;border-bottom:1px solid var(--line)}.advanced dt{color:var(--muted);background:#f8f4eb}.advanced dd{overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:.9rem}.error-text{margin:0;color:var(--red);font-weight:750}
    @media(max-width:760px){main{width:min(100% - 22px,1120px);padding-top:16px}.grid,.input-row,.summary{grid-template-columns:1fr}button{width:100%}.advanced dl{grid-template-columns:1fr}.advanced dt{border-bottom:0;padding-bottom:3px}.advanced dd{padding-top:3px}}
  </style>
</head>
<body>
  <main>
    <section class="hero">
      <div>
        <div class="eyebrow">Read-only blockchain observation</div>
        <h1>BIP-110 Replay Checker</h1>
        <p>Bitcoin TXID 하나로 BIP-110/RDTS chain에서 같은 TXID가 발견되는지 확인합니다.</p>
      </div>
    </section>
    <section class="checker">
      <form id="form">
        <label for="txid">Bitcoin TXID</label>
        <div class="input-row">
          <input id="txid" placeholder="64-character hexadecimal TXID" spellcheck="false" autocomplete="off" />
          <button id="button" type="submit">Check Replay</button>
        </div>
        <p id="error" class="error-text"></p>
      </form>
    </section>
    <section class="grid">
      <article class="panel">
        <h2>Progress</h2>
        <ol class="steps" id="steps"></ol>
      </article>
      <article class="panel" id="result">
        <h2>Result</h2>
        <p>TXID를 입력하면 발견 여부가 여기에 표시됩니다.</p>
      </article>
    </section>
    <details class="advanced" id="advanced" hidden>
      <summary>Advanced details</summary>
      <dl id="details"></dl>
    </details>
  </main>
  <script>
    const labels = { bitcoin:"Bitcoin mainnet TX 확인", tip:"BIP-110 tip 확인", blocks:"BIP-110 blocks 검색", mempool:"BIP-110 mempool 확인" };
    const verdictLabels = { CONFIRMED_REPLAY:"BIP-110에서 발견됨", MEMPOOL_REPLAY:"BIP-110 mempool에서 발견됨", NOT_OBSERVED:"BIP-110에서 발견되지 않음", UNKNOWN:"확인 불가", BITCOIN_TX_NOT_FOUND:"Bitcoin TX 없음" };
    const verdictDescriptions = { CONFIRMED_REPLAY:"동일 TXID가 BIP-110 confirmed block에서 발견되었습니다.", MEMPOOL_REPLAY:"동일 TXID가 BIP-110 mempool에서 발견되었습니다.", NOT_OBSERVED:"확인한 BIP-110 blocks와 mempool에서 동일 TXID가 발견되지 않았습니다.", UNKNOWN:"BIP-110 데이터를 확인하지 못해 결과를 표시할 수 없습니다.", BITCOIN_TX_NOT_FOUND:"Bitcoin mainnet에서 해당 TXID를 찾지 못했습니다." };
    let source;
    const form = document.getElementById("form");
    const input = document.getElementById("txid");
    const button = document.getElementById("button");
    const error = document.getElementById("error");
    const steps = document.getElementById("steps");
    const result = document.getElementById("result");
    const advanced = document.getElementById("advanced");
    const details = document.getElementById("details");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      source?.close();
      const txid = input.value.trim();
      if (!/^[0-9a-fA-F]{64}$/.test(txid)) {
        error.textContent = "올바른 Bitcoin TXID를 입력하세요.";
        return;
      }
      error.textContent = "";
      button.disabled = true;
      button.textContent = "Checking...";
      steps.innerHTML = "";
      result.innerHTML = "<h2>Result</h2><p>확인 중입니다.</p>";
      advanced.hidden = true;
      const latest = new Map();
      const renderSteps = () => {
        steps.innerHTML = Object.keys(labels).map((stage) => {
          const item = latest.get(stage) || { status:"pending", message:"" };
          const icon = item.status === "done" ? "✓" : item.status === "error" ? "!" : item.status === "running" ? "…" : "·";
          return '<li class="step ' + item.status + '"><span class="icon">' + icon + '</span><span><strong>' + labels[stage] + '</strong>' + (item.message ? '<small>' + item.message + '</small>' : '') + '</span></li>';
        }).join("");
      };
      renderSteps();
      source = new EventSource("/api/check?txid=" + encodeURIComponent(txid));
      source.addEventListener("progress", (message) => {
        const item = JSON.parse(message.data);
        latest.set(item.stage, item);
        renderSteps();
      });
      source.addEventListener("result", (message) => {
        const data = JSON.parse(message.data);
        button.disabled = false;
        button.textContent = "Check Replay";
        source.close();
        renderResult(data);
      });
      source.addEventListener("error", () => {
        button.disabled = false;
        button.textContent = "Check Replay";
        error.textContent = "조회 중 연결 오류가 발생했습니다.";
        source.close();
      });
    });
    function renderResult(data) {
      result.innerHTML = '<h2>Result</h2><strong class="verdict">' + verdictLabels[data.verdict] + '</strong><p>' + verdictDescriptions[data.verdict] + '</p>' +
        '<div class="summary"><div><span>Bitcoin Mainnet</span><strong>' + data.bitcoin.status + '</strong><small>' + (data.bitcoin.blockHeight ? 'Block ' + data.bitcoin.blockHeight : data.bitcoin.message) + '</small></div>' +
        '<div><span>BIP-110 Confirmed</span><strong>' + data.bip110.confirmed.status + '</strong><small>' + (data.bip110.confirmed.blockHeight ? 'Block ' + data.bip110.confirmed.blockHeight : data.bip110.confirmed.message) + '</small></div>' +
        '<div><span>BIP-110 Mempool</span><strong>' + data.bip110.mempool.status + '</strong><small>' + data.bip110.mempool.message + '</small></div></div>';
      const rows = [["Bitcoin TXID",data.txid],["Bitcoin block height",data.bitcoin.blockHeight || "-"],["Bitcoin block hash",data.bitcoin.blockHash || "-"],["BIP-110 tip",data.bip110.tipHeight || "-"],["BIP-110 blocks scanned",data.bip110.confirmed.blocksScanned],["BIP-110 transactions inspected",data.bip110.confirmed.transactionsChecked],["BIP-110 mempool status",data.bip110.mempool.status],["Replay block height",data.bip110.confirmed.blockHeight || "-"],["Replay block hash",data.bip110.confirmed.blockHash || "-"],["Started",new Date(data.startedAt).toLocaleString()],["Finished",new Date(data.finishedAt).toLocaleString()]];
      details.innerHTML = rows.map(([k,v]) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>').join("");
      advanced.hidden = false;
    }
  </script>
</body>
</html>${"`"};
}
`;

await mkdir(dirname(output), { recursive: true });
await writeFile(output, worker.trimStart());
console.log(output);
