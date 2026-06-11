# @rupix/offramp

BullMQ worker that converts settled IDRX payments into IDR bank disbursements via **Xendit** or **Flip.id**.

## Flow

```
Facilitator (POST /settle succeeds)
  └─► Queue job on "idrx-offramp" (Redis/BullMQ)
        └─► Worker picks up job
              ├─► Update x402_settlements → processing
              ├─► Call Xendit Disbursement API  ─┐
              │   OR Flip.id Transfer API        │  retry ×3, exponential backoff
              └─► Update x402_settlements → completed / failed
```

## Job payload (`OfframpJobData`)

```typescript
{
  settlementId:      string   // UUID in x402_settlements
  paymentHash:       string   // unique payment identifier
  sellerWallet:      string   // 0x…
  idrxAmountWei:     string   // e.g. "1000000000000000000"
  txHash:            string   // on-chain settlement tx
  bankCode:          string   // e.g. "BCA", "MANDIRI"
  accountNumber:     string
  accountHolderName: string
  idrAmount:         number   // IDR fiat amount after conversion
}
```

## Quick start

```bash
# From repo root
cp .env.example .env
# Set XENDIT_API_KEY or FLIP_API_KEY and OFFRAMP_PROVIDER

docker compose up -d        # starts Postgres + Redis
pnpm --filter @rupix/offramp dev
```

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `REDIS_URL` | `redis://localhost:6379` | BullMQ connection |
| `DATABASE_URL` | `postgresql://…/rupix_x402` | Settlement status store |
| `OFFRAMP_PROVIDER` | `xendit` | `xendit` or `flip` |
| `XENDIT_API_KEY` | — | Required when provider is `xendit` |
| `FLIP_API_KEY` | — | Required when provider is `flip` |

## Retry policy

3 attempts, exponential backoff starting at 2 s (2 s → 4 s → 8 s). After all attempts exhausted, `offramp_status` is set to `failed` in Postgres.
