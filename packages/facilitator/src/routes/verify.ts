import type { FastifyInstance } from "fastify";
import type { Address, Hex } from "viem";
import { verifyTransferAuthorization } from "../lib/eip3009.js";
import { isNonceUsed, claimNonce, getNonceTxHash } from "../lib/nonceStore.js";
import { env } from "../lib/env.js";

interface VerifyBody {
  from: Address;
  to: Address;
  value: string; // bigint as decimal string
  validAfter: string;
  validBefore: string;
  nonce: Hex;
  v: number;
  r: Hex;
  s: Hex;
  requiredAmount: string;
  requiredRecipient: Address;
}

export async function verifyRoutes(app: FastifyInstance) {
  app.post<{ Body: VerifyBody }>("/verify", {
    schema: {
      body: {
        type: "object",
        required: [
          "from", "to", "value", "validAfter", "validBefore",
          "nonce", "v", "r", "s", "requiredAmount", "requiredRecipient",
        ],
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          value: { type: "string" },
          validAfter: { type: "string" },
          validBefore: { type: "string" },
          nonce: { type: "string" },
          v: { type: "number" },
          r: { type: "string" },
          s: { type: "string" },
          requiredAmount: { type: "string" },
          requiredRecipient: { type: "string" },
        },
      },
    },
    handler: async (request, reply) => {
      const body = request.body;

      // Check if nonce already settled — return cached tx for idempotency
      const cachedTx = await getNonceTxHash(body.nonce);
      if (cachedTx) {
        return reply.send({ valid: true, idempotent: true, txHash: cachedTx });
      }

      // Check nonce replay
      const used = await isNonceUsed(body.nonce);
      if (used) {
        return reply.status(409).send({ valid: false, error: "Nonce already used" });
      }

      const auth = {
        from: body.from,
        to: body.to,
        value: BigInt(body.value),
        validAfter: BigInt(body.validAfter),
        validBefore: BigInt(body.validBefore),
        nonce: body.nonce,
        v: body.v,
        r: body.r,
        s: body.s,
      };

      const result = await verifyTransferAuthorization(
        auth,
        body.requiredRecipient,
        BigInt(body.requiredAmount)
      );

      if (!result.valid) {
        return reply.status(400).send({ valid: false, error: result.error });
      }

      // Claim the nonce in Redis + Postgres so it can't be replayed
      const validBefore = new Date(Number(auth.validBefore) * 1000);
      const claimed = await claimNonce(body.nonce, validBefore);
      if (!claimed) {
        return reply.status(409).send({ valid: false, error: "Nonce race — already claimed" });
      }

      return reply.send({ valid: true, signer: result.signer });
    },
  });
}
