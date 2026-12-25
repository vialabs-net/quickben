/** Starts `mail-thread.ts`. In its own file: not every server has `node:worker_threads`. */
import { once } from "node:events";
import { Worker } from "node:worker_threads";

import type { Mail } from "./mail";
import type { InboundEmail } from "@quickben/core";

const MAX_MS = 20_000;
const resourceLimits = { maxOldGenerationSizeMb: 512 };

export async function startThread() {
  // Bundlers find the file only when it is written like this.
  const worker = new Worker(new URL("./mail-thread.js", import.meta.url), { resourceLimits });
  // An error that nobody listens to ends the process.
  worker.on("error", () => null);
  const next = () => once(worker, "message", { signal: AbortSignal.timeout(MAX_MS) });
  await next().catch(async (error: unknown) => {
    await worker.terminate();
    throw error;
  });
  return {
    /** The memory of `raw` moves to the thread. */
    read: async ({ raw, from, to, confirmedDomains }: InboundEmail, domain: string) => {
      const email: InboundEmail = { raw, from, to, confirmedDomains };
      worker.postMessage([email, domain], [raw.buffer as ArrayBuffer]);
      return ((await next()) as [Mail])[0];
    },
    end: () => worker.terminate(),
  };
}
