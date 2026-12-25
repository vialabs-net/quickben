/** An email as text: what the person wrote now, apart from what their program added. */
import { cleanFileName, parseEmailAddress, sha256Hex } from "@quickben/core";
import EmailReplyParser from "email-reply-parser";
import PostalMime from "postal-mime";

import type { InboundEmail } from "@quickben/core";
import type { Email } from "postal-mime";

/** An answer with all its earlier messages is shorter. */
const MAX_TEXT = 50_000;
const MAX_HTML = 500_000;

export interface Mail {
  /** The same when the provider delivers it again. */
  readonly id: string;
  /** `null` when the sender has no valid address. */
  readonly from: string | null;
  readonly subject: string;
  readonly text: string;
  /** No person wrote it: an out-of-office reply, a bounce, a read receipt. */
  readonly isAutomatic: boolean;
  /** SPF or DKIM confirms the domain of the sender. */
  readonly isConfirmed: boolean;
  readonly files: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

/** Without the characters that PostgreSQL refuses or nobody sees. */
const cleanText = (text: string): string =>
  text
    .replaceAll("\r\n", "\n")
    .replaceAll(/(?![\n\t])[\p{Cc}\p{Cs}\uFEFF\uFFFC]/gu, "")
    .slice(0, MAX_TEXT)
    .trim();

async function textOf({ text, html }: Email): Promise<string> {
  if (text !== undefined || html === undefined) return text ?? "";
  // The parser turns HTML into text only next to a plain part.
  const mark = crypto.randomUUID();
  const parts = [
    `Content-Type: multipart/mixed; boundary="${mark}"\n`,
    `--${mark}\nContent-Type: text/plain\n\n`,
    `--${mark}\nContent-Type: text/html; charset=utf-8\n\n${html.slice(0, MAX_HTML)}`,
    `--${mark}--`,
  ];
  return (await PostalMime.parse(parts.join("\n"))).text ?? "";
}

function isAutomatic({ headers }: Email, returnPath: string, from: string | null): boolean {
  const value = (name: string) =>
    headers
      .find(({ key }) => key === name)
      ?.value.trim()
      .toLowerCase() ?? "";
  return (
    returnPath === "" ||
    !/^(?:no\b|$)/.test(value("auto-submitted")) ||
    /^(?:auto_reply|bulk|junk|list)/.test(value("precedence")) ||
    headers.some(({ key }) => /^x-(?:mail-)?auto-?(?:reply|respond)/.test(key)) ||
    value("content-type").startsWith("multipart/report") ||
    /^(?:mailer-daemon|postmaster)@/.test(from ?? "")
  );
}

/** Whether one domain is the other, or a part of it. */
const isSameDomain = (a: string, b: string) =>
  a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

export async function readMail({ raw, from, confirmedDomains }: InboundEmail): Promise<Mail> {
  const email = await PostalMime.parse(raw);
  const sender = parseEmailAddress(email.from?.address)?.address.toLowerCase() ?? null;
  const domain = sender?.split("@")[1] ?? "";
  return {
    id: await sha256Hex(email.messageId ? new TextEncoder().encode(email.messageId) : raw),
    from: sender,
    subject: cleanText(email.subject ?? "")
      .replaceAll(/\s+/g, " ")
      .slice(0, 200),
    text: cleanText(await textOf(email)),
    isAutomatic: isAutomatic(email, from, sender),
    isConfirmed: confirmedDomains.some((confirmed) => isSameDomain(confirmed, domain)),
    files: email.attachments.map(({ filename, content }) => ({
      name: cleanFileName(filename ?? ""),
      bytes: new Uint8Array(content as ArrayBuffer),
    })),
  };
}

/** Outlook adds this line on phones, and the parser takes it as written by the person. */
const OUTLOOK = "Obtener Outlook para ";

/**
 * Split what the person wrote now from the earlier messages and the signature. The line with
 * our own address starts an earlier message, whatever the program and its language.
 */
export function splitReply(text: string, domain: string): { body: string; quoted: string } {
  const body: string[] = [];
  const quoted: string[] = [];
  let isEarlier = false;
  for (const fragment of new EmailReplyParser().read(text).getFragments()) {
    const isHidden = fragment.isHidden();
    for (const line of fragment.getContent().split("\n")) {
      isEarlier ||= !isHidden && line.includes(`@${domain}`);
      (isHidden || isEarlier || line.startsWith(OUTLOOK) ? quoted : body).push(line);
    }
  }
  return { body: body.join("\n").trim(), quoted: quoted.join("\n").trim() };
}
