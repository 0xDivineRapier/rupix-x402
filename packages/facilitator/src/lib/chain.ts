import {
  createPublicClient,
  createWalletClient,
  http,
  type WalletClient,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { env } from "./env.js";

/**
 * Minimal structural interface for the facilitator's on-chain reads.
 * Using a structural type avoids cross-package viem version conflicts that
 * arise when @x402/evm brings its own viem copy into the resolution graph.
 */
export interface IPublicClient {
  readContract(args: {
    address: `0x${string}`;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
  waitForTransactionReceipt(args: {
    hash: Hex;
  }): Promise<{ status: "success" | "reverted"; transactionHash: Hex }>;
}

export const publicClient: IPublicClient =
  createPublicClient({
    chain: base,
    transport: http(env.BASE_RPC_URL),
  }) as unknown as IPublicClient;

export function getWalletClient(): WalletClient {
  if (!env.GATEWAY_WALLET_PRIVATE_KEY) {
    throw new Error("GATEWAY_WALLET_PRIVATE_KEY is not set");
  }
  const account = privateKeyToAccount(env.GATEWAY_WALLET_PRIVATE_KEY);
  return createWalletClient({
    account,
    chain: base,
    transport: http(env.BASE_RPC_URL),
  });
}

// EIP-3009 TransferWithAuthorization ABI fragments
export const IDRX_ABI = [
  {
    name: "transferWithAuthorization",
    type: "function",
    inputs: [
      { name: "from",        type: "address" },
      { name: "to",          type: "address" },
      { name: "value",       type: "uint256" },
      { name: "validAfter",  type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce",       type: "bytes32" },
      { name: "v",           type: "uint8"   },
      { name: "r",           type: "bytes32" },
      { name: "s",           type: "bytes32" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    name: "authorizationState",
    type: "function",
    inputs: [
      { name: "authorizer", type: "address" },
      { name: "nonce",      type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
  },
  {
    name: "name",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
  },
  {
    name: "version",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
  },
  {
    name: "DOMAIN_SEPARATOR",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
  },
] as const;
