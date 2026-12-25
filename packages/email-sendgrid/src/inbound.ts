/** Emails that SendGrid receives for a domain and posts to the app: Inbound Parse. */
import { createPublicKey, createVerify } from "node:crypto";
import { setImmediate as pause } from "node:timers/promises";

import { UnauthorizedError } from "@quickben/core";
import { readBytes } from "@quickben/core/http";

import type { InboundEmail } from "@quickben/core";

const SLICE = 65_536;
/** Bytes of a part of the form until its value. */
const MIN_HEAD = 40;
const MAX_HEAD = 1024;

/** Options of {@link sendgridInbound}. */
export interface SendGridInboundOptions {
  /** The public key of the security policy of the Parse setting, as SendGrid shows it. */
  publicKey: string;
  /** Largest request. Default 32 MiB: SendGrid takes messages of up to 30 MB. */
  maxBytes?: number;
}

/** A large body in slices: other requests are answered between them. */
async function* slicesOf(body: Buffer, overlap = 0) {
  for (let at = 0; at < body.length; at += SLICE) {
    yield { at, slice: body.subarray(at, at + SLICE + overlap) };
    await pause();
  }
}

async function assertSigned(req: Request, body: Buffer, signature: string, publicKey: string) {
  const key = createPublicKey({
    key: Buffer.from(publicKey, "base64"),
    format: "der",
    type: "spki",
  });
  const check = createVerify("sha256");
  check.update(req.headers.get("x-twilio-email-event-webhook-timestamp") ?? "");
  for await (const { slice } of slicesOf(body)) check.update(slice);
  const isValid = check.verify(key, signature, "base64");
  if (!isValid) throw new UnauthorizedError("The signature is not valid");
}

type Fields = Map<string, Buffer>;

/** The fields of a form, as bytes: `formData` reads them as UTF-8, and an email can be another. */
async function formFields(body: Buffer, contentType: string): Promise<Fields> {
  const fields: Fields = new Map();
  const mark = `\r\n--${/boundary="?([^";]+)/i.exec(contentType)?.[1] ?? ""}`;
  let isForged = false;
  let start = 0;
  for await (const { at, slice } of slicesOf(body, mark.length - 1)) {
    for (let next = slice.indexOf(mark); next >= 0; next = slice.indexOf(mark, next + 1)) {
      const end = at + next;
      const part = body.subarray(start, end);
      start = end + 2;
      // An email can have the mark in each line.
      if (part.length < MIN_HEAD) continue;
      const size = part.subarray(0, MAX_HEAD).indexOf("\r\n\r\n");
      const head = size < 0 ? "" : part.toString("latin1", 0, size);
      const name = /\bname="(email|envelope|dkim|SPF)"/.exec(head)?.[1];
      if (!name) continue;
      isForged ||= fields.has(name);
      fields.set(name, part.subarray(size + 4));
    }
  }
  // An email that has the mark of the form can add its own `dkim`: then a name is repeated.
  if (isForged) for (const name of ["dkim", "SPF"]) fields.delete(name);
  return fields;
}

/** The guide of SendGrid says that raw messages come as a form, and its API reference as JSON. */
async function fieldsOf(req: Request, body: Buffer): Promise<Fields> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("application/json")) return formFields(body, type);
  const fields = Object.entries(JSON.parse(String(body)) as Record<string, unknown>);
  const bytesOf = (value: unknown) =>
    Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
  return new Map(fields.map(([name, value]) => [name, bytesOf(value)]));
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
    const bytes = await readBytes(req, maxBytes);
    const body = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    await assertSigned(req, body, signature, publicKey);
    const fields = await fieldsOf(req, body);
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
    const confirmedDomains = domains.filter(Boolean).map((name) => name.toLowerCase());
    return { raw, from, to, confirmedDomains };
  };
}
