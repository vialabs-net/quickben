/** Emails as the mail apps write them. */
import type { InboundEmail } from "@quickben/core";

export interface Part {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly type?: string;
}

export interface MailInput {
  readonly to: string;
  readonly from?: string;
  /** What the server of the sender says. Empty in a bounce. */
  readonly returnPath?: string;
  readonly id?: string | null;
  readonly subject?: string;
  readonly text?: string;
  readonly headers?: readonly string[];
  readonly files?: readonly Part[];
  readonly confirmed?: readonly string[];
}

const base64 = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("base64").replaceAll(/.{76}/g, "$&\r\n");

export function rawMail(input: MailInput): Buffer {
  const {
    to,
    from = "Person u1 <u1@example.com>",
    id = `<${crypto.randomUUID()}@mail.example.com>`,
    subject = "Re: Your order",
    text = "It works now",
    headers = [],
    files = [],
  } = input;
  const encoded = `=?utf-8?B?${Buffer.from(subject).toString("base64")}?=`;
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encoded}`,
    "Date: Fri, 25 Dec 2026 10:30:00 -0500",
    ...(id === null ? [] : [`Message-ID: ${id}`]),
    ...headers,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="part"',
    "",
    "--part",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(Buffer.from(text)),
    ...files.flatMap(({ name, bytes, type = "application/octet-stream" }) => [
      "--part",
      `Content-Type: ${type}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "",
      base64(bytes),
    ]),
    "--part--",
    "",
  ];
  return Buffer.from(lines.join("\r\n"));
}

/** The email as the provider delivers it. */
export function mailTo(to: string, input: Omit<MailInput, "to"> = {}): InboundEmail {
  const { returnPath = "u1@example.com", confirmed = ["example.com"] } = input;
  return {
    raw: rawMail({ ...input, to }),
    from: returnPath,
    to: [to],
    confirmedDomains: confirmed,
  };
}
