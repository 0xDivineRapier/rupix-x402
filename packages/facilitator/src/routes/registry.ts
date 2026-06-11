import type { FastifyInstance } from "fastify";
import { query, queryOne } from "../lib/db.js";
import { env } from "../lib/env.js";

interface RegisterBody {
  sellerName: string;
  apiUrl: string;
  description?: string;
  idrxPrice: string;
  recipientWallet: string;
}

export async function registryRoutes(app: FastifyInstance) {
  // Public: list all active registered endpoints
  app.get("/registry", async (_request, reply) => {
    const rows = await query(
      `SELECT id, seller_name, api_url, description, idrx_price, recipient_wallet, created_at
       FROM x402_registry
       WHERE active = TRUE
       ORDER BY created_at DESC`
    );
    return reply.send({ entries: rows });
  });

  // Protected: register a new endpoint
  app.post<{ Body: RegisterBody }>("/registry/register", {
    schema: {
      body: {
        type: "object",
        required: ["sellerName", "apiUrl", "idrxPrice", "recipientWallet"],
        properties: {
          sellerName: { type: "string" },
          apiUrl: { type: "string" },
          description: { type: "string" },
          idrxPrice: { type: "string" },
          recipientWallet: { type: "string" },
        },
      },
    },
    preHandler: async (request, reply) => {
      const apiKey = request.headers["x-api-key"];
      if (!env.REGISTRY_ADMIN_API_KEY || apiKey !== env.REGISTRY_ADMIN_API_KEY) {
        return reply.status(401).send({ error: "Unauthorized" });
      }
    },
    handler: async (request, reply) => {
      const { sellerName, apiUrl, description, idrxPrice, recipientWallet } = request.body;

      const existing = await queryOne(
        "SELECT id FROM x402_registry WHERE api_url = $1",
        [apiUrl]
      );

      if (existing) {
        // Update and reactivate
        const updated = await query(
          `UPDATE x402_registry
           SET seller_name = $1, description = $2, idrx_price = $3,
               recipient_wallet = $4, active = TRUE
           WHERE api_url = $5
           RETURNING *`,
          [sellerName, description ?? null, idrxPrice, recipientWallet, apiUrl]
        );
        return reply.send({ entry: updated[0] });
      }

      const inserted = await query(
        `INSERT INTO x402_registry (seller_name, api_url, description, idrx_price, recipient_wallet)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [sellerName, apiUrl, description ?? null, idrxPrice, recipientWallet]
      );
      return reply.status(201).send({ entry: inserted[0] });
    },
  });

  // Protected: deactivate a registry entry
  app.delete<{ Params: { id: string } }>("/registry/:id", {
    preHandler: async (request, reply) => {
      const apiKey = request.headers["x-api-key"];
      if (!env.REGISTRY_ADMIN_API_KEY || apiKey !== env.REGISTRY_ADMIN_API_KEY) {
        return reply.status(401).send({ error: "Unauthorized" });
      }
    },
    handler: async (request, reply) => {
      await query(
        "UPDATE x402_registry SET active = FALSE WHERE id = $1",
        [request.params.id]
      );
      return reply.status(204).send();
    },
  });
}
