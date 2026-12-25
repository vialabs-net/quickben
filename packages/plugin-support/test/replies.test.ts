import { describe, expect, it } from "vitest";

import {
  closeIncident,
  previewReply,
  readIncident,
  runSupport,
  sendGroupReply,
  sendReply,
  sendTest,
  setContact,
  textToDocument,
} from "../src";
import { clearDraft, saveDraft } from "../src/replies";

import { actionsIn, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, breakable, refusing, second, sentTo, setup, withIncident } from "./setup";

import type { SetupOptions } from "./setup";
import type { EmailAdapter } from "@quickben/core";
import type { Block, MessageDocument } from "@quickben/plugin-templates/email";

const body = textToDocument("Hi {{name}}, about your {{step}}");
const message = { channel: "email", subject: "Your {{step}}", body };

const typed: Block = { type: "paragraph", content: [{ type: "text", text: "Hi {{name}}" }] };
const withBlock = (block: Block): MessageDocument => ({ type: "doc", content: [block] });

describe("a reply", () => {
  it("leaves once, meets the first deadline and waits for the person", async () => {
    const { qb, id, outbox } = await withIncident();
    const reply = { ...message, requests: ["receipt"] };
    await saveDraft(qb, id, { channel: "email", subject: "Half", body }, actor);
    const sent = await sendReply(qb, id, reply, "request-1", actor);
    expect(await sendReply(qb, id, reply, "request-1", actor)).toMatchObject({ id: sent.id });
    expect(outbox.messages).toHaveLength(1);
    expect(outbox.messages[0]).toMatchObject({
      subject: "Your Payment",
      to: [{ address: "u1@example.com" }],
      idempotencyKey: `support-${sent.id}`,
    });
    expect(outbox.messages[0]?.text).toContain("Hi Person, about your Payment");
    const incident = await onlyIncident(qb);
    expect(incident).toMatchObject({
      status: "waiting",
      assignee: "ana",
      data: { receipt: { requestedAt: expect.any(String) as string } },
    });
    expect(incident.deadlines.firstResponse?.metAt).toBeDefined();
    expect(incident.deadlines.review?.dueAt).toBeDefined();
    const detail = await readIncident(qb, id, actor);
    expect(detail.draft).toBeNull();
    expect(detail.events.at(-1)).toMatchObject({
      type: "sent",
      actorName: "Ana",
      data: { channel: "email", subject: "Your Payment" },
    });
    expect(detail.events.map(({ type }) => type)).not.toContain("sending");
  });

  it("does not count when the provider refuses it", async () => {
    const { qb, id } = await withIncident({ email: refusing("u1@example.com").email });
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "failed",
      error: "The mailbox does not exist",
    });
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", assignee: null });
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      data: { bounced: true },
    });
  });

  it("that did not arrive leaves with the address support corrects", async () => {
    const { email, outbox } = refusing("u1@example.com");
    const { qb, id, shop } = await withIncident({ email });
    await sendReply(qb, id, { ...message, requests: ["receipt"] }, "request-1", actor);
    expect(await readIncident(qb, id, actor)).toMatchObject({
      undelivered: "email",
      failed: { subject: message.subject, body, requests: ["receipt"], bounced: true },
    });
    await expect(setContact(qb, id, { email: "nope" }, actor)).rejects.toThrow();
    await setContact(qb, id, { email: "New@Example.com" }, actor);
    shop.person("u1", { name: "Another name" });
    await runSupport(qb);
    await sendReply(qb, id, message, "request-2", actor);
    expect(sentTo(outbox)).toEqual(["new@example.com"]);
    expect(await readIncident(qb, id, actor)).toMatchObject({
      name: "Another name",
      undelivered: null,
      failed: null,
    });
  });

  it("can be tested without writing to the person", async () => {
    const { qb, id, outbox } = await withIncident();
    const sent = await sendTest(qb, id, message, { ...actor, to: "ana@shop.example" });
    expect(sent.status).toBe("sent");
    expect(outbox.messages[0]).toMatchObject({
      to: [{ address: "ana@shop.example" }],
      subject: "Your Payment",
    });
    expect(await actionsIn(qb)).toHaveLength(0);
    expect(await onlyIncident(qb)).toMatchObject({ status: "new" });
    const text = { ...message, channel: "sms" };
    await expect(sendTest(qb, id, text, { ...actor, to: "x@y.zz" })).rejects.toThrow();
  });

  it("is never sent again when nobody knows whether it left", async () => {
    let calls = 0;
    const email: EmailAdapter = {
      name: "broken",
      send: () => {
        calls += 1;
        return Promise.reject(new Error("The connection was lost"));
      },
    };
    const { qb, id } = await withIncident({ email });
    const send = () => sendReply(qb, id, message, "request-1", actor);
    for (let index = 0; index < 2; index += 1) {
      expect(await send()).toMatchObject({ state: "failed", content: { unknown: true } });
    }
    expect(calls).toBe(1);
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      data: { unknown: true },
    });
    expect(await readIncident(qb, id, actor)).toMatchObject({
      status: "new",
      undelivered: null,
      failed: { unknown: true, error: null },
    });
  });

  it("is settled by a later run when its outcome could not be saved", async () => {
    const { db, limit } = breakable();
    const { qb, id, outbox } = await withIncident({ db });
    limit.left = 1;
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "sending",
    });
    limit.left = Infinity;
    expect((await readIncident(qb, id, actor)).failed).toMatchObject({ unknown: true });
    await expect(closeIncident(qb, id, "Done", actor)).rejects.toMatchObject({ reason: "sending" });
    const later = new Date(Date.now() + 16 * 60_000);
    expect(await runSupport(qb, later)).toMatchObject({ staleActions: 1 });
    expect(await actionsIn(qb)).toMatchObject([{ state: "failed", content: { unknown: true } }]);
    expect(outbox.messages).toHaveLength(1);
  });

  it("is refused when its request already has another text", async () => {
    const { qb, id, outbox } = await withIncident();
    await sendReply(qb, id, message, "request-1", actor);
    const other = { ...message, body: textToDocument("Another text") };
    await expect(sendReply(qb, id, other, "request-1", actor)).rejects.toMatchObject({
      reason: "request_changed",
      status: 409,
    });
    expect(outbox.messages).toHaveLength(1);
  });

  it("keeps its case open until it leaves", async () => {
    let arrive = (): void => undefined;
    const leaving = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const email: EmailAdapter = {
      name: "slow",
      send: async () => {
        await leaving;
        return { status: "sent", provider: "slow", id: "1" };
      },
    };
    const { qb, id, shop } = await withIncident({ email });
    const sent = sendReply(qb, id, message, "request-1", actor);
    await expect.poll(async () => (await actionsIn(qb)).length).toBe(1);
    await expect(closeIncident(qb, id, "Done", second)).rejects.toMatchObject({
      reason: "sending",
    });
    shop.orders[0]!.status = "shipped";
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ status: "new" });
    arrive();
    await sent;
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", reopened: 0 });
  });

  it("goes through the channels of the app, in plain text", async () => {
    const { qb, shop } = await setup();
    shop.person("u1", { phone: "+15550100" });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    await sendReply(qb, id, { channel: "sms", body }, "request-1", actor);
    expect(shop.texts).toEqual([{ to: "+15550100", text: "Hi Person, about your Payment" }]);
  });

  it.each([
    ["empty_message", { ...message, body: textToDocument("") }],
    ["no_subject", { ...message, subject: " " }],
    ["no_recipient", { channel: "sms", body }],
    ["incomplete", { ...message, body: textToDocument("Your receipt {{receipt}}") }],
    ["loose_variable", { ...message, subject: "Hi {{first name}}" }],
    ["loose_variable", { ...message, body: withBlock(typed) }],
    [
      "loose_variable",
      {
        ...message,
        body: withBlock({
          type: "button",
          attrs: { label: "{{name}}", href: "https://example.com" },
        }),
      },
    ],
  ])("is refused with %s", async (reason, reply) => {
    const { qb, id } = await withIncident();
    await expect(sendReply(qb, id, reply, "request-1", actor)).rejects.toMatchObject({ reason });
    expect(await actionsIn(qb)).toEqual([]);
  });

  it("opens a closed case again, unless it does not arrive", async () => {
    const { email, refused } = refusing("u1@example.com");
    const { qb, id } = await withIncident({ email });
    await closeIncident(qb, id, "Done", actor);
    await sendReply(qb, id, message, "request-1", actor);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", undelivered: "email" });
    refused.clear();
    await sendReply(qb, id, message, "request-2", actor);
    expect(await onlyIncident(qb)).toMatchObject({ status: "waiting", reopened: 1 });
    expect((await typesIn(qb)).slice(-2)).toEqual(["reopened", "sent"]);
  });

  it("is refused for an unknown channel and unknown data", async () => {
    const { qb, id } = await withIncident();
    const send = (reply: object) => sendReply(qb, id, { ...message, ...reply }, "request-1", actor);
    await expect(send({ channel: "pigeon" })).rejects.toThrow();
    await expect(send({ requests: ["nope"] })).rejects.toThrow();
  });
});

