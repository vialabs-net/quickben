/** Whether people open the emails: a pixel in each one says when their mail app loads the images. */
import { EVENTS } from "./collections";
import { report } from "./errors";
import { stateOf } from "./options";
import { atomic, first, lock, system } from "./store";
import { iso } from "./time";

import type { ActionContent, ActionRecord, EventRecord, Opened } from "./records";
import type { Quickben } from "@quickben/core";

/** Apple Mail loads the images of every email it gets, opened or not. */
const APPLE = "Mozilla/5.0";
/** So does Gmail with some emails, as this browser of 2015. It loads them again on opening. */
const GMAIL = "Edge/12.246";
/** Before this the email is still arriving: a filter loads it, not a person. */
const ARRIVAL_MS = 5000;

type Message = Pick<ActionRecord, "id" | "content">;

const hasPixel = (qb: Quickben, { content }: Message): boolean =>
  stateOf(qb).openTracking !== undefined && Boolean(content.html);

/** The message as it leaves. The preview, the tests and the history do not have the pixel. */
export function withPixel(qb: Quickben, message: Message): ActionContent {
  const { id, content } = message;
  if (!hasPixel(qb, message)) return content;
  const url = stateOf(qb).openTracking?.publicUrl.replace(/\/$/, "") ?? "";
  const pixel = `<img src="${url}/support/opens/${id}" alt="" width="1" height="1" style="display:block;border:0">`;
  return { ...content, html: content.html?.replace("</body>", `${pixel}</body>`) ?? "" };
}

/** What the history needs to say that the person opened it. */
export const watched = (qb: Quickben, message: Message) =>
  hasPixel(qb, message) ? { source: message.id, data: { opened: {} satisfies Opened } } : null;

function openingOf(agent: string, sentAt: string, now: Date): Opened | null {
  if (agent === APPLE) return { hidden: true };
  const isPerson =
    agent !== "" && !agent.includes(GMAIL) && now.getTime() - Date.parse(sentAt) >= ARRIVAL_MS;
  return isPerson ? { at: iso(now) } : null;
}

async function saveOpening(qb: Quickben, source: string, agent: string): Promise<void> {
  const now = new Date();
  const read = async (tx: Quickben) => {
    const event = await first<EventRecord>(tx, EVENTS, { source: { eq: source } });
    const known = event?.data.opened as Opened | undefined;
    const opened = event && known && !known.at ? openingOf(agent, event.at, now) : null;
    return event && opened && !(opened.hidden && known?.hidden) ? { event, opened } : null;
  };
  // Most loads change nothing: they do not lock the incident.
  if (!(await read(qb))) return;
  await atomic(qb, async (tx) => {
    const found = await read(tx);
    if (!found) return;
    await lock(tx, found.event.incident);
    const { event, opened } = (await read(tx)) ?? {};
    if (event) await tx.update(EVENTS, event.id, { data: { ...event.data, opened } }, system);
  });
}

const GIF = Uint8Array.from(
  atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),
  (character) => character.codePointAt(0) ?? 0,
);

/** The pixel. It is the same for a message that is not there, and when saving fails. */
export async function readPixel(qb: Quickben, id: string, req: Request): Promise<Response> {
  try {
    await saveOpening(qb, id, req.headers.get("user-agent")?.trim() ?? "");
  } catch (error) {
    report("the opening of an email was not saved", error);
  }
  return new Response(GIF, {
    headers: {
      "content-type": "image/gif",
      // A mail service that keeps the image would hide that the person opened the email later.
      "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
