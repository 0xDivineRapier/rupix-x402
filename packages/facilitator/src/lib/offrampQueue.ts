/**
 * Thin BullMQ producer for the "idrx-offramp" queue.
 *
 * The facilitator enqueues a job here after a successful on-chain settlement
 * to trigger the Xendit / Flip.id IDR bank disbursement in the offramp worker.
 *
 * Using { url } for the BullMQ connection so BullMQ manages its own ioredis
 * instance — avoids cross-package version conflicts.
 */
import { Queue } from "bullmq";
import { env } from "./env.js";

export const OFFRAMP_QUEUE = "idrx-offramp";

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

const offrampQueue = new Queue<OfframpJobData>(OFFRAMP_QUEUE, {
  connection: { url: env.REDIS_URL },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  },
});

/**
 * Enqueue an offramp disbursement job.
 *
 * `jobId` is set to `offramp:<paymentHash>` for deduplication — re-enqueueing
 * the same paymentHash is a no-op if the job is still waiting or active.
 */
export async function enqueueOfframpJob(data: OfframpJobData): Promise<void> {
  await offrampQueue.add("disburse", data, {
    jobId: `offramp:${data.paymentHash}`,
  });
}
