import { startOfframpWorker } from "./worker.js";

const worker = startOfframpWorker();
console.log("[rupix-offramp] worker started");

process.on("SIGTERM", async () => {
  await worker.close();
  process.exit(0);
});

export { startOfframpWorker, OFFRAMP_QUEUE } from "./worker.js";
export type { OfframpJobData } from "./worker.js";
