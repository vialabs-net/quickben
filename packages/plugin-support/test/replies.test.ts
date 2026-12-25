import { memoryEmail } from "@quickben/core";
import { describe, expect, it } from "vitest";

import {
  closeIncident,
  previewReply,
  readBoard,
  readIncident,
  runSupport,
  saveDatum,
  sendGroupReply,
  sendReply,
  sendTest,
  setContact,
  textToDocument,
} from "../src";
import { ACTIONS } from "../src/collections";
import { clearDraft, saveDraft } from "../src/replies";
import { system } from "../src/store";

import { actionsIn, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, second, setup } from "./setup";

import type { SetupOptions } from "./setup";
import type { EmailAdapter } from "@quickben/core";

const body = textToDocument("Hi {{name}}, about your {{step}}");
const message = { channel: "email", subject: "Your {{step}}", body };

/** Refuses some addresses. Tests change the list. */
function mailbox(refused: string[], retryable = false) {
  const outbox = memoryEmail({ from: "Acme <support@example.com>" });
  const email: EmailAdapter = {
    name: "strict",
    send: (mail) =>
      refused.some((address) => address === mail.to)
        ? Promise.resolve({ status: "failed", provider: "strict", retryable, detail: "Refused" })
        : outbox.send(mail),
  };
  return {
    email,
    sent: () => outbox.messages.flatMap(({ to }) => to.map(({ address }) => address)),
  };
}

async function withIncident(input?: SetupOptions) {
  const app = await setup(input);
  app.shop.order("u1", "rejected");
  await runSupport(app.qb);
  const { id } = await onlyIncident(app.qb);
  return { ...app, id };
}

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
    const { qb, id } = await withIncident({ email: mailbox(["u1@example.com"]).email });
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "failed",
      error: "Refused",
    });
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", assignee: null });
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      data: { error: "Refused", bounced: true },
    });
  });

  it("that did not arrive can be corrected and sent again", async () => {
    const { email, sent } = mailbox(["u1@example.com"]);
    const { qb, id, shop } = await withIncident({ email });
    await sendReply(qb, id, { ...message, requests: ["receipt"] }, "request-1", actor);
    expect((await readBoard(qb)).incidents[0]).toMatchObject({ undelivered: "email" });
    const { failed } = await readIncident(qb, id, actor);
    expect(failed).toEqual({
      channel: "email",
      subject: message.subject,
      body,
      reply: null,
      requests: ["receipt"],
      recipient: "u1@example.com",
      error: "Refused",
      bounced: true,
    });
    await expect(setContact(qb, id, { email: "nope" }, actor)).rejects.toThrow();
    await setContact(qb, id, { email: "New@Example.com" }, actor);
    shop.person("u1", { name: "Another name" });
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({
      name: "Another name",
      email: "new@example.com",
    });
    await sendReply(qb, id, { ...message, subject: failed!.subject }, "request-2", actor);
    expect(sent()).toEqual(["new@example.com"]);
    expect(await readIncident(qb, id, actor)).toMatchObject({ undelivered: null, failed: null });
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
    await expect(sendReply(qb, id, message, "request-1", actor)).rejects.toThrow("connection");
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "sending",
    });
    await runSupport(qb, new Date(Date.now() + 16 * 60_000));
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "failed",
    });
    expect(calls).toBe(1);
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      data: { unknown: true },
    });
  });

  it("expires when it was approved and did not leave in time", async () => {
    const { qb, id, outbox } = await withIncident();
    const { id: action } = await sendReply(qb, id, message, "request-1", actor);
    await qb.update(
      ACTIONS,
      action,
      { state: "approved", expiresAt: new Date(Date.now() - 1000).toISOString() },
      system,
    );
    await runSupport(qb);
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "expired",
    });
    expect(outbox.messages).toHaveLength(1);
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
  ])("is refused with %s", async (reason, reply) => {
    const { qb, id } = await withIncident();
    await expect(sendReply(qb, id, reply, "request-1", actor)).rejects.toMatchObject({ reason });
    expect(await actionsIn(qb)).toEqual([]);
  });

  it("opens a closed case again, unless it does not arrive", async () => {
    const refused = ["u1@example.com"];
    const { email } = mailbox(refused);
    const { qb, id } = await withIncident({ email });
    await closeIncident(qb, id, "Done", actor);
    await sendReply(qb, id, message, "request-1", actor);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", undelivered: "email" });
    refused.pop();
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
    expect(await send(2)).toEqual({ batch: "batch-001", sent: 2, failed: [], pending: 0 });
    // The incidents wait now, and the batch is still the same.
    expect(await send(2)).toMatchObject({ sent: 2 });
    expect(outbox.messages).toHaveLength(2);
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

  it("leaves out who has no value for a variable, until someone writes it", async () => {
    const { qb, ids } = await group();
    const reply = { ...message, body: textToDocument("Your receipt is {{receipt}}") };
    const before = await previewReply(qb, ids, reply);
    expect(before.recipients).toEqual([]);
    expect(before.excluded).toContainEqual({
      id: ids[0],
      number: 1,
      name: "Person u1",
      reason: "incomplete",
      missing: ["receipt"],
    });
    await saveDatum(qb, ids[0]!, "receipt", "R-1", actor);
    const after = await previewReply(qb, ids, reply);
    expect(after.recipients).toMatchObject([{ id: ids[0] }]);
    expect(after.sample?.text).toContain("Your receipt is R-1");
  });

  it("does not wait for a variable that has another text", async () => {
    const receipt = { label: "Receipt", value: () => null, fallback: "your receipt" };
    const { qb, ids } = await group({ support: { variables: { receipt } } });
    const reply = { ...message, subject: "Hi", body: textToDocument("Send {{receipt}}") };
    const { recipients, sample } = await previewReply(qb, ids, reply);
    expect(recipients).toHaveLength(2);
    expect(sample?.text).toContain("Send your receipt");
  });

  it("leaves out an address that bounced, until someone corrects it", async () => {
    const { email, sent } = mailbox(["u4@example.com"]);
    const { qb, ids } = await group({ email });
    const send = (confirmedRecipients: number, batch: string) =>
      sendGroupReply(qb, ids, { ...message, batch, confirmedRecipients }, actor);
    const failed = [{ incident: ids[3], error: "Refused" }];
    expect(await send(2, "batch-001")).toMatchObject({ sent: 1, failed });
    const { recipients, excluded } = await previewReply(qb, ids, message);
    expect(recipients).toMatchObject([{ id: ids[0] }]);
    expect(excluded).toContainEqual(expect.objectContaining({ id: ids[3], reason: "bounced" }));
    await setContact(qb, ids[3]!, { email: "right@example.com" }, actor);
    const retry = { ...message, batch: "batch-002", confirmedRecipients: 1 };
    expect(await sendGroupReply(qb, [ids[3]!], retry, actor)).toMatchObject({ sent: 1 });
    expect(sent()).toEqual(["u1@example.com", "right@example.com"]);
  });

  it("can write again only to those it could not reach", async () => {
    const refused = ["u4@example.com"];
    const { email, sent } = mailbox(refused, true);
    const { qb, ids } = await group({ email });
    const first = { ...message, batch: "batch-001", confirmedRecipients: 2 };
    const { failed } = await sendGroupReply(qb, ids, first, actor);
    refused.pop();
    const retry = { ...message, batch: "batch-002", confirmedRecipients: 1 };
    const left = failed.map(({ incident }) => incident);
    expect(await sendGroupReply(qb, left, retry, actor)).toMatchObject({ sent: 1, failed: [] });
    expect(sent()).toEqual(["u1@example.com", "u4@example.com"]);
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
