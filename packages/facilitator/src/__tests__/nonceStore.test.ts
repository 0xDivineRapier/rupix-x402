import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock Redis and pg before importing the module under test
vi.mock("ioredis", () => {
  const store = new Map<string, string>();
  const MockRedis = vi.fn().mockImplementation(() => ({
    set: vi.fn(async (key: string, _val: string, _ex: string, _ttl: number, nx: string) => {
      if (nx === "NX" && store.has(key)) return null;
      store.set(key, "1");
      return "OK";
    }),
    exists: vi.fn(async (key: string) => (store.has(key) ? 1 : 0)),
    _store: store,
    _clear: () => store.clear(),
  }));
  // Export both named `Redis` and default for compatibility
  return { Redis: MockRedis, default: MockRedis };
});

vi.mock("../lib/db.js", () => ({
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
}));

vi.mock("../lib/env.js", () => ({
  env: { REDIS_URL: "redis://localhost:6379" },
}));

// Dynamic import after mocks are set up
const { claimNonce, isNonceUsed } = await import("../lib/nonceStore.js");
const ioredis = (await import("ioredis")) as unknown as { Redis: ReturnType<typeof vi.fn> };
const { query, queryOne } = await import("../lib/db.js");

describe("nonceStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clear the in-memory store
    const MockRedis = ioredis.Redis;
    const instance = MockRedis.mock.results[0]?.value as { _clear?: () => void } | undefined;
    instance?._clear?.();
    vi.mocked(queryOne).mockResolvedValue(null);
    vi.mocked(query).mockResolvedValue([]);
  });

  describe("claimNonce", () => {
    it("returns true and persists when nonce is new", async () => {
      const validBefore = new Date(Date.now() + 60_000);
      const result = await claimNonce("0xdeadbeef01", validBefore);
      expect(result).toBe(true);
      expect(query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO x402_nonces"),
        expect.arrayContaining(["0xdeadbeef01"])
      );
    });

    it("returns false when nonce is already in Redis (replay)", async () => {
      const validBefore = new Date(Date.now() + 60_000);
      await claimNonce("0xdeadbeef02", validBefore);
      const result = await claimNonce("0xdeadbeef02", validBefore);
      expect(result).toBe(false);
    });
  });

  describe("isNonceUsed", () => {
    it("returns false for an unknown nonce", async () => {
      vi.mocked(queryOne).mockResolvedValue(null);
      const result = await isNonceUsed("0xunknown");
      expect(result).toBe(false);
    });

    it("returns true when nonce is found in Postgres fallback", async () => {
      vi.mocked(queryOne).mockResolvedValue({ nonce: "0xfound" } as Record<string, unknown>);
      const result = await isNonceUsed("0xfound");
      expect(result).toBe(true);
    });
  });
});
