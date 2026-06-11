export const env = {
  BASE_RPC_URL: process.env.BASE_RPC_URL ?? "https://mainnet.base.org",
  IDRX_CONTRACT_ADDRESS: (process.env.IDRX_CONTRACT_ADDRESS ?? "") as `0x${string}`,
  GATEWAY_WALLET_PRIVATE_KEY: (process.env.GATEWAY_WALLET_PRIVATE_KEY ?? "") as `0x${string}`,
  FACILITATOR_PORT: parseInt(process.env.FACILITATOR_PORT ?? "3001", 10),
  REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://localhost:5432/rupix_x402",
  REGISTRY_ADMIN_API_KEY: process.env.REGISTRY_ADMIN_API_KEY ?? "",
};
