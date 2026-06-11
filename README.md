# Rupix x402 Gateway

IDRX-denominated [x402](https://x402.org) payment gateway on Base L2, built by **Dozn Global Indonesia (DGI)**.

Sellers wrap any API route with a single plugin call. Buyers (humans or AI agents) pay in **IDRX** (IDR-pegged stablecoin) and get instant access. Proceeds are automatically off-ramped to IDR via Xendit or Flip.id.

---

## End-to-end flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Rupix x402 Flow                                 │
└─────────────────────────────────────────────────────────────────────────┘

  Agent / Buyer                Resource Server           Facilitator
       │                             │                        │
       │  GET /api/premium-data      │                        │
       │ ─────────────────────────► │                        │
       │                             │  (no X-PAYMENT header) │
       │  ◄─────────────────────────│                        │
       │  HTTP 402                   │                        │
       │  X-PAYMENT-REQUIRED: <b64> │                        │
       │                             │                        │
       │  [sign EIP-3009 IDRX        │                        │
       │   TransferWithAuthorization │                        │
       │   using viem wallet]        │                        │
       │                             │                        │
       │  GET /api/premium-data      │                        │
       │  X-PAYMENT: <b64-sig>       │                        │
       │ ─────────────────────────► │                        │
       │                             │  POST /verify          │
       │                             │ ──────────────────────►│
       │                             │  { valid: true }       │
       │                             │ ◄──────────────────────│
       │                             │                        │
       │  ◄─────────────────────────│                        │
       │  HTTP 200 (data)            │                        │
       │  X-PAYMENT-RESPONSE: <tx>  │                        │
       │                             │                        │
       │                             │  POST /settle (async)  │
       │                             │ ──────────────────────►│
       │                             │  { txHash: 0x... }     │
       │                             │ ◄──────────────────────│
       │                             │                        │
       │                     ┌───────▼────────┐               │
       │                     │  BullMQ job    │               │
       │                     │  queued        │               │
       │                     └───────┬────────┘               │
       │                             │                        │
       │                     ┌───────▼────────────────────┐   │
       │                     │  Xendit / Flip.id          │   │
       │                     │  IDR bank disbursement     │   │
       │                     │  to seller's bank account  │   │
       │                     └────────────────────────────┘   │
```

---

## Packages

| Package | Description |
|---|---|
| [`@rupix/facilitator`](packages/facilitator) | Fastify microservice: `/verify`, `/settle`, `/registry` |
| [`@rupix/middleware`](packages/middleware) | Fastify plugin for x402 payment enforcement |
| [`@rupix/x402`](packages/sdk) | Developer SDK — server plugin + buyer client |
| [`@rupix/offramp`](packages/offramp) | BullMQ worker: IDRX → IDR bank disbursement |

---

## Quick start

### 1. Prerequisites

- Node.js ≥ 20, pnpm ≥ 9
- Docker (for Postgres + Redis)

### 2. Install

```bash
git clone https://github.com/dozn-global/rupix-x402
cd rupix-x402
pnpm install
```

### 3. Configure environment

```bash
cp .env.example .env
# Edit .env — fill in GATEWAY_WALLET_PRIVATE_KEY, IDRX_CONTRACT_ADDRESS, API keys
```

### 4. Start infrastructure

```bash
docker compose up -d
```

### 5. Start services

```bash
# Terminal 1: facilitator
cd packages/facilitator && pnpm dev

# Terminal 2: offramp worker
cd packages/offramp && pnpm dev
```

### 6. Protect your API route

```typescript
import Fastify from 'fastify'
import { rupixX402, idrxToWei } from '@rupix/x402'

const app = Fastify()

await rupixX402(app, {
  routes: [{
    path: '/api/premium-data',
    price: idrxToWei('1'),          // 1 IDRX
    description: 'Premium data query'
  }],
  defaultRecipient: '0xYourSettlementWallet'
})

app.get('/api/premium-data', async () => ({ data: 'secret' }))
await app.listen({ port: 3000 })
```

### 7. Pay as a buyer / AI agent

```typescript
import { RupixPaymentClient, idrxToWei } from '@rupix/x402/client'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'

const wallet = createWalletClient({
  account: privateKeyToAccount('0xYourBuyerPrivateKey'),
  chain: base,
  transport: http(),
})

const client = new RupixPaymentClient({
  wallet,
  facilitatorUrl: 'https://facilitator.rupix.id',
  idrxContractAddress: '0xIDRX_CONTRACT_ADDRESS',
})

// Automatically handles 402 → sign → retry
const res = await client.fetch('https://your-seller.com/api/premium-data')
const data = await res.json()
```

---

## Run tests

```bash
pnpm test
```

---

## Architecture notes

- **IDRX** uses [EIP-3009](https://eips.ethereum.org/EIPS/eip-3009) `TransferWithAuthorization` — the buyer signs off-chain, the facilitator submits on-chain. No buyer gas required.
- **Verify before settle**: `/verify` and `/settle` are separate endpoints so the resource server can check application-level validity before committing a transaction.
- **Nonce replay protection**: Redis (fast path) + PostgreSQL (durable backup). Nonces expire when `validBefore` passes.
- **Idempotency**: submitting the same nonce twice returns the cached `txHash` rather than re-broadcasting.
- All amounts are in **IDRX wei** (18 decimals). Use `idrxToWei('1')` to convert `"1"` → `"1000000000000000000"`.
