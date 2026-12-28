/** The emails that people send back: into their incident or, without one, to the team. */
import { ConfigError, ConflictError, localize, NotFoundError, sniffMime } from "@quickben/core";

import { cleanEmail } from "./channel";
import { EVENTS, INCIDENTS } from "./collections";
import { meetDeadlines, startResponse } from "./deadlines";
import { readInTurn } from "./mail-reader";
import { clockOf, stateOf } from "./options";
import {
  all,
  atomic,
  causeOf,
  first,
  loadChange,
  openKeyOf,
  reopenIncident,
  termsOf,
} from "./store";

import type { Mail } from "./mail";
import type { Inbox } from "./options";
import type { Actor, EventRecord, IncidentRecord, ReceivedData, ReceivedFile } from "./records";
import type { Change } from "./store";
import type { InboundEmail, Quickben } from "@quickben/core";

const KIND = "support-attachment";
const MAX_FILES = 20;
export const CUSTOMER: Actor = { kind: "customer" };

/** What happened with an email. */
export type Received = "saved" | "repeated" | "forwarded" | "discarded";

/** The code is random: the number of an incident is easy to guess. */
export function giveReplyCode(change: Change): void {
  if (!stateOf(change.qb).inbox || change.incident.replyCode) return;
  change.set({ replyCode: crypto.randomUUID().replaceAll("-", "") });
}

export function replyToOf(qb: Quickben, { replyCode }: IncidentRecord): { replyTo?: string } {
  const { inbox, brand } = stateOf(qb);
  if (!inbox || !replyCode) return {};
  return { replyTo: `${inbox.name ?? brand.name} <case-${replyCode}@${inbox.domain}>` };
}

const codeOf = (address: string) => /^<?case-([\da-f]{32})@/i.exec(address)?.[1]?.toLowerCase();

/** The incident that a message goes to now: joined or opened again, but never of another person. */
export async function incidentNow(qb: Quickben, where: object): Promise<IncidentRecord | null> {
  const start = await first<IncidentRecord>(qb, INCIDENTS, where);
  let incident = start;
  // The limit is for data changed by hand.
  for (let hop = 0; hop < 50 && incident?.resolution?.type === "duplicate"; hop += 1) {
    const number: number = incident.resolution.number ?? 0;
    incident = await first<IncidentRecord>(qb, INCIDENTS, { number: { eq: number } });
  }
  if (incident?.status === "resolved") {
    const cause = await causeOf(qb, incident.cause);
    const openKey = openKeyOf(incident.process, cause?.id ?? incident.cause, incident.subject);
    incident =
      (await first<IncidentRecord>(qb, INCIDENTS, { openKey: { eq: openKey } })) ?? incident;
  }
  return incident?.person === start?.person ? incident : null;
}

const incidentOf = (qb: Quickben, code: string) => incidentNow(qb, { replyCode: { eq: code } });

