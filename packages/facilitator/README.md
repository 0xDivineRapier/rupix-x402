# @rupix/facilitator

IDRX x402 facilitator microservice for Base L2.

Handles off-chain EIP-3009 signature verification and on-chain settlement of IDRX `TransferWithAuthorization` transactions. Also exposes a public discovery registry of x402-enabled Indonesian API endpoints.

## Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | — | Liveness probe |
| `POST` | `/verify` | — | Verify EIP-3009 authorization off-chain |
| `POST` | `/settle` | — | Submit verified authorization on-chain |
| `GET` | `/registry` | — | List all active registered API endpoints |
| `POST` | `/registry/register` | `X-API-Key` | Register a new x402-enabled endpoint |
| `DELETE` | `/registry/:id` | `X-API-Key` | Deactivate a registry entry |

## Quick start

```bash
cp ../../.env.example .env
# fill in values

docker compose -f ../../docker-compose.yml up -d
pnpm dev
```

## POST /verify

```json
{
  "from": "0xBuyer...",
  "to": "0xSeller...",
  "value": "1000000000000000000",
  "validAfter": "1700000000",
  "validBefore": "1700003600",
  "nonce": "0x...",
  "v": 27,
  "r": "0x...",
  "s": "0x...",
  "requiredAmount": "1000000000000000000",
  "requiredRecipient": "0xSeller..."
}
```

Returns `{ valid: true, signer: "0x..." }` or `{ valid: false, error: "..." }`.

## POST /settle

Same fields as `/verify`, plus `paymentHash` (unique string identifying this payment).

Returns `{ success: true, txHash: "0x..." }`.

## Environment variables

See [`.env.example`](../../.env.example).

## Run tests

```bash
pnpm test
```
