/** An email as text: what the person wrote now, apart from what their program added. */
import { cleanFileName, parseEmailAddress, sha256Hex } from "@quickben/core";
import EmailReplyParser from "email-reply-parser";
import PostalMime from "postal-mime";

import type { InboundEmail } from "@quickben/core";
import type { Email } from "postal-mime";

/** Longer texts lose their middle. An answer with all its earlier messages is shorter. */
const MAX_TEXT = 30_000;
/** Characters of the text parts, before they are turned into text. */
const MAX_SOURCE = 1_000_000;
/** The parser takes time for each line. 30 MB of files have fewer than 500,000. */
const MAX_LINES = 600_000;
const MAX_PARTS = 1000;
/** Files that are named. The others are counted. */
const MAX_NAMES = 50;
/** An image written inside the HTML. */
const EMBEDDED = /data:[^:,"'\s<>]{0,100};base64,[\w+/=%]*/gi;

export interface Mail {
  /** The same when the provider delivers it again. */
  readonly id: string;
  /** `null` when the sender has no valid address. */
  readonly from: string | null;
  readonly subject: string;
  readonly text: string;
  /** Part of the text is missing: it was too long, or had images inside. */
  readonly isCut: boolean;
  /** Only its headers were read. */
  readonly isUnreadable: boolean;
  /** No person wrote it: an out-of-office reply, a bounce, a read receipt. */
  readonly isAutomatic: boolean;
  /** SPF or DKIM confirms the domain of the sender. */
  readonly isConfirmed: boolean;
  readonly files: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** How many files it had after those. */
  readonly moreFiles: number;
  /** The text in two: what the person wrote now, and the rest. */
  readonly body: string;
  readonly quoted: string;
}

/** Without the characters that PostgreSQL refuses, nobody sees or {@link splitReply} uses. */
const cleanText = (text: string): string =>
  text.replaceAll(/(?![\n\t])[\p{Cc}\p{Cs}\uE000\uFEFF\uFFFC]/gu, "").trim();

/** An answer can be above or below the earlier messages: the start and the end stay. */
const cutMiddle = (text: string): string =>
  text.length <= MAX_TEXT
    ? text
    : `${text.slice(0, MAX_TEXT / 2)}\n\n> […]\n\n${text.slice(-MAX_TEXT / 2).replace(/^.*\n/, "")}`;

/** What the parser has before it writes the text. It is not in its types: its version is fixed. */
interface Internals {
  textTypes: Set<string>;
  readonly textMap: ReadonlyMap<unknown, Partial<Record<"plain" | "html", { value: unknown }[]>>>;
  renderTextContent: () => void;
}

/** Read an email with its HTML as text, and cut the huge parts before they are converted. */
async function parse(raw: Uint8Array | string): Promise<{ email: Email; isCut: boolean }> {
  // Each level of emails inside emails is read again.
  const limits = { maxRfc822NestingDepth: 1, maxPartCount: MAX_PARTS };
  const parser = new PostalMime(limits) as PostalMime & Internals;
  const render = parser.renderTextContent.bind(parser);
  let left = MAX_SOURCE;
  let isCut = false;
  parser.renderTextContent = () => {
    parser.textTypes = new Set(["plain"]);
    for (const parts of parser.textMap.values()) {
      const isBlank = !parts.plain?.some(({ value }) => typeof value !== "string" || value.trim());
      if (parts.html && isBlank) delete parts.plain;
      for (const part of parts.plain ?? parts.html ?? []) {
        if (typeof part.value !== "string") continue;
        const text = part.value.replaceAll(EMBEDDED, "").slice(0, left);
        left -= text.length;
        isCut ||= text.length < part.value.length;
        part.value = text;
      }
    }
    render();
  };
  return { email: await parser.parse(raw), isCut };
}

function assertShort(raw: Uint8Array): void {
  let lines = 0;
  for (let at = raw.indexOf(10); at >= 0; at = raw.indexOf(10, at + 1)) {
    lines += 1;
    if (lines > MAX_LINES) throw new RangeError("The email has too many lines");
  }
}

function isAutomatic({ headers }: Email, returnPath: string, from: string | null): boolean {
  const value = (name: string) =>
    (headers.find(({ key }) => key === name)?.value ?? "").trim().toLowerCase();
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

/** Read an email whole, or only its headers. `ours` is the domain of our own addresses. */
export async function readMail(received: InboundEmail, ours: string, isWhole = true) {
  const { raw, from, confirmedDomains } = received;
  if (isWhole) assertShort(raw);
  const start = isWhole ? "" : new TextDecoder().decode(raw).replace(/\n\r?\n[^]*/, "");
  const { email, isCut } = await parse(isWhole ? raw : start);
  const sender =
    parseEmailAddress(email.from?.address) ?? (isWhole ? null : parseEmailAddress(from));
  const address = sender?.address.toLowerCase() ?? null;
  const domain = address?.split("@")[1] ?? "";
  const text = (email.text ?? "").replaceAll("\r\n", "\n");
  const files = email.attachments.map(({ filename, content }) => ({
    name: cleanFileName(filename ?? ""),
    bytes: new Uint8Array(content as ArrayBuffer),
  }));
  const clean = cleanText(cutMiddle(text));
  // Some programs repeat the Message-ID.
  const same = [email.messageId, email.date, text, files.map(({ bytes }) => bytes.length)];
  return {
    id: await sha256Hex(email.messageId ? new TextEncoder().encode(JSON.stringify(same)) : raw),
    from: address,
    subject: cleanText((email.subject ?? "").replaceAll(/\s+/g, " ").slice(0, 200)),
    text: clean,
    ...splitReply(clean, ours),
    isCut: isCut || text.length > MAX_TEXT,
    isUnreadable: !isWhole,
    isAutomatic: isAutomatic(email, from, address),
    isConfirmed: confirmedDomains.some((confirmed) => isSameDomain(confirmed, domain)),
    files: files.slice(0, MAX_NAMES),
    moreFiles: Math.max(0, files.length - MAX_NAMES),
  } satisfies Mail;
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
  // The parser gives the text to `String.replace` as the replacement, where `$` copies text.
  const safe = text.replaceAll("$", "\uE000");
  for (const fragment of new EmailReplyParser().read(safe).getFragments()) {
    const isHidden = fragment.isHidden();
    for (const line of fragment.getContent().replaceAll("\uE000", "$").split("\n")) {
      isEarlier ||= !isHidden && line.includes(`@${domain}`);
      (isHidden || isEarlier || line.startsWith(OUTLOOK) ? quoted : body).push(line);
    }
  }
  return { body: body.join("\n").trim(), quoted: quoted.join("\n").trim() };
}