/** Types that `sniffMime` leaves out, by how the file starts. */
const starts: readonly (readonly [RegExp, string])[] = [
  [/^.{4}ftyp(?:hei[cx]|hevc)/s, "image/heic"],
  [/^.{4}ftypm[is]f1/s, "image/heif"],
  [/^.{4}ftypM4[AB] /s, "audio/mp4"],
  [/^.{4}ftypqt {2}/s, "video/quicktime"],
  [/^.{4}ftyp(?:iso|mp4|avc1|M4V|3gp|MSNV)/s, "video/mp4"],
  [/^OggS/, "audio/ogg"],
  [/^RIFF.{4}WAVE/s, "audio/wav"],
  [/^#!AMR/, "audio/amr"],
  [/^(?:ID3|\u00FF[\u00F2\u00F3\u00FA\u00FB])/, "audio/mpeg"],
  [/^\u00FF[\u00F1\u00F9]/, "audio/aac"],
];

/** The type of a file to keep. */
const typeOf = (bytes: Uint8Array): string | null => {
  const start = String.fromCodePoint(...bytes.subarray(0, 12));
  const mime = starts.find(([pattern]) => pattern.test(start))?.[1] ?? sniffMime(bytes) ?? "";
  return /^(?:image|audio|video)\/|^application\/pdf$/.test(mime) ? mime : null;
};

export async function keepFiles(
  qb: Quickben,
  files: readonly { readonly name: string; readonly bytes: Uint8Array }[],
): Promise<ReceivedFile[]> {
  const library = stateOf(qb).files?.(qb);
  const kept: ReceivedFile[] = [];
  try {
    for (const [index, { name, bytes }] of files.entries()) {
      const file = { name, size: bytes.byteLength };
      const mime = index < MAX_FILES ? typeOf(bytes) : null;
      const saved = mime && (await library?.put({ kind: KIND, name, bytes, mime }));
      kept.push(saved ? { ...file, file: saved.id } : file);
    }
  } catch (error) {
    await deleteFiles(qb, kept);
    throw error;
  }
  return kept;
}

export async function deleteFiles(qb: Quickben, files: readonly ReceivedFile[]): Promise<void> {
  const library = stateOf(qb).files?.(qb);
  for (const { file } of files) if (file) await library?.delete(file);
}

export const filesOf = (events: readonly EventRecord[]): ReceivedFile[] =>
  events.flatMap(({ type, data }) =>
    type === "received" ? (data as unknown as ReceivedData).files : [],
  );

/** The person waits for an answer again. */
export async function takeUp(change: Change, now: Date): Promise<void> {
  const { qb, incident } = change;
  const cause = await causeOf(qb, incident.cause);
  if (incident.status === "resolved") {
    if (!cause) throw new NotFoundError("The cause of the incident does not exist");
    reopenIncident(change, { cause, actor: CUSTOMER, now });
  }
  const { severity, deadlines } = change.incident;
  const met = meetDeadlines(deadlines, now, ["review"]);
  change.set({
    status: "in_progress",
    deadlines: startResponse(met, termsOf(qb, severity, cause), now, clockOf(qb)),
  });
}

/** Write the email in its incident. `null` when nobody has this code any more. */
async function save(qb: Quickben, code: string, mail: Mail, files: ReceivedFile[]) {
  const source = `${code}:${mail.id}`;
  const { body, quoted, moreFiles } = mail;
  return atomic<Received | null>(qb, async (tx) => {
    if (await first(tx, EVENTS, { source: { eq: source } })) return "repeated";
    const found = await incidentOf(tx, code);
    if (!found) return null;
    const change = await loadChange(tx, found.id);
    if (change.incident.revision !== found.revision) throw new ConflictError("It changed");
    const data: ReceivedData = {
      channel: "email",
      subject: mail.subject,
      ...(quoted ? { quoted } : {}),
      ...(mail.isCut ? { cut: true } : {}),
      ...(mail.from === cleanEmail(found.email) ? {} : { from: mail.from ?? "" }),
      ...(mail.isConfirmed ? {} : { unconfirmed: true }),
      ...(mail.isAutomatic ? { automatic: true } : {}),
      files,
      ...(moreFiles ? { moreFiles } : {}),
    };
    const now = new Date();
    change.log(CUSTOMER, "received", { source, body: body || null, data: { ...data }, at: now });
    if (!mail.isAutomatic) await takeUp(change, now);
    await change.save();
    return "saved";
  });
}

const texts = {
  from: { en: "From", es: "De" },
  unknown: { en: "unknown", es: "sin informar" },
  unconfirmed: { en: "the sender is not confirmed", es: "remitente sin comprobar" },
  files: { en: "Files that are not here", es: "Archivos que no vienen aquí" },
  subject: { en: "Without a subject", es: "Sin asunto" },
  unreadable: {
    en: "This email could not be read. Ask the person to send it again, shorter.",
    es: "No se pudo leer este correo. Pídele a la persona que lo mande de nuevo, más corto.",
  },
};

/** Nobody sees this mail in support, so the team gets it, and answers the person from there. */
async function forward(qb: Quickben, inbox: Inbox, mail: Mail): Promise<Received> {
  const { from, isAutomatic, isConfirmed, isUnreadable, files, moreFiles, subject, text } = mail;
  const isOwn =
    from !== null && (from === cleanEmail(inbox.forwardTo) || from.endsWith(`@${inbox.domain}`));
  if (isAutomatic || isOwn) {
    const why = isOwn ? "it is our own" : "no person wrote it";
    console.warn(`[quickben] support: an email was discarded: ${why}`);
    return "discarded";
  }
  const adapter = inbox.email ?? qb.config.email;
  if (!adapter) throw new ConfigError("support: the inbox has no email adapter to forward with");
  const say = (key: keyof typeof texts) => localize(texts[key], stateOf(qb).brand.lang);
  const more = moreFiles ? [`+${String(moreFiles)}`] : [];
  const names = [...files.map(({ name }) => name), ...more].join(", ");
  const sender = [from ?? say("unknown"), ...(isConfirmed ? [] : [say("unconfirmed")])].join(", ");
  const lines = [`${say("from")}: ${sender}`, ...(names ? [`${say("files")}: ${names}`] : [])];
  const result = await adapter.send({
    to: inbox.forwardTo,
    ...(from ? { replyTo: from } : {}),
    subject: subject || say("subject"),
    text: `${lines.join("\n")}\n\n${isUnreadable ? say("unreadable") : text}`,
    // An automatic answer to it, or a copy that comes back, is discarded.
    headers: { "Auto-Submitted": "auto-generated" },
  });
  if (result.status !== "sent") throw new Error(`The email was not forwarded: ${result.detail}`);
  return "forwarded";
}

/**
 * Receive an email of the domain of `inbox`. It throws while the email is neither kept nor
 * forwarded: answer the provider with an error, so it delivers it again.
 */
export async function receiveEmail(qb: Quickben, email: InboundEmail): Promise<Received> {
  const { inbox } = stateOf(qb);
  if (!inbox) throw new ConfigError("support: set the option `inbox` to receive emails");
  const mail = await readInTurn(email, inbox.domain);
  for (const code of mail.isUnreadable ? [] : new Set(email.to.map(codeOf))) {
    if (!code || !(await incidentOf(qb, code))) continue;
    const files = await keepFiles(qb, mail.files);
    let result: Received | null = null;
    try {
      result = await save(qb, code, mail, files);
    } finally {
      if (result !== "saved") await deleteFiles(qb, files);
    }
    if (result) return result;
  }
  return forward(qb, inbox, mail);
}

/** A file that a person sent, always as a download. */
export async function readFile(qb: Quickben, incident: string, id: string): Promise<Response> {
  const events = await all<EventRecord>(qb, EVENTS, {
    where: { incident: { eq: incident }, type: { eq: "received" } },
  });
  const found = filesOf(events).find(({ file }) => file === id);
  const library = stateOf(qb).files?.(qb);
  if (!found || !library) throw new NotFoundError("The file does not exist");
  const { body, mime } = await library.open(id);
  return new Response(body, {
    headers: {
      "content-type": mime ?? "application/octet-stream",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(found.name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
