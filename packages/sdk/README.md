# @rupix/x402

Developer SDK for Rupix x402 payments. Two exports:

- **`/server`** — Fastify plugin for sellers
- **`/client`** — Buyer/agent fetch client

## Install

```bash
pnpm add @rupix/x402 viem fastify
```

## Server (seller)

```typescript
import Fastify from 'fastify'
import { rupixX402, idrxToWei } from '@rupix/x402'

const app = Fastify()

await rupixX402(app, {
  // Can also be set via IDRX_CONTRACT_ADDRESS env var
  idrxContractAddress: '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22',
  facilitatorUrl: 'https://facilitator.rupix.id',
  defaultRecipient: '0xYourSettlementWallet',
  routes: [
    {
      path: '/api/premium-data',
      price: idrxToWei('1'),        // 1 IDRX
      description: 'Premium data query',
    },
    {
      path: '/api/report',
      price: idrxToWei('5'),        // 5 IDRX
      recipient: '0xDifferentWallet', // per-route override
    },
  ],
})

app.get('/api/premium-data', async () => ({ data: '...' }))
app.get('/api/report', async () => ({ report: '...' }))

await app.listen({ port: 3000 })
```

## Client (buyer / AI agent)

```typescript
import { RupixPaymentClient, idrxToWei, weiToIdrx } from '@rupix/x402/client'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { base } from 'viem/chains'

const wallet = createWalletClient({
  account: privateKeyToAccount(process.env.PRIVATE_KEY as `0x${string}`),
  chain: base,
  transport: http(),
})

const client = new RupixPaymentClient({
  wallet,
  facilitatorUrl: 'https://facilitator.rupix.id',
  idrxContractAddress: '0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22',
})

// Automatically detects 402, signs IDRX authorization, retries
const res = await client.fetch('https://api.seller.com/api/premium-data')
const data = await res.json()
console.log(data)
```

## Helpers

```typescript
import { idrxToWei, weiToIdrx } from '@rupix/x402'

idrxToWei('1')       // '1000000000000000000'
idrxToWei('1.5')     // '1500000000000000000'
weiToIdrx(1000000000000000000n) // '1.0'
```
