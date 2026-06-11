import { Worker, Queue, type Job } from "bullmq";
import { Pool } from "pg";
import { createXenditDisbursement } from "./providers/xendit.js";
import { createFlipDisbursement } from "./providers/flip.js";

const REDIS_URL       = process.env.REDIS_URL       ?? "redis://localhost:6379";
const DATABASE_URL    = process.env.DATABASE_URL    ?? "postgresql://localhost:5432/rupix_x402";
const XENDIT_API_KEY  = process.env.XENDIT_API_KEY  ?? "";
const FLIP_API_KEY    = process.env.FLIP_API_KEY    ?? "";
const OFFRAMP_PROVIDER =
  (process.env.OFFRAMP_PROVIDER ?? "xendit") as "xendit" | "flip";

export const OFFRAMP_QUEUE = "idrx-offramp";

/**
 * BullMQ connection config — passed as `{ url }` so BullMQ manages its own
 * ioredis instance and there is no version mismatch with peer dependencies.
 */
const connection = { url: REDIS_URL };

const pool = new Pool({ connectionString: DATABASE_URL });

export interface OfframpJobData {
  settlementId:       string;
  paymentHash:        string;
  sellerWallet:       string;
  idrxAmountWei:      string;
  txHash:             string;
  bankCode:           string;
  accountNumber:      string;
  accountHolderName:  string;
  /** Fiat IDR amount after IDRX conversion */
  idrAmount:          number;
}

const JOB_DEFAULTS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 2000 },
  removeOnComplete: 100,
  removeOnFail: 500,
};

// ── Queue producer (used by other packages via re-export) ─────────────────────

const offrampQueue = new Queue<OfframpJobData>(OFFRAMP_QUEUE, {
  connection,
  defaultJobOptions: JOB_DEFAULTS,
});

export async function enqueueOfframpJob(data: OfframpJobData): Promise<void> {
  await offrampQueue.add("disburse", data, {
    jobId: `offramp:${data.paymentHash}`,
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function updateSettlement(
  id: string,
  status: string,
  reference?: string
): Promise<void> {
  await pool.query(
    `UPDATE x402_settlements
     SET offramp_status = $1, offramp_reference = $2, updated_at = NOW()
     WHERE id = $3`,
    [status, reference ?? null, id]
  );
}

// ── Worker ────────────────────────────────────────────────────────────────────

async function processOfframp(job: Job<OfframpJobData>): Promise<void> {
  const data = job.data;

  await updateSettlement(data.settlementId, "processing");

  let reference: string;

  if (OFFRAMP_PROVIDER === "xendit") {
    if (!XENDIT_API_KEY) throw new Error("XENDIT_API_KEY is not set");
    const result = await createXenditDisbursement(
      {
        externalId:         data.paymentHash,
        bankCode:           data.bankCode,
        accountHolderName:  data.accountHolderName,
        accountNumber:      data.accountNumber,
        description:        `Rupix x402 settlement ${data.txHash.slice(0, 10)}`,
        amount:             data.idrAmount,
      },
      XENDIT_API_KEY
    );
    reference = result.id;
  } else {
    if (!FLIP_API_KEY) throw new Error("FLIP_API_KEY is not set");
    const result = await createFlipDisbursement(
      {
        accountNumber: data.accountNumber,
        bankCode:      data.bankCode,
        amount:        data.idrAmount,
        remark:        `Rupix x402 ${data.paymentHash.slice(0, 12)}`,
      },
      FLIP_API_KEY
    );
    reference = String(result.id);
  }

  await updateSettlement(data.settlementId, "completed", reference);
}

export function startOfframpWorker(): Worker<OfframpJobData> {
  const worker = new Worker<OfframpJobData>(OFFRAMP_QUEUE, processOfframp, {
    connection,
    concurrency: 5,
  });

  worker.on("completed", (job) => {
    console.log(
      `[offramp] job ${job.id} completed — settlement ${job.data.settlementId}`
    );
  });

  worker.on("failed", async (job, err) => {
    console.error(`[offramp] job ${job?.id} failed:`, err.message);
    if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
      await updateSettlement(job.data.settlementId, "failed");
    }
  });

  return worker;
}
