/** What people write in a chat such as WhatsApp, on every kind of database. */
import { getFiles } from "@quickben/plugin-files";
import { describe, expect, it } from "vitest";

import {
  chatChannel,
  closeIncident,
  days,
  emailChannel,
  eraseSubject,
  hours,
  minutes,
  readBoard,
  readIncident,
  receiveMessage,
  reportUndelivered,
  runSupport,
  sendReply,
  setStatus,
  textToDocument,
} from "../src";
import { INCIDENTS } from "../src/collections";
import { system } from "../src/store";

import { databases } from "./databases";
import { actionsIn, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, ago, ana, breakable, PNG, setup } from "./setup";

import type { InboundIncident, InboundMessage, SupportOptions } from "../src";

const PHONE = "+15550100";
const HTML = new TextEncoder().encode("<script>alert(1)</script>");
const reply = { channel: "chat", body: textToDocument("Try again") };

/** Nobody knows who has this phone. */
const unknown: InboundIncident = {
  process: "returns",
  subject: { key: `phone:${PHONE}`, origin: "app", phone: PHONE },
};
/** The app says who writes. */
const known = (person: string, extra: Partial<InboundIncident> = {}): InboundIncident => ({
  process: "returns",
  subject: {
    key: `user:${person}`,
    person,
    name: `Person ${person}`,
    email: `${person}@x.example`,
  },
  identified: true,
  ...extra,
});

