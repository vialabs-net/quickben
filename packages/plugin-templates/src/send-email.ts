import { ConflictError, sha256Hex } from "@quickben/core";

import { system } from "./collections";
import { getTemplatesPlugin, RECIPIENTS } from "./options";
import { renderEmailTemplate } from "./render-email";

import type { RenderedEmail, VariableValues } from "./email";
import type { EmailResult, Quickben, RequestContext } from "@quickben/core";

/** What {@link sendEmailTemplate} did, with the email it wrote. `limited`: nothing was sent. */
export type SentEmailTemplate = (EmailResult | { readonly status: "limited" }) & {
  readonly email: RenderedEmail;
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * Change the times of the emails that `to` got; `null` changes nothing and returns `false`. Two
 * sends to one address wait for each other: the row stays locked until the transaction ends.
 */
async function changeTimes(
  qb: Quickben,
  to: string,
  work: (sent: number[]) => number[] | null,
): Promise<boolean> {
  const address = await sha256Hex(new TextEncoder().encode(to.trim().toLowerCase()));
  const change = () =>
    qb.transaction(async (tx) => {
      const query = { where: { address: { eq: address } }, limit: 1 };
      const [found] = (await tx.find(RECIPIENTS, query, system)).docs;
      const row = found
        ? await tx.update(RECIPIENTS, found.id, {}, system)
        : await tx.create(RECIPIENTS, { address, sent: [] }, system);
      const sent = work(row.sent as number[]);
      if (sent) await tx.update(RECIPIENTS, row.id, { sent }, system);
      return sent !== null;
    });
  try {
    return await change();
  } catch (error) {
    // Another request created the row of the address first.
    if (!(error instanceof ConflictError)) throw error;
    return change();
  }
}

/** Send with the config `email`. */
export async function deliver(
  qb: Quickben,
  to: string,
  { subject, html, text }: RenderedEmail,
): Promise<EmailResult> {
  const { email } = qb.config;
  if (email) return email.send({ to, subject, html, text });
  return { status: "not_configured", provider: "none", detail: "The config has no `email`" };
}

/**
 * Write an email with `renderEmailTemplate` and send it with the config `email`. An address
 * that already got the emails of `templates({ emails: { limit } })` gets no more until the time
 * passes. An email that did not go out does not count. It does not check who asks.
 */
export async function sendEmailTemplate(
  qb: Quickben,
  kind: string,
  { to, values }: { to: string; values: VariableValues },
  ctx: RequestContext = system,
): Promise<SentEmailTemplate> {
  const { kinds, ...plugin } = getTemplatesPlugin(qb);
  const email = await renderEmailTemplate(qb, kind, values, ctx);
  const emailLimit = kinds.get(kind)?.email?.hasLimit ? plugin.emailLimit : null;
  const now = Date.now();
  if (emailLimit) {
    const { max, hours } = emailLimit;
    const isFree = await changeTimes(qb, to, (sent) => {
      const recent = sent.filter((time) => time > now - hours * HOUR_MS);
      return recent.length < max ? [...recent, now] : null;
    });
    if (!isFree) return { status: "limited", email };
  }
  const result = await deliver(qb, to, email);
  if (emailLimit && result.status !== "sent") {
    await changeTimes(qb, to, (sent) => sent.filter((_, index) => index !== sent.indexOf(now)));
  }
  return { ...result, email };
}
