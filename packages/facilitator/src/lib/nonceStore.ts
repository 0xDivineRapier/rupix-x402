import { Redis } from "ioredis";
import { env } from "./env.js";
import { query, queryOne } from "./db.js";

// maxRetriesPerRequest: null is required by BullMQ when sharing this connection
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

const NONCE_PREFIX = "x402:nonce:";

export interface NonceRecord {
  nonce: string;
  txHash: string | null;
  validBefore: Date;
}

/**
 * Attempt to claim a nonce. Returns false if already used.
 * Uses Redis as the fast path with PostgreSQL as durable backup.
 */
export async function claimNonce(
  nonce: string,
  validBefore: Date
): Promise<boolean> {
  const key = `${NONCE_PREFIX}${nonce}`;
  const ttlSeconds = Math.max(
    0,
    Math.floor((validBefore.getTime() - Date.now()) / 1000)
  );

  // SET NX — atomic: only set if key does not exist
  const result = await redis.set(key, "1", "EX", ttlSeconds + 60, "NX");
  if (result === null) {
    return false; // already claimed
  }

  // Also persist to PostgreSQL for durability
  await query(
    `INSERT INTO x402_nonces (nonce, used_at, valid_before)
     VALUES ($1, NOW(), $2)
     ON CONFLICT (nonce) DO NOTHING`,
    [nonce, validBefore.toISOString()]
  );

  return true;
}

/**
 * Check if a nonce has already been used (Redis-first, then Postgres fallback).
 */
export async function isNonceUsed(nonce: string): Promise<boolean> {
  const key = `${NONCE_PREFIX}${nonce}`;
  const inRedis = await redis.exists(key);
  if (inRedis) return true;

  const row = await queryOne<{ nonce: string }>(
    "SELECT nonce FROM x402_nonces WHERE nonce = $1",
    [nonce]
  );
  return row !== null;
}

/**
 * Store the tx hash against a nonce after settlement.
 */
export async function setNonceTxHash(
  nonce: string,
  txHash: string
): Promise<void> {
  await query(
    "UPDATE x402_nonces SET tx_hash = $1 WHERE nonce = $2",
    [txHash, nonce]
  );
}

/**
 * Retrieve cached tx hash for idempotency.
 */
export async function getNonceTxHash(nonce: string): Promise<string | null> {
  const row = await queryOne<{ tx_hash: string | null }>(
    "SELECT tx_hash FROM x402_nonces WHERE nonce = $1",
    [nonce]
  );
  return row?.tx_hash ?? null;
}

export { redis };