describe("a message to a group", () => {
  async function group(input?: SetupOptions) {
    const app = await setup(input);
    const { shop, qb } = app;
    shop.person("u2", { email: "U1@example.com" });
    shop.person("u3", { email: null });
    for (const user of ["u1", "u2", "u3", "u4", "u5"]) shop.order(user, "rejected");
    await runSupport(qb);
    const incidents = await incidentsIn(qb);
    const last = incidents.find(({ person }) => person === "u5");
    await closeIncident(qb, last!.id, "Done", actor);
    return { ...app, ids: incidents.map(({ id }) => id) };
  }

  it("goes once to each address, after confirming how many", async () => {
    const { qb, ids, outbox } = await group();
    const preview = await previewReply(qb, ids, message);
    expect(preview.recipients).toHaveLength(2);
    expect(preview.excluded).toHaveLength(3);
    expect(new Set(preview.excluded.map(({ reason }) => reason))).toEqual(
      new Set(["repeated", "resolved", "unreachable"]),
    );
    expect(preview.sample).toMatchObject({ subject: "Your Payment" });
    expect(outbox.messages).toHaveLength(0);

    const send = (confirmedRecipients: number) =>
      sendGroupReply(qb, ids, { ...message, batch: "batch-001", confirmedRecipients }, actor);
    await expect(send(5)).rejects.toMatchObject({
      reason: "recipients_changed",
      details: { recipients: 2 },
    });
    expect(outbox.messages).toHaveLength(0);
    const states = ({ people }: { people: { state: string }[] }) =>
      people.map(({ state }) => state).toSorted((a, b) => a.localeCompare(b));
    const all = ["left_out", "left_out", "left_out", "sent", "sent"];
    expect(states(await send(2))).toEqual(all);
    // The incidents wait now, and the batch is still the same.
    expect(states(await send(2))).toEqual(all);
    expect(outbox.messages).toHaveLength(2);
    const fewer = { ...message, batch: "batch-001", confirmedRecipients: 1 };
    await expect(sendGroupReply(qb, ids.slice(1), fewer, actor)).rejects.toMatchObject({
      reason: "request_changed",
    });
  });

  it("does not go to who got it solved after the count", async () => {
    const outbox: string[] = [];
    let solve: (() => Promise<void>) | null = null;
    const email: EmailAdapter = {
      name: "slow",
      send: async ({ to }) => {
        outbox.push(String(to));
        await solve?.();
        solve = null;
        return { status: "sent", provider: "slow", id: "1" };
      },
    };
    const { qb, shop } = await setup({ email });
    for (let index = 0; index < 6; index += 1) shop.order(`u${String(index)}`, "rejected");
    await runSupport(qb);
    const incidents = await incidentsIn(qb);
    const last = incidents.at(-1)!;
    solve = () => closeIncident(qb, last.id, "Done", second);
    const ids = incidents.map(({ id }) => id);
    const group = { ...message, batch: "batch-001", confirmedRecipients: 6 };
    const { people } = await sendGroupReply(qb, ids, group, actor);
    expect(outbox).toHaveLength(5);
    expect(people.find(({ incident }) => incident === last.id)?.state).toBe("left_out");
    expect((await incidentsIn(qb)).at(-1)).toMatchObject({ status: "resolved", reopened: 0 });
  });

  it("has a limit and needs a channel for groups", async () => {
    const { qb, ids } = await group();
    const options = { ...message, batch: "batch-001", confirmedRecipients: 2 };
    const many = Array.from({ length: 201 }, String);
    await expect(sendGroupReply(qb, many, options, actor)).rejects.toMatchObject({
      reason: "too_many",
      details: { limit: 200 },
    });
    await expect(
      sendGroupReply(qb, ids, { ...options, channel: "sms" }, actor),
    ).rejects.toMatchObject({ reason: "no_group" });
  });

  it("does not wait for a variable that has another text", async () => {
    const receipt = { label: "Receipt", value: () => null, fallback: "your receipt" };
    const { qb, ids } = await group({ support: { variables: { receipt } } });
    const reply = { ...message, subject: "Hi", body: textToDocument("Send {{receipt}}") };
    const { recipients, sample } = await previewReply(qb, ids, reply);
    expect(recipients).toHaveLength(2);
    expect(sample?.text).toContain("Send your receipt");
  });

  it("can write again only to those it could not reach", async () => {
    const { email, outbox, refused } = refusing("u4@example.com", true);
    const { qb, ids } = await group({ email });
    const first = { ...message, batch: "batch-001", confirmedRecipients: 2 };
    const { people } = await sendGroupReply(qb, ids, first, actor);
    refused.clear();
    const retry = { ...message, batch: "batch-002", confirmedRecipients: 1 };
    const left = people.flatMap(({ incident, state }) => (state === "failed" ? [incident] : []));
    expect(await sendGroupReply(qb, left, retry, actor)).toMatchObject({
      people: [{ state: "sent" }],
    });
    expect(sentTo(outbox)).toEqual(["u1@example.com", "u4@example.com"]);
  });
});

describe("a draft", () => {
  it("is kept for each person of support until it is sent or discarded", async () => {
    const { qb, id } = await withIncident();
    const first = { channel: "email", subject: "One", body };
    await Promise.all([saveDraft(qb, id, first, actor), saveDraft(qb, id, first, actor)]);
    await saveDraft(qb, id, { channel: "note", body: textToDocument("Mine") }, second);
    await saveDraft(qb, id, { ...first, subject: "Two" }, actor);
    expect((await readIncident(qb, id, actor)).draft).toMatchObject({ subject: "Two", body });
    expect((await readIncident(qb, id, second)).draft).toMatchObject({ channel: "note" });
    await clearDraft(qb, id, "ana");
    await clearDraft(qb, id, "ana");
    expect((await readIncident(qb, id, actor)).draft).toBeNull();
    expect(await actionsIn(qb)).toHaveLength(1);
    expect(await typesIn(qb)).toEqual(["past", "opened"]);
  });
});
