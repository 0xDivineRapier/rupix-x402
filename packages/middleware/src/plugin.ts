import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { type Address } from "viem";

export interface RoutePaymentConfig {
  /** Route path to protect, e.g. "/api/data" */
  path: string;
  /** Price in IDRX wei (18 decimals), e.g. "1000000000000000000" for 1 IDRX */
  price: string;
  /** Wallet address that receives the IDRX payment */
  recipient: Address;
  /** Human-readable description shown in the 402 response */
  description?: string;
}

export interface X402PluginOptions {
  /** IDRX ERC-20 contract address on Base mainnet */
  idrxContractAddress: Address;
  /** URL of the Rupix facilitator service */
  facilitatorUrl: string;
  /** Base L2 network identifier (default: eip155:8453) */
  network?: string;
  /** Route-level payment configurations */
  routes: RoutePaymentConfig[];
}

interface PaymentSpec {
  tokenAddress: Address;
  amount: string;
  recipient: Address;
  network: string;
  description?: string;
}

interface FacilitatorVerifyResponse {
  valid: boolean;
  error?: string;
  idempotent?: boolean;
  txHash?: string;
  signer?: string;
}

interface FacilitatorSettleResponse {
  success: boolean;
  txHash?: string;
  error?: string;
}

/** Verified-payment context attached to the request for downstream use. */
export interface PaymentContext {
  signer?: string;
  idempotent?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    payment?: PaymentContext;
    /** base64-encoded X-PAYMENT header, kept for the post-response settle call */
    _paymentHeader?: string;
    /** paymentHash generated at verify time */
    _paymentHash?: string;
  }
}

function buildPaymentRequiredHeader(spec: PaymentSpec): string {
  const payload = {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: spec.network,
        token: spec.tokenAddress,
        amount: spec.amount,
        recipient: spec.recipient,
        description: spec.description ?? "",
      },
    ],
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

async function callFacilitator<T>(
  url: string,
  body: unknown
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T;
  return { ok: res.ok, status: res.status, data };
}

async function x402Plugin(fastify: FastifyInstance, options: X402PluginOptions) {
  const network = options.network ?? "eip155:8453";

  // O(1) lookup by exact path
  const routeMap = new Map<string, RoutePaymentConfig>(
    options.routes.map((r) => [r.path, r])
  );

  // ── onRequest: enforce payment ───────────────────────────────────────────
  fastify.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    const path = (request.routerPath ?? request.url.split("?")[0]) as string;
    const routeConfig = routeMap.get(path);
    if (!routeConfig) return;

    const paymentHeader = request.headers["x-payment"] as string | undefined;

    // No payment header → return 402 with spec
    if (!paymentHeader) {
      const spec: PaymentSpec = {
        tokenAddress: options.idrxContractAddress,
        amount:       routeConfig.price,
        recipient:    routeConfig.recipient,
        network,
        description:  routeConfig.description,
      };
      return reply
        .status(402)
        .header("X-PAYMENT-REQUIRED", buildPaymentRequiredHeader(spec))
        .send({
          error: "Payment required",
          details: {
            token:       options.idrxContractAddress,
            amount:      routeConfig.price,
            recipient:   routeConfig.recipient,
            network,
            description: routeConfig.description ?? "",
          },
        });
    }

    // Decode the authorization payload
    let authorization: Record<string, unknown>;
    try {
      authorization = JSON.parse(
        Buffer.from(paymentHeader, "base64").toString("utf-8")
      ) as Record<string, unknown>;
    } catch {
      return reply.status(402).send({ error: "Malformed X-PAYMENT header" });
    }

    // Forward to facilitator /verify
    const { ok, data: verifyResult } =
      await callFacilitator<FacilitatorVerifyResponse>(
        `${options.facilitatorUrl}/verify`,
        {
          ...authorization,
          requiredAmount:    routeConfig.price,
          requiredRecipient: routeConfig.recipient,
          tokenAddress:      options.idrxContractAddress,
        }
      );

    if (!ok || !verifyResult.valid) {
      return reply.status(402).send({
        error:   "Payment verification failed",
        details: verifyResult.error,
      });
    }

    // Stash context for the onResponse hook
    const paymentHash = `${path}:${Date.now()}:${verifyResult.signer ?? ""}`;
    request.payment       = { signer: verifyResult.signer, idempotent: verifyResult.idempotent };
    request._paymentHeader = paymentHeader;
    request._paymentHash   = paymentHash;
  });

  // ── onResponse: fire-and-forget settle after a successful response ────────
  fastify.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
    const path = (request.routerPath ?? request.url.split("?")[0]) as string;
    if (!routeMap.has(path)) return;
    if (!request._paymentHeader || !request._paymentHash) return;
    if (reply.statusCode < 200 || reply.statusCode >= 300) return;

    let authorization: Record<string, unknown>;
    try {
      authorization = JSON.parse(
        Buffer.from(request._paymentHeader, "base64").toString("utf-8")
      ) as Record<string, unknown>;
    } catch {
      return;
    }

    // Non-blocking: settle on-chain and get tx hash
    callFacilitator<FacilitatorSettleResponse>(
      `${options.facilitatorUrl}/settle`,
      { ...authorization, paymentHash: request._paymentHash }
    )
      .then(({ data }) => {
        if (data.txHash) {
          // The response has already been sent; we can only log here.
          // Consumers can read the tx hash from x402_settlements in Postgres.
          request.log.info(
            { txHash: data.txHash, paymentHash: request._paymentHash },
            "x402 settlement confirmed"
          );
        }
      })
      .catch((err: unknown) => {
        request.log.warn(
          { err, paymentHash: request._paymentHash },
          "x402 settlement fire-and-forget failed"
        );
      });
  });
}

export default fp(x402Plugin, {
  fastify: "4.x",
  name:    "@rupix/x402-middleware",
});
