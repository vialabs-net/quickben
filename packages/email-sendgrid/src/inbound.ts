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

type Fields = [name: string, value: Buffer][];

/** The fields of a form, as bytes: `formData` reads them as UTF-8, and an email can be another. */
function formFields(body: Buffer, contentType: string): Fields {
  const fields: Fields = [];
  const mark = `--${/boundary="?([^";]+)/i.exec(contentType)?.[1] ?? ""}`;
  let start = body.indexOf(mark);
  let head = body.indexOf("\r\n\r\n");
  while (start >= 0) {
    const end = body.indexOf(`\r\n${mark}`, start);
    // Once for all the parts without it: an email can have the mark in each line.
    if (head >= 0 && head < start) head = body.indexOf("\r\n\r\n", start);
    if (head >= 0 && head < end) {
      const name = /name="([^"]+)"/.exec(body.toString("latin1", start, head))?.[1];
      if (name) fields.push([name, body.subarray(head + 4, end)]);
    }
    start = end < 0 ? end : end + 2;
  }
  return fields;
}

/** The guide of SendGrid says that raw messages come as a form, and its API reference as JSON. */
function fieldsOf(req: Request, body: Uint8Array): Fields {
  const type = req.headers.get("content-type") ?? "";
  const bytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (!type.startsWith("application/json")) return formFields(bytes, type);
  const fields = Object.entries(JSON.parse(String(bytes)) as Record<string, unknown>);
  return fields.map(([name, value]) => [
    name,
    Buffer.from(typeof value === "string" ? value : JSON.stringify(value)),
  ]);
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
    const received = fieldsOf(req, body);
    const fields = new Map(received);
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
    // An email that has the mark of the form can add its own `dkim`: then a name is repeated.
    const isForged = fields.size < received.length;
    const confirmedDomains = isForged ? [] : domains.filter(Boolean);
    return { raw, from, to, confirmedDomains: confirmedDomains.map((name) => name.toLowerCase()) };
  };
}
