"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  DatabaseZap,
  Loader2,
  RadioTower,
  Search,
  ShieldQuestion,
  XCircle
} from "lucide-react";
import { FormEvent, useMemo, useRef, useState } from "react";
import { normalizeTxid } from "@/lib/txid";
import type { CheckResult, ProgressEventPayload, ReplayVerdict } from "@/lib/types";

const verdictLabels: Record<ReplayVerdict, string> = {
  CONFIRMED_REPLAY: "BIP-110에서 발견됨",
  MEMPOOL_REPLAY: "BIP-110 mempool에서 발견됨",
  NOT_OBSERVED: "BIP-110에서 발견되지 않음",
  UNKNOWN: "확인 불가",
  BITCOIN_TX_NOT_FOUND: "Bitcoin TX 없음"
};

const verdictDescriptions: Record<ReplayVerdict, string> = {
  CONFIRMED_REPLAY: "동일 TXID가 BIP-110 confirmed block에서 발견되었습니다.",
  MEMPOOL_REPLAY: "동일 TXID가 BIP-110 mempool에서 발견되었습니다.",
  NOT_OBSERVED: "확인한 BIP-110 blocks와 mempool에서 동일 TXID가 발견되지 않았습니다.",
  UNKNOWN: "BIP-110 데이터를 확인하지 못해 결과를 표시할 수 없습니다.",
  BITCOIN_TX_NOT_FOUND: "Bitcoin mainnet에서 해당 TXID를 찾지 못했습니다."
};

const steps = [
  { key: "bitcoin", label: "Bitcoin mainnet TX 확인" },
  { key: "tip", label: "BIP-110 tip 확인" },
  { key: "blocks", label: "BIP-110 blocks 검색" },
  { key: "mempool", label: "BIP-110 mempool 확인" }
] as const;

export default function Home() {
  const [txid, setTxid] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<ProgressEventPayload[]>([]);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  const latestProgress = progress.at(-1);
  const normalized = useMemo(() => normalizeTxid(txid), [txid]);

  function stopStream() {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    stopStream();
    setResult(null);
    setProgress([]);

    if (!normalized.ok) {
      setError("올바른 Bitcoin TXID를 입력하세요.");
      setIsChecking(false);
      return;
    }

    setError("");
    setIsChecking(true);
    const source = new EventSource(`/api/check?txid=${encodeURIComponent(normalized.txid)}`);
    eventSourceRef.current = source;

    source.addEventListener("progress", (message) => {
      setProgress((items) => [...items, JSON.parse((message as MessageEvent).data)]);
    });

    source.addEventListener("result", (message) => {
      setResult(JSON.parse((message as MessageEvent).data));
      setIsChecking(false);
      stopStream();
    });

    source.addEventListener("error", (message) => {
      if ((message as MessageEvent).data) {
        setError(JSON.parse((message as MessageEvent).data).message);
      } else {
        setError("조회 중 연결 오류가 발생했습니다.");
      }
      setIsChecking(false);
      stopStream();
    });

    source.onerror = () => {
      setError("조회 중 연결 오류가 발생했습니다.");
      setIsChecking(false);
      stopStream();
    };
  }

  return (
    <main className="page-shell">
      <section className="hero-band">
        <div className="hero-copy">
          <div className="eyebrow">
            <RadioTower size={16} aria-hidden="true" />
            Read-only blockchain observation
          </div>
          <h1>BIP-110 Replay Checker</h1>
          <p>
            Bitcoin TXID 하나로 BIP-110/RDTS chain에서 같은 TXID가 발견되는지
            확인합니다.
          </p>
        </div>
      </section>

      <section className="checker-band" aria-label="Replay checker">
        <form className="check-form" onSubmit={handleSubmit}>
          <label htmlFor="txid">Bitcoin TXID</label>
          <div className="input-row">
            <input
              id="txid"
              value={txid}
              onChange={(event) => setTxid(event.target.value)}
              placeholder="64-character hexadecimal TXID"
              spellCheck={false}
              autoComplete="off"
            />
            <button type="submit" disabled={isChecking}>
              {isChecking ? (
                <Loader2 className="spin" size={18} aria-hidden="true" />
              ) : (
                <Search size={18} aria-hidden="true" />
              )}
              Check Replay
            </button>
          </div>
          {error ? <p className="form-error">{error}</p> : null}
        </form>
      </section>

      <section className="status-grid" aria-label="Check progress and result">
        <ProgressPanel progress={progress} isChecking={isChecking} />
        <ResultPanel result={result} latestProgress={latestProgress} />
      </section>

      {result ? <Details result={result} /> : null}
    </main>
  );
}

