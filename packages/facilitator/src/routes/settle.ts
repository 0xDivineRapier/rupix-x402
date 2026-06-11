import type { FastifyInstance } from "fastify";
import type { Address, Hex } from "viem";
import { base } from "viem/chains";
import { getWalletClient, publicClient, IDRX_ABI } from "../lib/chain.js";
import { setNonceTxHash, getNonceTxHash } from "../lib/nonceStore.js";
import { query, queryOne } from "../lib/db.js";
import { enqueueOfframpJob } from "../lib/offrampQueue.js";
import { env } from "../lib/env.js";

interface SettleBody {
  from: Address;
  to: Address;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
  v: number;
  r: Hex;
  s: Hex;
  /** Unique string identifying this payment (e.g. sha256 of route+signer+nonce) */
  paymentHash: string;
  /**
   * Optional bank disbursement details for the offramp job.
   * In production these come from the seller's registry record.
   */
  bankCode?: string;
  accountNumber?: string;
  accountHolderName?: string;
  /**
   * IDR fiat amount after IDRX conversion (provided by the resource server or
   * derived from an exchange rate service). Defaults to idrxAmount / 1e18 * 1
   * (i.e. 1 IDRX = 1 IDR for testing if not supplied).
   */
  idrAmount?: number;
}

export async function settleRoutes(app: FastifyInstance) {
  app.post<{ Body: SettleBody }>("/settle", {
    schema: {
      body: {
        type: "object",
        required: [
          "from", "to", "value", "validAfter", "validBefore",
          "nonce", "v", "r", "s", "paymentHash",
        ],
        properties: {
          from:               { type: "string" },
          to:                 { type: "string" },
          value:              { type: "string" },
          validAfter:         { type: "string" },
          validBefore:        { type: "string" },
          nonce:              { type: "string" },
          v:                  { type: "number" },
          r:                  { type: "string" },
          s:                  { type: "string" },
          paymentHash:        { type: "string" },
          bankCode:           { type: "string" },
          accountNumber:      { type: "string" },
          accountHolderName:  { type: "string" },
          idrAmount:          { type: "number" },
        },
      },
    },
    handler: async (request, reply) => {
      const body = request.body;

      // ── Idempotency ────────────────────────────────────────────────────────
      const cachedTx = await getNonceTxHash(body.nonce);
      if (cachedTx) {
        return reply.send({ success: true, txHash: cachedTx, idempotent: true });
      }

      // ── Upsert settlement record (pending) ─────────────────────────────────
      await query(
        `INSERT INTO x402_settlements
           (payment_hash, seller_wallet, idrx_amount, offramp_status)
         VALUES ($1, $2, $3, 'pending')
         ON CONFLICT (payment_hash) DO NOTHING`,
        [body.paymentHash, body.to, body.value]
      );

      // ── On-chain TransferWithAuthorization ─────────────────────────────────
      const walletClient = getWalletClient();
      const account = walletClient.account;
      if (!account) throw new Error("Wallet has no account");
      let txHash: Hex;

      try {
        txHash = await walletClient.writeContract({
          account,
          address: env.IDRX_CONTRACT_ADDRESS,
          abi: IDRX_ABI,
          functionName: "transferWithAuthorization",
          args: [
            body.from,
            body.to,
            BigInt(body.value),
            BigInt(body.validAfter),
            BigInt(body.validBefore),
            body.nonce,
            body.v,
            body.r,
            body.s,
          ],
          chain: base,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        await query(
          `UPDATE x402_settlements
           SET offramp_status = 'failed', updated_at = NOW()
           WHERE payment_hash = $1`,
          [body.paymentHash]
        );
        return reply.status(500).send({ success: false, error: message });
      }

      // ── Wait for on-chain confirmation ─────────────────────────────────────
      const receipt = await (publicClient as import("../lib/chain.js").IPublicClient)
        .waitForTransactionReceipt({ hash: txHash });

      if (receipt.status === "reverted") {
        await query(
          `UPDATE x402_settlements
           SET offramp_status = 'failed', tx_hash = $1, updated_at = NOW()
           WHERE payment_hash = $2`,
          [txHash, body.paymentHash]
        );
        return reply
          .status(500)
          .send({ success: false, error: "Transaction reverted", txHash });
      }

      // ── Persist tx hash for idempotency ────────────────────────────────────
      await setNonceTxHash(body.nonce, txHash);

      const settlementRow = await queryOne<{ id: string }>(
        "UPDATE x402_settlements SET tx_hash = $1, offramp_status = 'processing', updated_at = NOW() WHERE payment_hash = $2 RETURNING id",
        [txHash, body.paymentHash]
      );

      // ── Enqueue IDR offramp BullMQ job ─────────────────────────────────────
      if (settlementRow) {
        // Derive IDR amount: fall back to IDRX wei / 1e18 (1:1 peg) if not supplied
        const idrAmount =
          body.idrAmount ??
          Math.floor(Number(BigInt(body.value)) / 1e18);

        await enqueueOfframpJob({
          settlementId:       settlementRow.id,
          paymentHash:        body.paymentHash,
          sellerWallet:       body.to,
          idrxAmountWei:      body.value,
          txHash,
          bankCode:           body.bankCode           ?? "BCA",
          accountNumber:      body.accountNumber      ?? "",
          accountHolderName:  body.accountHolderName  ?? "",
          idrAmount,
        });
      }

      return reply.send({ success: true, txHash });
    },
  });
}
