import { afterEach, describe, expect, it, vi } from "vitest";

import {
  defineChannel,
  minutes,
  previewReply,
  readIncident,
  runSupport,
  sendReply,
  sendTest,
  textToDocument,
} from "../src";
import { readPixel } from "../src/opens";

import { api } from "./client";
import { actionsIn, eventsIn, onlyIncident } from "./read";
import { actor } from "./setup";

import type { SupportOptions } from "../src";

const minute = minutes(1);
const openTracking = { publicUrl: "https://shop.example/api/" };
const message = { channel: "email", subject: "Hello", body: textToDocument("Hi {{name}}") };

const GMAIL_OPENS =
  "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via GoogleImageProxy)";
const GMAIL_LOADS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/42.0.2311.135 Safari/537.36 Edge/12.246 Mozilla/5.0";
const APPLE = "Mozilla/5.0";

/** A case with one email sent, and what loads its pixel. */
async function sentEmail(support: Partial<SupportOptions> = { openTracking }) {
  const app = await api(support);
  app.shop.order("u1", "rejected");
  await runSupport(app.qb);
  const { id } = await onlyIncident(app.qb);
  const { id: action } = await sendReply(app.qb, id, message, "request-1", actor);
  const sentAt = Date.now();
  vi.useFakeTimers({ toFake: ["Date"], now: sentAt });
  const load = (agent: string, after: number, of = action) => {
    vi.setSystemTime(sentAt + after);
    return app.call("GET", `/support/opens/${of}`, undefined, null, agent);
  };
  const opened = async () => (await eventsIn(app.qb, id)).at(-1)?.data.opened;
  return { ...app, id, action, load, opened, sentAt };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the pixel of an email", () => {
  it("is only in what the person gets", async () => {
    const { qb, id, action, outbox } = await sentEmail();
    const url = `https://shop.example/api/support/opens/${action}`;
    expect(outbox.messages[0]?.html).toContain(`<img src="${url}"`);
    expect(outbox.messages[0]?.text).not.toContain(url);
    const [saved] = await actionsIn(qb);
    expect(saved?.content.html).not.toContain("/support/opens/");
    const { sample } = await previewReply(qb, [id], message);
    expect(sample?.html).toContain("Hi Person");
    expect(sample?.html).not.toContain("/support/opens/");
    await sendTest(qb, id, message, { ...actor, to: "ana@shop.example" });
    expect(outbox.messages[1]?.html).not.toContain("/support/opens/");
  });

  it("says when the person opened it, the first time", async () => {
    const { load, opened, sentAt, id, qb } = await sentEmail();
    expect(await opened()).toEqual({});
    const { response } = await load(GMAIL_OPENS, 5 * minute);
    expect(response.headers.get("content-type")).toBe("image/gif");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await response.arrayBuffer()).slice(0, 3)).toEqual(
      new TextEncoder().encode("GIF"),
    );
    await load(GMAIL_OPENS, 60 * minute);
    const at = new Date(sentAt + 5 * minute).toISOString();
    expect(await opened()).toEqual({ at });
    const { events } = await readIncident(qb, id, actor);
    expect(events.at(-1)).toMatchObject({
      type: "sent",
      data: { subject: "Hello", opened: { at } },
    });
  });

  it("does not take a mail service for the person", async () => {
    const { load, opened, sentAt } = await sentEmail();
    await load(GMAIL_LOADS, 4000);
    await load(GMAIL_LOADS, 20 * minute);
    await load(GMAIL_OPENS, 3000);
    await load("", 5 * minute);
    expect(await opened()).toEqual({});
    await load(APPLE, 4000);
    await load(APPLE, 5 * minute);
    expect(await opened()).toEqual({ hidden: true });
    // The same person can read it in another app too.
    await load(GMAIL_OPENS, 30 * minute);
    expect(await opened()).toEqual({ at: new Date(sentAt + 30 * minute).toISOString() });
  });

  it("is the same image for an email that is not there", async () => {
    const { load, opened } = await sentEmail();
    expect((await load(GMAIL_OPENS, minute, "nothing")).status).toBe(200);
    expect(await opened()).toEqual({});
  });

  it("says nothing of an email that went to another address", async () => {
    const redirecting = defineChannel({
      id: "email",
      label: "Email",
      format: "email",
      availability: () => ({ available: true, address: "person@example.com" }),
      send: () => Promise.resolve({ status: "sent", redirectedTo: "test@shop.example" }),
    });
    const { load, opened } = await sentEmail({ openTracking, channels: [redirecting] });
    await load(GMAIL_OPENS, 5 * minute);
    expect(await opened()).toBeUndefined();
  });

  it("is still an image when saving fails", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    const { qb, action } = await sentEmail();
    const find = vi.spyOn(qb, "find").mockRejectedValue(new Error("The database is away"));
    const req = new Request("https://shop.example/", { headers: { "user-agent": GMAIL_OPENS } });
    expect((await readPixel(qb, action, req)).status).toBe(200);
    expect(log).toHaveBeenCalledOnce();
    find.mockRestore();
    log.mockRestore();
  });

  it("is not there until the app asks for it", async () => {
    const { outbox, load, opened } = await sentEmail({});
    expect(outbox.messages[0]?.html).not.toContain("/support/opens/");
    await expect(load(GMAIL_OPENS, minute)).rejects.toThrow("No endpoint");
    expect(await opened()).toBeUndefined();
  });
});
