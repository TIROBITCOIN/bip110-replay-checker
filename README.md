# BIP-110 Replay Checker

Bitcoin mainnet TXID 하나를 입력하면 동일 TXID가 BIP-110/RDTS confirmed chain 또는 현재 확인한 BIP-110 node mempool에서 관측되는지 확인하는 read-only 웹앱입니다.

`NOT_OBSERVED does not mean REPLAY_SAFE.`

## 이 도구가 하는 것

1. Bitcoin mainnet에서 TXID가 존재하는지 확인합니다.
2. BIP-110 explorer의 live tip을 확인합니다.
3. BIP-110 첫 divergent block인 `961632`부터 현재 tip까지 confirmed block transaction pages를 스캔합니다.
4. 현재 확인한 BIP-110 node mempool에서 동일 TXID가 관측되는지 확인합니다.
5. 결과를 `CONFIRMED_REPLAY`, `MEMPOOL_REPLAY`, `NOT_OBSERVED`, `UNKNOWN`, `BITCOIN_TX_NOT_FOUND`로 표시합니다.

## 이 도구가 하지 않는 것

- 향후 replay 가능 여부 보장
- replay protection 제공
- transaction split 또는 coin splitting
- private key 관리
- transaction signing
- PSBT signing
- transaction broadcast
- 지갑 연결 또는 hardware wallet 연결

## 결과 의미

`CONFIRMED_REPLAY`: 동일 TXID가 BIP-110 confirmed block에서 발견되었습니다. 결과 화면은 TXID, BIP-110 block height/hash, found time, confirmed status, 가능한 경우 transaction detail fetch 여부를 evidence로 표시합니다.

`MEMPOOL_REPLAY`: 동일 TXID가 현재 확인한 BIP-110 node mempool에서 발견되었습니다. 아직 BIP-110 block에서 confirmed replay가 발견되었다는 뜻은 아닙니다.

`NOT_OBSERVED`: 조회 시점의 BIP-110 confirmed blocks와 현재 확인한 node mempool에서 동일 TXID가 발견되지 않았습니다. 향후 replay가 불가능하거나 transaction이 replay-safe하다는 의미가 아닙니다.

`UNKNOWN`: Bitcoin 또는 BIP-110 API 일부를 안전하게 확인하지 못했습니다. timeout, malformed JSON, HTTP 429/5xx, tip 조회 실패, block 조회 실패, pagination 이상, mempool API 실패는 미발견으로 취급하지 않습니다.

`BITCOIN_TX_NOT_FOUND`: Bitcoin mainnet에서 해당 TXID를 찾지 못해 BIP-110 replay 관측 검사를 진행하지 않았습니다.

## Seed phrase와 private key

이 앱은 공개 blockchain data만 조회합니다. seed phrase, private key, xprv, hardware wallet connection, wallet password, signing, PSBT signing은 필요하지 않으며 입력받지 않습니다.

## Privacy

이 앱은 public TXID만 필요합니다. Hosted instance를 사용하면 검색한 TXID가 server operator와 upstream blockchain API provider에게 보일 수 있습니다. 더 강한 privacy가 필요하면 로컬에서 실행하세요.

## Replay와 replayability

이 체커는 observed replay만 탐지합니다. 즉, 이미 BIP-110 confirmed chain 또는 현재 확인한 BIP-110 node mempool에서 동일 TXID가 관측되었는지를 봅니다.

Replayability, 즉 아직 관측되지 않은 transaction이 BIP-110 consensus에서 현재 받아들여질 수 있는지는 판단하지 않습니다. 추후 Bitcoin Core-compatible `testmempoolaccept` 기반 확인을 붙일 수 있도록 `ReplayabilityChecker` interface만 placeholder로 둡니다. 현재 버전은 raw transaction을 public API로 보내거나 broadcast하지 않습니다.

## 환경 변수

기본값으로 바로 실행할 수 있습니다. 다른 endpoint를 쓰고 싶을 때만 `.env.local`에 설정하세요.

```bash
MAINNET_API_BASE=https://mempool.space/api
BIP110_EXPLORER_BASE=https://110explorer.com
```

## 설치

```bash
npm install
```

## 개발 서버 실행

```bash
npm run dev
```

보통 `http://localhost:3000`에서 열립니다.

## 테스트와 빌드

```bash
npm test
npm run lint
npm run build
```

기본 `npm test`는 deterministic mock만 사용합니다. 실제 `110explorer.com`이나 `mempool.space`를 직접 호출하지 않습니다.

## 구현 메모

- Next.js App Router와 TypeScript 기반입니다.
- API 호출은 server-side route handler에서 수행합니다.
- 진행 상황은 SSE로 UI에 전달합니다.
- BIP-110 block scan은 `Bip110Indexer` abstraction 뒤에 있습니다.
- block page cache는 TTL과 max entries가 있는 bounded in-memory cache입니다.
- rate limiter는 in-memory Map 기반 MVP입니다. Vercel/serverless 환경에서는 instance별로 동작하고 restart 시 초기화됩니다. stale bucket cleanup과 max bucket limit만 적용되어 있으며 강한 보안용 rate limit은 아닙니다.
- BIP-110 node가 txindex-disabled 404를 반환하는 경우 confirmed tx 조회와 mempool 미발견을 구분합니다.
