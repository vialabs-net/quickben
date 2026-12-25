/** Reads emails one at a time in a thread: a huge one takes seconds and memory. */
import { report } from "./errors";
import { readMail } from "./mail";

import type { Mail } from "./mail";
import type { InboundEmail } from "@quickben/core";

/** The one that is read and the ones that wait. */
const MAX_EMAILS = 10;
/** Bytes of an email that is not read whole. */
const MAX_HEADERS = 65_536;

async function openThread() {
  try {
    const { startThread } = await import("./mail-worker");
    return await startThread();
  } catch (error) {
    report("the emails are read without a thread", error);
    return null;
  }
}

async function read(email: InboundEmail, domain: string): Promise<Mail> {
  const start = new Uint8Array(email.raw.subarray(0, MAX_HEADERS));
  const thread = await openThread();
  try {
    if (!thread) return await readMail(email, domain);
    // The memory of a small one can have other data.
    const raw = email.raw.length > MAX_HEADERS ? email.raw : new Uint8Array(email.raw);
    return await thread.read({ ...email, raw }, domain);
  } catch (error) {
    report("an email could not be read", error);
    return await readMail({ ...email, raw: start }, domain, false);
  } finally {
    await thread?.end();
  }
}

let count = 0;
let last: Promise<unknown> = Promise.resolve();

/** Read an email in its turn. Of one with errors or too long, only the headers. It takes `raw`. */
export async function readInTurn(email: InboundEmail, domain: string): Promise<Mail> {
  if (count === MAX_EMAILS) throw new DOMException("Too many emails", "QuotaExceededError");
  count += 1;
  const mail = last.then(() => read(email, domain)).finally(() => (count -= 1));
  last = mail.catch(() => null);
  return mail;
}