function ProgressPanel({
  progress,
  isChecking
}: {
  progress: ProgressEventPayload[];
  isChecking: boolean;
}) {
  const latestByStage = new Map(progress.map((item) => [item.stage, item]));

  return (
    <article className="panel">
      <div className="panel-heading">
        <Clock3 size={18} aria-hidden="true" />
        <h2>Progress</h2>
      </div>
      <ol className="step-list">
        {steps.map((step) => {
          const item = latestByStage.get(step.key);
          const status = item?.status ?? "pending";
          return (
            <li key={step.key} className={`step ${status}`}>
              <span className="step-icon">{iconForStatus(status)}</span>
              <span>
                <strong>{step.label}</strong>
                {item?.message ? <small>{item.message}</small> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {isChecking ? <p className="live-note">실시간 API 결과로 확인 중입니다.</p> : null}
    </article>
  );
}

function ResultPanel({
  result,
  latestProgress
}: {
  result: CheckResult | null;
  latestProgress?: ProgressEventPayload;
}) {
  if (!result) {
    return (
      <article className="panel empty-result">
        <ShieldQuestion size={28} aria-hidden="true" />
        <h2>Result</h2>
        <p>TXID를 입력하면 발견 여부가 여기에 표시됩니다.</p>
        {latestProgress?.transactionsChecked ? (
          <p className="scan-counter">
            Transactions checked: {latestProgress.transactionsChecked.toLocaleString()}
          </p>
        ) : null}
      </article>
    );
  }

  return (
    <article className={`panel result-panel verdict-${result.verdict.toLowerCase()}`}>
      <div className="panel-heading">
        {result.verdict === "UNKNOWN" || result.verdict === "BITCOIN_TX_NOT_FOUND" ? (
          <AlertTriangle size={20} aria-hidden="true" />
        ) : result.verdict === "NOT_OBSERVED" ? (
          <CheckCircle2 size={20} aria-hidden="true" />
        ) : (
          <XCircle size={20} aria-hidden="true" />
        )}
        <h2>Result</h2>
      </div>
      <strong className="verdict">{verdictLabels[result.verdict]}</strong>
      <p>{verdictDescriptions[result.verdict]}</p>
      <SummaryCards result={result} />
    </article>
  );
}

function SummaryCards({ result }: { result: CheckResult }) {
  return (
    <div className="summary-grid">
      <div>
        <span>Bitcoin Mainnet</span>
        <strong>{result.bitcoin.status}</strong>
        <small>
          {result.bitcoin.confirmed
            ? `Block ${result.bitcoin.blockHeight ?? "unknown"}`
            : result.bitcoin.message}
        </small>
      </div>
      <div>
        <span>BIP-110 Confirmed</span>
        <strong>{result.bip110.confirmed.status}</strong>
        <small>
          {result.bip110.confirmed.blockHeight
            ? `Block ${result.bip110.confirmed.blockHeight}`
            : result.bip110.confirmed.message}
        </small>
      </div>
      <div>
        <span>BIP-110 Mempool</span>
        <strong>{result.bip110.mempool.status}</strong>
        <small>{result.bip110.mempool.message}</small>
      </div>
    </div>
  );
}

function Details({ result }: { result: CheckResult }) {
  const details = [
    ["Bitcoin TXID", result.txid],
    ["Bitcoin block height", valueOrDash(result.bitcoin.blockHeight)],
    ["Bitcoin block hash", valueOrDash(result.bitcoin.blockHash)],
    ["BIP-110 tip", valueOrDash(result.bip110.tipHeight)],
    ["BIP-110 blocks scanned", result.bip110.confirmed.blocksScanned.toLocaleString()],
    [
      "BIP-110 transactions inspected",
      result.bip110.confirmed.transactionsChecked.toLocaleString()
    ],
    ["BIP-110 mempool status", result.bip110.mempool.status],
    ["Replay block height", valueOrDash(result.bip110.confirmed.blockHeight)],
    ["Replay block hash", valueOrDash(result.bip110.confirmed.blockHash)],
    ["APIs used", result.apisUsed.join(", ")],
    ["Started", new Date(result.startedAt).toLocaleString()],
    ["Finished", new Date(result.finishedAt).toLocaleString()]
  ];

  return (
    <details className="advanced">
      <summary>
        <DatabaseZap size={18} aria-hidden="true" />
        Advanced details
      </summary>
      <dl>
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function iconForStatus(status: ProgressEventPayload["status"]) {
  if (status === "done") {
    return <CheckCircle2 size={18} aria-hidden="true" />;
  }
  if (status === "error") {
    return <AlertTriangle size={18} aria-hidden="true" />;
  }
  if (status === "running") {
    return <Loader2 className="spin" size={18} aria-hidden="true" />;
  }
  return <Clock3 size={18} aria-hidden="true" />;
}

function valueOrDash(value: number | string | null | undefined) {
  return value ?? "-";
}