describe.each(databases("support_chat_test"))("a chat message on %s", (_kind, connect) => {
  const start = async (extra: Partial<SupportOptions> = {}) => {
    const { db, limit } = breakable(await connect());
    const sent: string[] = [];
    const chat = chatChannel({
      id: "chat",
      label: "Chat",
      send: ({ to, text }) => {
        sent.push(`${to}: ${text}`);
        return Promise.resolve({ status: "sent", id: `answer-${String(sent.length)}` });
      },
    });
    const support = { channels: [emailChannel(), chat], files: getFiles, ...extra };
    const app = await setup({ db, support });
    let count = 0;
    const write = (input: Partial<InboundMessage> = {}) => {
      count += 1;
      const id = `m${String(count)}`;
      return receiveMessage(app.qb, {
        channel: "chat",
        id,
        from: PHONE,
        text: "It fails",
        incident: unknown,
        ...input,
      });
    };
    /** Without a case to open. */
    const goOn = (input: Partial<InboundMessage> = {}) => write({ ...input, incident: undefined });
    const received = async () =>
      (await eventsIn(app.qb))
        .filter(({ type }) => type === "received")
        .toSorted((a, b) => a.id.localeCompare(b.id));
    const takers = async () => {
      const numbers = new Map((await incidentsIn(app.qb)).map(({ id, number }) => [id, number]));
      return (await received()).map(({ incident }) => numbers.get(incident));
    };
    const change = (id: string, fields: object) => app.qb.update(INCIDENTS, id, fields, system);
    /** Resolved by someone who read the last message. */
    const close = (id: string) =>
      closeIncident(app.qb, id, "Done", actor, new Date().toISOString());
    return { ...app, limit, sent, write, goOn, received, takers, change, close };
  };

  it("opens a case that nobody attends yet, once for each message", async () => {
    const { qb, write, received } = await start();
    const message = {
      id: "one",
      text: "  I got: No connection\u0000\nVersion 2.0  ",
      at: ago(minutes(1)),
      incident: {
        ...unknown,
        facts: { platform: "ios", other: "not a fact" },
        data: { receipt: { value: "No connection" } },
      },
    };
    expect([await write(message), await write(message)]).toEqual(["saved", "repeated"]);
    const incident = await onlyIncident(qb);
    expect(incident).toMatchObject({
      process: "returns",
      status: "new",
      origin: "app",
      person: null,
      phone: PHONE,
      summary: "I got: No connection",
      facts: { platform: "ios" },
      data: { receipt: { value: "No connection", source: "system" } },
      assignee: null,
    });
    expect(Object.keys(incident.deadlines).toSorted((a, b) => a.localeCompare(b))).toEqual([
      "response",
      "solution",
    ]);
    const [event] = await received();
    expect(event).toMatchObject({
      actor: "customer",
      body: "I got: No connection\nVersion 2.0",
      at: message.at.toISOString(),
      data: { channel: "chat", subject: "", address: PHONE, files: [] },
    });
    expect(event?.data).not.toHaveProperty("from");
    const detail = await readIncident(qb, incident.id, ana);
    expect(detail.events.map(({ type }) => type)).toEqual(["opened", "received"]);
    expect(detail.cause.unclassified).toBe(true);
    const [card] = (await readBoard(qb)).incidents;
    expect(card?.deadline?.kind).toBe("response");
    expect(card?.wroteAt).toBeTruthy();
  });

  it("goes on with the case that talks with the phone, and insisting does not delay the answer", async () => {
    const { qb, write, goOn, takers } = await start();
    await write();
    const { deadlines } = await onlyIncident(qb);
    expect(await goOn({ text: "Hello?" })).toBe("saved");
    expect(await write({ text: "Are you there?" })).toBe("saved");
    const now = await onlyIncident(qb);
    expect(now.status).toBe("new");
    expect(now.deadlines.response?.dueAt).toBe(deadlines.response?.dueAt);
    expect(await takers()).toEqual([1, 1, 1]);
  });

  it("keeps a late answer late when the person insists", async () => {
    const { qb, write, goOn } = await start();
    await write();
    const { response } = (await onlyIncident(qb)).deadlines;
    await runSupport(qb, new Date(response?.dueAt ?? ""));
    expect(await goOn({ text: "Hello?" })).toBe("saved");
    const { dueAt, missedAt } = (await onlyIncident(qb)).deadlines.response ?? {};
    expect([dueAt, missedAt]).toEqual([response?.dueAt, response?.dueAt]);
  });

  it("does not take a message of a phone that support does not talk with", async () => {
    const { qb, goOn, write, stored } = await start();
    const files = [{ name: "photo.png", bytes: PNG }];
    expect(await goOn({ files })).toBeNull();
    expect([stored.objects.size, await incidentsIn(qb)]).toEqual([0, []]);
    await write();
    expect(await goOn({ from: "+15550199" })).toBeNull();
    // Part of the number of another person.
    expect(await goOn({ from: PHONE.slice(0, -1) })).toBeNull();
  });

  it("goes to the case the person has open, which says that the phone is another one", async () => {
    const { qb, shop, write, received } = await start();
    shop.person("u1", { phone: "555-0199" });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const subject = { key: "user:u1", person: "u1" };
    await write({ incident: { process: "returns", subject, facts: { platform: "web" } } });
    expect(await onlyIncident(qb)).toMatchObject({
      process: "orders",
      status: "new",
      phone: "555-0199",
      facts: { platform: "web", city: "Springfield" },
    });
    expect((await received())[0]?.data).toMatchObject({ address: PHONE, from: PHONE });
  });

  it("does not say that a phone without its country code is another one", async () => {
    const { qb, shop, write, received } = await start();
    shop.person("u1", { phone: "(555) 0100" });
    shop.order("u1", "rejected");
    await runSupport(qb);
    await write({ incident: known("u1") });
    expect((await received())[0]?.data).not.toHaveProperty("from");
  });

  it("gives the case of an unknown phone to the person that a message names", async () => {
    const { qb, write, takers } = await start();
    await write();
    await write({ incident: known("u1") });
    expect(await onlyIncident(qb)).toMatchObject({
      person: "u1",
      subject: "user:u1",
      name: "Person u1",
      email: "u1@x.example",
      phone: PHONE,
    });
    // The phone of a family: each account has its case, and an answer goes to the last one.
    await write({ incident: known("u2") });
    await write({ text: "Thanks" });
    expect(await takers()).toEqual([1, 1, 2, 2]);
    const data = { receipt: { value: "of u1" } };
    await write({ incident: { ...known("u1", { data }), identified: false } });
    expect(await takers()).toEqual([1, 1, 2, 2, 2]);
    expect((await incidentsIn(qb)).map((incident) => incident.data)).toEqual([{}, {}]);
  });

  it("does not mix the case of an unknown phone with the same one of the person", async () => {
    const { write, takers } = await start();
    await write({ from: "+15550199", incident: known("u1") });
    await write();
    await write({ incident: known("u1") });
    expect(await takers()).toEqual([1, 2, 1]);
  });

  it("opens a resolved case again for a week, and the app starts another one", async () => {
    const { qb, write, goOn, takers, change, close } = await start();
    await write();
    const { id } = await onlyIncident(qb);
    await close(id);
    await goOn({ text: "It fails again" });
    expect(await onlyIncident(qb)).toMatchObject({ status: "in_progress", reopened: 1 });
    await close(id);
    await write({ incident: known("u1") });
    expect(await takers()).toEqual([1, 1, 2]);
    for (const { id: each } of await incidentsIn(qb)) {
      if (each !== id) await close(each);
      await change(each, { resolvedAt: ago(days(8)).toISOString() });
    }
    expect(await goOn()).toBeNull();
    expect(await write()).toBe("saved");
    expect(await takers()).toEqual([1, 1, 2, 3]);
  });

  it("keeps one case when two messages arrive at the same time", async () => {
    const { qb, write, received } = await start();
    await Promise.all([write({ text: "Hello" }), write({ text: "It fails" })]);
    const { id } = await onlyIncident(qb);
    expect((await received()).map(({ incident }) => incident)).toEqual([id, id]);
  });

  it("keeps photos and voice notes, and deletes the ones of a message that is not saved", async () => {
    const { qb, write, received, stored } = await start();
    const sound = Uint8Array.from(Buffer.from("OggS".padEnd(16)));
    const files = [
      { name: "photo.png", bytes: PNG },
      { name: "voice/note.ogg", bytes: sound },
      { name: "page.html", bytes: HTML },
    ];
    const incident = { ...unknown, process: "other" };
    await expect(write({ files, incident })).rejects.toThrow('No process "other"');
    expect(stored.objects.size).toBe(0);
    await write({ id: "one", text: "", files });
    await write({ id: "one", text: "", files });
    const [event, ...others] = await received();
    expect(others).toEqual([]);
    expect(event).toMatchObject({
      body: null,
      data: {
        files: [
          { name: "photo.png", file: expect.any(String) as string },
          { name: "note.ogg", file: expect.any(String) as string },
          { name: "page.html", size: HTML.byteLength },
        ],
      },
    });
    expect(stored.objects.size).toBe(2);
    expect((await onlyIncident(qb)).summary).toBe("photo.png");
    expect(await eraseSubject(qb, `phone:${PHONE}`)).toBe(1);
    expect(stored.objects.size).toBe(0);
    await write();
    expect((await incidentsIn(qb)).map(({ status }) => status)).toEqual(["resolved", "new"]);
  });

  it("can be answered for a day after the last message, in every case of the person", async () => {
    const { qb, shop, sent, write, goOn } = await start();
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    const chat = async () =>
      (await readIncident(qb, id, ana)).channels.find((channel) => channel.id === "chat");
    const answer = (key: string) => sendReply(qb, id, reply, key, actor);
    expect(await chat()).toMatchObject({
      address: null,
      until: null,
      reason: { en: /only they/i },
    });
    await expect(answer("one")).rejects.toMatchObject({ reason: "no_recipient" });
    await write({ at: ago(hours(25)), incident: known("u1") });
    expect((await chat())?.reason).toMatchObject({ en: /more than 24 hours old/ });
    const at = ago(hours(2));
    await goOn({ at });
    expect(await chat()).toMatchObject({
      address: PHONE,
      reason: null,
      until: new Date(at.getTime() + hours(24)).toISOString(),
    });
    await answer("two");
    expect(sent).toEqual([`${PHONE}: Try again`]);
    expect((await readIncident(qb, id, ana)).status).toBe("waiting");
  });

  it("goes to the case that wrote to the phone last", async () => {
    const { qb, shop, write, goOn, takers } = await start();
    await write({ incident: known("u1") });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const second = (await incidentsIn(qb)).find(({ process }) => process === "orders");
    await sendReply(qb, second?.id ?? "", reply, "one", actor);
    await goOn();
    expect(await takers()).toEqual([1, 2]);
    expect((await incidentsIn(qb)).map(({ status }) => status)).toEqual(["new", "in_progress"]);
  });

  it("says that an answer did not arrive, and the person waits as before", async () => {
    const { qb, write } = await start();
    const report = (id: string) =>
      reportUndelivered(qb, { channel: "chat", id, error: "Too late" });
    await write();
    const { id, deadlines } = await onlyIncident(qb);
    await sendReply(qb, id, reply, "one", actor);
    expect(await report("answer-0")).toBe(false);
    expect([await report("answer-1"), await report("answer-1")]).toEqual([true, false]);
    const failed = await onlyIncident(qb);
    expect(failed).toMatchObject({ status: "in_progress", undelivered: "chat" });
    expect(failed.deadlines).toEqual(deadlines);
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      actorName: "Ana",
      body: "Try again",
      data: { channel: "chat", error: "Too late" },
    });
    expect((await actionsIn(qb))[0]).toMatchObject({ state: "failed", error: "Too late" });
    expect((await readIncident(qb, id, ana)).failed).toMatchObject({ error: "Too late" });
  });

  it.each([
    ["answer-1", "answer-2"],
    ["answer-2", "answer-1"],
  ])("asks again for an answer when none of two arrived: %s, then %s", async (...ids) => {
    const { qb, write } = await start();
    await write();
    const { id, deadlines } = await onlyIncident(qb);
    await sendReply(qb, id, reply, "one", actor);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await sendReply(qb, id, reply, "two", actor);
    for (const each of ids) {
      await reportUndelivered(qb, { channel: "chat", id: each, error: "Too late" });
    }
    expect(await onlyIncident(qb)).toMatchObject({ status: "in_progress", undelivered: "chat" });
    expect((await onlyIncident(qb)).deadlines).toEqual(deadlines);
  });

  it("does not ask again for an answer when a later one arrived, or the case is closed", async () => {
    const { qb, write, close } = await start();
    const report = (id: string) =>
      reportUndelivered(qb, { channel: "chat", id, error: "Too late" });
    await write();
    const { id } = await onlyIncident(qb);
    await sendReply(qb, id, reply, "one", actor);
    await sendReply(qb, id, reply, "two", actor);
    await report("answer-1");
    expect(await onlyIncident(qb)).toMatchObject({ status: "waiting", undelivered: null });
    await close(id);
    await report("answer-2");
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", undelivered: "chat" });
    expect((await typesIn(qb)).filter((type) => type === "send_failed")).toHaveLength(2);
  });

  it("is saved whole or not at all when the database stops", async () => {
    const { qb, limit, write, received } = await start();
    await write();
    const files = [{ name: "photo.png", bytes: PNG }];
    for (const left of [0, 1, 2]) {
      limit.left = left;
      await expect(write({ id: "one", files })).rejects.toThrow("The database is down");
      limit.left = Infinity;
      expect(await received()).toHaveLength(1);
    }
    expect(await write({ id: "one", files })).toBe("saved");
    expect((await onlyIncident(qb)).revision).toBe(2);
  });

  it("takes only messages of a channel of text, and never from the future", async () => {
    const { qb, write, received } = await start();
    await expect(write({ channel: "email" })).rejects.toThrow("No channel of text");
    await expect(write({ channel: "other" })).rejects.toThrow("No channel of text");
    await write({ at: new Date(Date.now() + hours(1)), text: "x".repeat(40_000) });
    const [event] = await received();
    expect(Date.parse(event?.at ?? "")).toBeLessThanOrEqual(Date.now());
    expect(event?.data.cut).toBe(true);
    const subject = { key: "phone:+15550199" };
    await write({ from: "+15550199", incident: { ...unknown, subject, summary: "y".repeat(200) } });
    const summaries = (await incidentsIn(qb)).map(({ summary }) => summary);
    expect(summaries).toEqual(["x", "y"].map((letter) => `${letter.repeat(140)}…`));
  });

  it("goes back to attended when the person answers a case that waits", async () => {
    const { qb, write, goOn } = await start();
    await write();
    const { id } = await onlyIncident(qb);
    await setStatus(qb, id, "waiting", actor, new Date().toISOString());
    await goOn();
    expect((await onlyIncident(qb)).status).toBe("in_progress");
  });
});
