/**
 * @rupix/x402 — buyer/agent client export
 *
 * Usage:
 *   import { RupixPaymentClient, idrxToWei } from '@rupix/x402/client'
 *
 *   const client = new RupixPaymentClient({
 *     wallet: viemWalletClient,
 *     facilitatorUrl: 'https://facilitator.rupix.id',
 *     idrxContractAddress: '0x...',
 *   })
 *
 *   const res = await client.fetch('https://api.seller.com/premium-data')
 */

import { randomBytes } from "node:crypto";
import {
  type WalletClient,
  type Address,
  type Hex,
  encodeAbiParameters,
  keccak256,
  parseUnits,
  formatUnits,
  createPublicClient,
  http,
  concat,
  toBytes,
} from "viem";
import { base } from "viem/chains";

/**
 * Minimal structural interface for the read-only on-chain calls the client
 * makes. Using a structural type instead of viem's `PublicClient` keeps the
 * SDK free of cross-package viem version conflicts.
 */
interface ChainReader {
  readContract(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
}

// EIP-712 typehash for TransferWithAuthorization
const TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
  "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267" as Hex;

/** The EIP-712 prefix \x19\x01 as raw bytes (NOT the UTF-8 string "0x1901"). */
const EIP191_PREFIX = new Uint8Array([0x19, 0x01]);

const IDRX_DOMAIN_ABI = [
  {
    name: "DOMAIN_SEPARATOR",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
  },
] as const;

export interface RupixPaymentClientOptions {
  wallet: WalletClient;
  /** Rupix facilitator URL (used for registry lookups; verify/settle happen server-side) */
  facilitatorUrl: string;
  /** IDRX ERC-20 contract address on Base mainnet */
  idrxContractAddress: Address;
  /** Optional: supply your own public client; defaults to Base mainnet */
  publicClient?: ChainReader;
  /** Max 402-retry attempts (default: 1) */
  maxRetries?: number;
}

interface PaymentSpecEntry {
  scheme: string;
  network: string;
  token: Address;
  amount: string;
  recipient: Address;
  description?: string;
}

interface PaymentRequiredPayload {
  x402Version: number;
  accepts: PaymentSpecEntry[];
}

// ── Amount helpers ────────────────────────────────────────────────────────────

/**
 * Convert a human-readable IDRX amount to wei string.
 * @example idrxToWei("1.5") // "1500000000000000000"
 */
export function idrxToWei(humanAmount: string): string {
  return parseUnits(humanAmount, 18).toString();
}

/**
 * Convert IDRX wei to a human-readable amount string.
 * @example weiToIdrx(1_000_000_000_000_000_000n) // "1.0"
 */
export function weiToIdrx(weiAmount: bigint): string {
  return formatUnits(weiAmount, 18);
}

// ── Client ────────────────────────────────────────────────────────────────────

export class RupixPaymentClient {
  private readonly wallet: WalletClient;
  private readonly facilitatorUrl: string;
  private readonly idrxContractAddress: Address;
  private readonly pub: ChainReader;
  private readonly maxRetries: number;

  constructor(options: RupixPaymentClientOptions) {
    this.wallet               = options.wallet;
    this.facilitatorUrl       = options.facilitatorUrl;
    this.idrxContractAddress  = options.idrxContractAddress;
    this.pub                  = options.publicClient
      ?? (createPublicClient({ chain: base, transport: http() }) as ChainReader);
    this.maxRetries           = options.maxRetries ?? 1;
  }

  /**
   * Drop-in replacement for `fetch` that automatically handles the
   * 402 → sign IDRX authorization → retry flow.
   */
  async fetch(url: string, init?: RequestInit): Promise<Response> {
    const res = await globalThis.fetch(url, init);

    if (res.status !== 402) return res;

    const paymentRequiredHeader = res.headers.get("X-PAYMENT-REQUIRED");
    if (!paymentRequiredHeader) return res;

    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      const paymentHeader = await this.buildPaymentHeader(paymentRequiredHeader);
      if (!paymentHeader) return res;

      const retryInit: RequestInit = {
        ...init,
        headers: {
          ...(init?.headers ?? {}),
          "X-PAYMENT": paymentHeader,
        },
      };

      const retryRes = await globalThis.fetch(url, retryInit);
      if (retryRes.status !== 402) return retryRes;
    }

    // All retries exhausted — return the last 402
    return globalThis.fetch(url, init);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async buildPaymentHeader(paymentRequiredHeader: string): Promise<string | null> {
    let payload: PaymentRequiredPayload;
    try {
      payload = JSON.parse(
        Buffer.from(paymentRequiredHeader, "base64").toString("utf-8")
      ) as PaymentRequiredPayload;
    } catch {
      return null;
    }

    // Find the first IDRX spec on Base mainnet
    const spec = payload.accepts.find(
      (a) =>
        a.network === "eip155:8453" &&
        a.token.toLowerCase() === this.idrxContractAddress.toLowerCase()
    );
    if (!spec) return null;

    const account = this.wallet.account;
    if (!account) throw new Error("RupixPaymentClient: wallet has no account");

    // Fetch the IDRX domain separator on-chain
    const domainSeparator = (await this.pub.readContract({
      address: this.idrxContractAddress,
      abi: IDRX_DOMAIN_ABI,
      functionName: "DOMAIN_SEPARATOR",
    })) as Hex;

    const now         = BigInt(Math.floor(Date.now() / 1000));
    const validAfter  = now - 60n;        // small grace for clock skew
    const validBefore = now + 3600n;      // 1 hour validity window
    const nonce       = `0x${randomBytes(32).toString("hex")}` as Hex;

    // Build the EIP-712 struct hash
    const structHash = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "address" },
          { type: "address" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "bytes32" },
        ],
        [
          TRANSFER_WITH_AUTHORIZATION_TYPEHASH,
          account.address,
          spec.recipient,
          BigInt(spec.amount),
          validAfter,
          validBefore,
          nonce,
        ]
      )
    );

    // Build the EIP-712 digest: 0x1901 || domainSeparator || structHash
    const digest = keccak256(
      concat([EIP191_PREFIX, toBytes(domainSeparator), toBytes(structHash)])
    );

    // Sign with the buyer's wallet account
    const sig = await account.sign!({ hash: digest });
    const sigStr = sig as string;
    const v = parseInt(sigStr.slice(-2), 16);
    const r = sigStr.slice(0, 66) as Hex;
    const s = `0x${sigStr.slice(66, 130)}` as Hex;

    const authorization = {
      from:        account.address,
      to:          spec.recipient,
      value:       spec.amount,
      validAfter:  validAfter.toString(),
      validBefore: validBefore.toString(),
      nonce,
      v, r, s,
    };

    return Buffer.from(JSON.stringify(authorization)).toString("base64");
  }
}
