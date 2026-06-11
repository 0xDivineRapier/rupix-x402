/**
 * @rupix/x402 — server export
 *
 * Usage:
 *   import { rupixX402 } from '@rupix/x402/server'
 *
 *   rupixX402(fastify, {
 *     routes: [
 *       { path: '/api/data', price: '1000000000000000000', description: 'Premium data query' }
 *     ]
 *   })
 */

import type { FastifyInstance } from "fastify";
import { x402Plugin, type X402PluginOptions, type RoutePaymentConfig } from "@rupix/middleware";

export type { RoutePaymentConfig };

export interface RupixX402ServerOptions {
  /** IDRX contract address on Base mainnet (defaults to env IDRX_CONTRACT_ADDRESS) */
  idrxContractAddress?: `0x${string}`;
  /** Facilitator service URL (defaults to env FACILITATOR_URL) */
  facilitatorUrl?: string;
  routes: Array<{
    path: string;
    /** Price in IDRX wei — use idrxToWei() helper for human-friendly amounts */
    price: string;
    /** Wallet that receives payment */
    recipient?: `0x${string}`;
    description?: string;
  }>;
  /** Default recipient wallet (applied when route.recipient is omitted) */
  defaultRecipient?: `0x${string}`;
}

/**
 * Register x402 payment enforcement on a Fastify instance.
 *
 * @example
 * rupixX402(fastify, {
 *   routes: [{ path: '/api/premium', price: idrxToWei('1') }]
 * })
 */
export async function rupixX402(
  fastify: FastifyInstance,
  options: RupixX402ServerOptions
): Promise<void> {
  const idrxContractAddress =
    options.idrxContractAddress ??
    (process.env.IDRX_CONTRACT_ADDRESS as `0x${string}` | undefined);

  if (!idrxContractAddress) {
    throw new Error(
      "rupixX402: idrxContractAddress is required (or set IDRX_CONTRACT_ADDRESS env var)"
    );
  }

  const facilitatorUrl =
    options.facilitatorUrl ??
    process.env.FACILITATOR_URL ??
    "http://localhost:3001";

  const defaultRecipient =
    options.defaultRecipient ??
    (process.env.GATEWAY_SETTLEMENT_WALLET as `0x${string}` | undefined);

  const routes: RoutePaymentConfig[] = options.routes.map((r) => {
    const recipient = r.recipient ?? defaultRecipient;
    if (!recipient) {
      throw new Error(
        `rupixX402: recipient is required for route ${r.path} (or set defaultRecipient)`
      );
    }
    return {
      path: r.path,
      price: r.price,
      recipient,
      description: r.description,
    };
  });

  await fastify.register(x402Plugin, {
    idrxContractAddress,
    facilitatorUrl,
    routes,
    network: "eip155:8453",
  } satisfies X402PluginOptions);
}
