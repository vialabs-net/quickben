import { ConflictError } from "@quickben/core";

import { CAUSES } from "./collections";
import { textToDocument } from "./document";
import { unclassifiedCode } from "./process";
import { all, system } from "./store";

import type { SupportState } from "./options";
import type { CauseSeed } from "./process";
import type { CauseRecord } from "./records";
import type { Quickben } from "@quickben/core";

const HOUR = 60;

const seedsOf = (state: SupportState): (CauseSeed & { process: string; unclassified: boolean })[] =>
  [...state.processes.values()].flatMap((process) => [
    ...(process.causes ?? []).map((cause) => ({
      ...cause,
      process: process.id,
      unclassified: false,
    })),
    {
      code: unclassifiedCode(process),
      process: process.id,
      title: "Unclassified",
      firstResponseMinutes: 4 * HOUR,
      solutionMinutes: 48 * HOUR,
      unclassified: true,
    },
  ]);

/** Add the causes of the code that the catalog does not have. Never changes the ones it has. */
export async function ensureCatalog(qb: Quickben, state: SupportState): Promise<void> {
  const known = new Set(
    (await all<CauseRecord>(qb, CAUSES, { select: ["code"] })).map(({ code }) => code),
  );
  for (const { reply, requiredData = [], ...cause } of seedsOf(state)) {
    if (known.has(cause.code)) continue;
    try {
      await qb.create(
        CAUSES,
        {
          ...cause,
          requiredData: [...requiredData],
          replyBody: reply ? textToDocument(reply) : null,
        },
        system,
      );
    } catch (error) {
      // Another process added it at the same time.
      if (!(error instanceof ConflictError)) throw error;
    }
  }
}
