# @rupix/middleware

Fastify plugin that enforces x402 IDRX payment on any route.

## Usage

```typescript
import Fastify from 'fastify'
import { x402Plugin } from '@rupix/middleware'

const app = Fastify()

await app.register(x402Plugin, {
  idrxContractAddress: '0xIDRX_CONTRACT...',
  facilitatorUrl: 'http://localhost:3001',
  routes: [
    {
      path: '/api/data',
      price: '1000000000000000000', // 1 IDRX
      recipient: '0xSettlementWallet',
      description: 'Premium data query',
    },
  ],
})

app.get('/api/data', async () => ({ data: 'protected' }))
```

## How it works

1. Request arrives at `/api/data` without `X-PAYMENT` header → `HTTP 402` with `X-PAYMENT-REQUIRED` (base64 JSON payment spec).
2. Client attaches `X-PAYMENT` (base64 JSON EIP-3009 authorization) and retries.
3. Plugin forwards the authorization to `/verify` on the facilitator.
4. Facilitator returns `{ valid: true }` → plugin allows the request through.
5. After a successful `2xx` response, the plugin fires `/settle` asynchronously and attaches `X-PAYMENT-RESPONSE: <txHash>` to the response.
