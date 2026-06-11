import Fastify from "fastify";
import cors from "@fastify/cors";
import { verifyRoutes } from "./routes/verify.js";
import { settleRoutes } from "./routes/settle.js";
import { registryRoutes } from "./routes/registry.js";
import { env } from "./lib/env.js";
import { pool } from "./lib/db.js";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });

// Health check
app.get("/health", async () => ({ status: "ok", service: "rupix-x402-facilitator" }));

await app.register(verifyRoutes);
await app.register(settleRoutes);
await app.register(registryRoutes);

const start = async () => {
  try {
    await app.listen({ port: env.FACILITATOR_PORT, host: "0.0.0.0" });
    app.log.info(`Facilitator running on port ${env.FACILITATOR_PORT}`);
  } catch (err) {
    app.log.error(err);
    await pool.end();
    process.exit(1);
  }
};

process.on("SIGTERM", async () => {
  await app.close();
  await pool.end();
  process.exit(0);
});

start();
