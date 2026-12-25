/** Emails that SendGrid receives for a domain and posts to the app: Inbound Parse. */
import { createPublicKey, createVerify } from "node:crypto";

import { UnauthorizedError } from "@quickben/core";
import { readBytes } from "@quickben/core/http";

import type { InboundEmail } from "@quickben/core";

/** Options of {@link sendgridInbound}. */
export interface SendGridInboundOptions {
  /** The public key of the security policy of the Parse setting, as SendGrid shows it. */
  publicKey: string;
  /** Largest request. Default 32 MiB: SendGrid takes messages of up to 30 MB. */
  maxBytes?: number;
}

function assertSigned(req: Request, body: Uint8Array, signature: string, publicKey: string): void {
  const key = createPublicKey({
    key: Buffer.from(publicKey, "base64"),
    format: "der",
    type: "spki",
  });
  const isValid = createVerify("sha256")
    .update(req.headers.get("x-twilio-email-event-webhook-timestamp") ?? "")
    .update(body)
    .verify(key, signature, "base64");
  if (!isValid) throw new UnauthorizedError("The signature is not valid");
}

/** The fields of a form, as bytes: `formData` reads them as UTF-8, and an email can be another. */
function formFields(body: Buffer, contentType: string): Map<string, Buffer> {
  const fields = new Map<string, Buffer>();
  const mark = `--${/boundary="?([^";]+)/i.exec(contentType)?.[1] ?? ""}`;
  let start = body.indexOf(mark);
  while (start >= 0) {
    const end = body.indexOf(`\r\n${mark}`, start);
    const head = body.indexOf("\r\n\r\n", start);
    const name = /name="([^"]+)"/.exec(body.toString("latin1", start, head))?.[1];
    if (name && end >= 0) fields.set(name, body.subarray(head + 4, end));
    start = end < 0 ? end : end + 2;
  }
  return fields;
}

/** The guide of SendGrid says that raw messages come as a form, and its API reference as JSON. */
function fieldsOf(req: Request, body: Uint8Array): Map<string, Buffer> {
  const type = req.headers.get("content-type") ?? "";
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (!type.startsWith("application/json")) return formFields(bytes, type);
  const fields = Object.entries(JSON.parse(String(bytes)) as Record<string, unknown>);
  return new Map(
    fields.map(([name, value]) => [
      name,
      Buffer.from(typeof value === "string" ? value : JSON.stringify(value)),
    ]),
  );
}

/**
 * Read a request of SendGrid's Inbound Parse, with "POST the raw, full MIME message" on and a
 * security policy with a signature. A request without a valid signature is a `401`.
 *
 * It does not refuse old requests: SendGrid does not say whether a retry is signed again. Keep
 * each message once, by its `Message-ID`.
 *
 * ```ts
 * const read = sendgridInbound({ publicKey: process.env.SENDGRID_INBOUND_PUBLIC_KEY });
 * const email = await read(request);
 * ```
 */
export function sendgridInbound({
  publicKey,
  maxBytes = 32 * 1024 * 1024,
}: SendGridInboundOptions) {
  return async (req: Request): Promise<InboundEmail> => {
    const signature = req.headers.get("x-twilio-email-event-webhook-signature");
    if (!signature) throw new UnauthorizedError("The request is not signed");
    const body = await readBytes(req, maxBytes);
    assertSigned(req, body, signature, publicKey);
    const fields = fieldsOf(req, body);
    const text = (name: string) => String(fields.get(name) ?? "");
    const raw = fields.get("email");
    if (!raw) {
      throw new Error("SendGrid sent no `email` field: turn on the raw message in Inbound Parse");
    }
    const { from = "", to } = JSON.parse(text("envelope")) as {
      from?: string;
      to: string[];
    };
    const signed = text("dkim").matchAll(/@([\w.-]+) ?: ?pass/gi);
    const domains = Array.from(signed, ([, domain = ""]) => domain);
    if (/^pass$/i.test(text("SPF"))) domains.push(from.split("@").at(-1) ?? "");
    const confirmedDomains = domains.filter(Boolean).map((domain) => domain.toLowerCase());
    return { raw, from, to, confirmedDomains };
  };
}
