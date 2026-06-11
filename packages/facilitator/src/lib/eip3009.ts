import {
  type Address,
  type Hex,
  encodeAbiParameters,
  keccak256,
  recoverAddress,
  toBytes,
  concat,
} from "viem";
import { publicClient, IDRX_ABI, type IPublicClient } from "./chain.js";
import { env } from "./env.js";

// EIP-712 typehash for TransferWithAuthorization
// keccak256("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)")
const TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
  "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267" as Hex;

/**
 * The EIP-712 prefix bytes \x19\x01 as a Uint8Array.
 * We must NOT use toBytes("0x1901") — that treats the string as UTF-8.
 * Instead we use the raw two-byte hex literal.
 */
const EIP191_PREFIX = new Uint8Array([0x19, 0x01]);

export interface TransferAuthorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
  v: number;
  r: Hex;
  s: Hex;
}

export interface VerificationResult {
  valid: boolean;
  error?: string;
  signer?: Address;
}

/**
 * Verify an EIP-3009 TransferWithAuthorization signature off-chain.
 *
 * Reconstructs the EIP-712 typed-data digest using the IDRX contract's
 * on-chain DOMAIN_SEPARATOR, then recovers and validates the signer.
 */
export async function verifyTransferAuthorization(
  auth: TransferAuthorization,
  requiredRecipient: Address,
  requiredAmount: bigint
): Promise<VerificationResult> {
  // 1. Validate recipient
  if (auth.to.toLowerCase() !== requiredRecipient.toLowerCase()) {
    return { valid: false, error: "Recipient mismatch" };
  }

  // 2. Validate amount
  if (auth.value < requiredAmount) {
    return {
      valid: false,
      error: `Amount too low: got ${auth.value}, need ${requiredAmount}`,
    };
  }

  // 3. Validate timing
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (now < auth.validAfter) {
    return { valid: false, error: "Authorization not yet valid" };
  }
  if (now >= auth.validBefore) {
    return { valid: false, error: "Authorization expired" };
  }

  // 4. Fetch domain separator from the IDRX contract
  let domainSeparator: Hex;
  try {
    domainSeparator = (await publicClient.readContract({
      address: env.IDRX_CONTRACT_ADDRESS,
      abi: IDRX_ABI,
      functionName: "DOMAIN_SEPARATOR",
    })) as Hex;
  } catch {
    return { valid: false, error: "Failed to fetch DOMAIN_SEPARATOR from contract" };
  }

  // 5. Build the struct hash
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
        auth.from,
        auth.to,
        auth.value,
        auth.validAfter,
        auth.validBefore,
        auth.nonce,
      ]
    )
  );

  // 6. Build the EIP-712 digest: 0x1901 || domainSeparator || structHash
  //    toBytes(hex) interprets the hex-encoded bytes correctly (32 bytes each).
  const digest = keccak256(
    concat([EIP191_PREFIX, toBytes(domainSeparator), toBytes(structHash)])
  );

  // 7. Recover signer
  let signer: Address;
  try {
    signer = await recoverAddress({
      hash: digest,
      signature: { v: BigInt(auth.v), r: auth.r, s: auth.s },
    });
  } catch {
    return { valid: false, error: "Failed to recover signer from signature" };
  }

  // 8. Signer must match `from`
  if (signer.toLowerCase() !== auth.from.toLowerCase()) {
    return {
      valid: false,
      error: `Signer ${signer} does not match from ${auth.from}`,
    };
  }

  return { valid: true, signer };
}
