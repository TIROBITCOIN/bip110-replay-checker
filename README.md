# BIP-110 Replay Checker

Bitcoin mainnet TXID 하나를 입력하면 같은 TXID가 BIP-110/RDTS chain에서 관측되는지 확인하는 read-only 웹앱입니다. Seed phrase, private key, xpub, 지갑 연결, 서명, broadcast 기능은 없습니다.

## 이 앱이 하는 일

1. Bitcoin mainnet에서 TXID가 실제로 존재하는지 확인합니다.
2. BIP-110 explorer의 tip을 가져옵니다.
3. fork 직후 block `961633`부터 현재 tip까지 block transaction pages를 끝까지 스캔합니다.
4. BIP-110 mempool에서 동일 TXID가 관측되는지 확인합니다.
5. 결과를 `CONFIRMED_REPLAY`, `MEMPOOL_REPLAY`, `NOT_OBSERVED`, `UNKNOWN` 등으로 표시합니다.

## Replay란?

Replay는 이미 서명되어 공개된 transaction을 다른 chain에 그대로 rebroadcast하는 것입니다. 공격자가 서명된 transaction의 수신 주소나 금액을 임의로 바꾸는 것이 아닙니다. 두 chain에서 동일한 raw transaction이 유효하면 TXID도 동일하게 나타납니다.

## 왜 seed phrase가 필요 없나요?

이 앱은 공개 blockchain data만 조회합니다. 지갑을 열거나 transaction을 만들 필요가 없으므로 seed phrase, private key, xprv, xpub, descriptor, wallet connection을 절대 요구하지 않습니다.

## 설치

```bash
npm install
```

## 환경변수

기본값으로 바로 실행할 수 있습니다. 다른 endpoint를 쓰고 싶을 때만 `.env.local`에 설정하세요.

```bash
MAINNET_API_BASE=https://mempool.space/api
BIP110_EXPLORER_BASE=https://110explorer.com
```

## 개발 서버 실행

```bash
npm run dev
```

브라우저에서 개발 서버가 출력한 local URL을 엽니다. 보통 `http://localhost:3000`입니다.

## Production build

```bash
npm run build
npm run start
```

## 테스트 실행

```bash
npm test
```

테스트는 TXID validation, BIP-110 block pagination, replay classification, txindex disabled 404 처리를 확인합니다.

## 판정 결과

`CONFIRMED_REPLAY`: 동일 TXID가 BIP-110 confirmed block에서 발견되었습니다.

`MEMPOOL_REPLAY`: 동일 TXID가 BIP-110 mempool에서 발견되었고 confirmed block에서는 아직 발견되지 않았습니다.

`NOT_OBSERVED`: 확인 시점의 BIP-110 confirmed blocks와 node mempool에서 동일 TXID가 발견되지 않았습니다.

`UNKNOWN`: API timeout, node unreachable, 일부 block pagination 실패, tip 확인 실패 등으로 신뢰할 수 있게 판정하지 못했습니다.

`BITCOIN_TX_NOT_FOUND`: Bitcoin mainnet transaction을 찾지 못해 BIP-110 판정을 진행하지 않았습니다.

## 한계

`NOT_OBSERVED`는 향후 replay가 불가능하다는 뜻이 아닙니다. 이 앱은 조회 시점의 BIP-110 node 상태만 확인합니다. Bitcoin transaction은 공개되어 있으므로 transaction이 BIP-110 chain에서 유효한 동안 누군가가 나중에 rebroadcast할 수 있습니다.

현재 MVP는 fork 이후 block을 직접 pagination scan합니다. chain이 길어질수록 느려질 수 있도록, 핵심 검색 로직은 `Bip110Indexer` interface 뒤에 두었습니다. 이후 SQLite, Postgres, KV, local indexed cache 같은 indexer로 교체할 수 있습니다.

## 최소 실행 절차

단계 1

```bash
npm install
```

단계 2

```bash
npm test
npm run build
```

단계 3

```bash
npm run dev
```

입력 예시 TXID:

```text
44f5581aa7c7fd1c1b5d032eb48736e8f1630e5fd212b53146b2efe4648bb044
```
