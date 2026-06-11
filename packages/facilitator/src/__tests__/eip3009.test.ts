import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  type Address,
  type Hex,
  keccak256,
  encodeAbiParameters,
  concat,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

// ── Shared EIP-712 prefix (raw bytes 0x19, 0x01) ────────────────────────────
const EIP191_PREFIX = new Uint8Array([0x19, 0x01]);

// EIP-712 typehash for TransferWithAuthorization
const TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
  "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267" as Hex;

// A deterministic test private key (NOT a real key — Hardhat account #0)
const TEST_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const account = privateKeyToAccount(TEST_PRIVATE_KEY);

// ── Mocks ────────────────────────────────────────────────────────────────────
vi.mock("../lib/chain.js", () => ({
  publicClient: { readContract: vi.fn() },
  IDRX_ABI: [],
}));
vi.mock("../lib/env.js", () => ({
  env: {
    IDRX_CONTRACT_ADDRESS: "0x1234000000000000000000000000000000000000",
    BASE_RPC_URL: "https://mainnet.base.org",
  },
}));

const { verifyTransferAuthorization } = await import("../lib/eip3009.js");
const chainModule = await import("../lib/chain.js");

// ── Helpers ──────────────────────────────────────────────────────────────────

function buildTestDomainSeparator(contractAddress: Address): Hex {
  const domainTypeHash = keccak256(
    toBytes(
      "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    )
  );
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
      ],
      [
        domainTypeHash,
        keccak256(toBytes("IDRX")),
        keccak256(toBytes("1")),
        BigInt(8453),
        contractAddress,
      ]
    )
  );
}

async function signAuth(params: {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
  domainSeparator: Hex;
  signingAccount: ReturnType<typeof privateKeyToAccount>;
}): Promise<{ v: number; r: Hex; s: Hex }> {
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
        params.from,
        params.to,
        params.value,
        params.validAfter,
        params.validBefore,
        params.nonce,
      ]
    )
  );

  const digest = keccak256(
    concat([EIP191_PREFIX, toBytes(params.domainSeparator), toBytes(structHash)])
  );

  const sig = await params.signingAccount.sign({ hash: digest });
  return {
    v: parseInt((sig as string).slice(-2), 16),
    r: (sig as string).slice(0, 66) as Hex,
    s: `0x${(sig as string).slice(66, 130)}` as Hex,
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("verifyTransferAuthorization", () => {
  const contractAddress = "0x1234000000000000000000000000000000000000" as Address;
  const recipient       = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" as Address;
  const domainSeparator = buildTestDomainSeparator(contractAddress);

  beforeEach(() => {
    vi.mocked(chainModule.publicClient.readContract).mockResolvedValue(domainSeparator);
  });

  it("accepts a valid signature", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const auth = {
      from:        account.address,
      to:          recipient,
      value:       1_000_000_000_000_000_000n,
      validAfter:  now - 60n,
      validBefore: now + 3600n,
      nonce:       keccak256(toBytes("nonce-valid-1")),
    };
    const { v, r, s } = await signAuth({ ...auth, domainSeparator, signingAccount: account });

    const result = await verifyTransferAuthorization(
      { ...auth, v, r, s },
      recipient,
      1_000_000_000_000_000_000n
    );

    expect(result.valid).toBe(true);
    expect(result.signer?.toLowerCase()).toBe(account.address.toLowerCase());
  });

  it("rejects when recipient does not match", async () => {
    const now         = BigInt(Math.floor(Date.now() / 1000));
    const wrongRecip  = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
    const auth = {
      from:        account.address,
      to:          wrongRecip,
      value:       1_000_000_000_000_000_000n,
      validAfter:  now - 60n,
      validBefore: now + 3600n,
      nonce:       keccak256(toBytes("nonce-wrong-recip")),
    };
    const { v, r, s } = await signAuth({ ...auth, domainSeparator, signingAccount: account });

    const result = await verifyTransferAuthorization(
      { ...auth, v, r, s },
      recipient,
      1_000_000_000_000_000_000n
    );

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/Recipient mismatch/);
  });

  it("rejects when amount is below required", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const auth = {
      from:        account.address,
      to:          recipient,
      value:       500_000_000_000_000_000n,
      validAfter:  now - 60n,
      validBefore: now + 3600n,
      nonce:       keccak256(toBytes("nonce-low-amount")),
    };
    const { v, r, s } = await signAuth({ ...auth, domainSeparator, signingAccount: account });

    const result = await verifyTransferAuthorization(
      { ...auth, v, r, s },
      recipient,
      1_000_000_000_000_000_000n
    );

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/Amount too low/);
  });

  it("rejects an expired authorization", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const auth = {
      from:        account.address,
      to:          recipient,
      value:       1_000_000_000_000_000_000n,
      validAfter:  now - 7200n,
      validBefore: now - 60n, // expired
      nonce:       keccak256(toBytes("nonce-expired")),
    };
    const { v, r, s } = await signAuth({ ...auth, domainSeparator, signingAccount: account });

    const result = await verifyTransferAuthorization(
      { ...auth, v, r, s },
      recipient,
      1_000_000_000_000_000_000n
    );

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/expired/);
  });

  it("rejects a tampered signature (signer ≠ from)", async () => {
    const altKey     = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
    const altAccount = privateKeyToAccount(altKey);

    const now = BigInt(Math.floor(Date.now() / 1000));
    const auth = {
      from:        account.address, // claims to be from `account`
      to:          recipient,
      value:       1_000_000_000_000_000_000n,
      validAfter:  now - 60n,
      validBefore: now + 3600n,
      nonce:       keccak256(toBytes("nonce-tampered")),
    };
    // Sign with a *different* key
    const { v, r, s } = await signAuth({
      ...auth,
      domainSeparator,
      signingAccount: altAccount,
    });

    const result = await verifyTransferAuthorization(
      { ...auth, v, r, s },
      recipient,
      1_000_000_000_000_000_000n
    );

    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/does not match from/);
  });
});
