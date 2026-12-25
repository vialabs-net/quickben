import { memoryEmail } from "@quickben/core";
import { describe, expect, it } from "vitest";

import {
  closeIncident,
  previewReply,
  readBoard,
  readIncident,
  runSupport,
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
    const email: EmailAdapter = {
      name: "refusing",
      send: () =>
        Promise.resolve({
          status: "failed",
          provider: "refusing",
          retryable: false,
          detail: "Mailbox closed",
        }),
    };
    const { qb, id } = await withIncident({ email });
    expect(await sendReply(qb, id, message, "request-1", actor)).toMatchObject({
      state: "failed",
      error: "Mailbox closed",
    });
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", assignee: null });
    expect((await eventsIn(qb)).at(-1)).toMatchObject({
      type: "send_failed",
      data: { error: "Mailbox closed" },
    });
  });

  it("that did not arrive can be corrected and sent again", async () => {
    const outbox = memoryEmail({ from: "Acme <support@example.com>" });
    const email: EmailAdapter = {
      name: "strict",
      send: (mail) =>
        mail.to === "u1@example.com"
          ? Promise.resolve({
              status: "failed",
              provider: "strict",
              retryable: false,
              detail: "Unknown address",
            })
          : outbox.send(mail),
    };
    const { qb, id, shop } = await withIncident({ email });
    await sendReply(qb, id, { ...message, requests: ["receipt"] }, "request-1", actor);
    expect((await readBoard(qb)).incidents[0]).toMatchObject({ undelivered: true });
    const { failed } = await readIncident(qb, id, actor);
    expect(failed).toEqual({
      channel: "email",
      subject: message.subject,
      body,
      reply: null,
      requests: ["receipt"],
      recipient: "u1@example.com",
      error: "Unknown address",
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
    expect(outbox.messages[0]?.to).toMatchObject([{ address: "new@example.com" }]);
    expect(await readIncident(qb, id, actor)).toMatchObject({ undelivered: false, failed: null });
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
  ])("is refused with %s", async (reason, reply) => {
    const { qb, id } = await withIncident();
    await expect(sendReply(qb, id, reply, "request-1", actor)).rejects.toMatchObject({ reason });
    expect(await actionsIn(qb)).toEqual([]);
  });

  it("is refused for a closed incident, an unknown channel and unknown data", async () => {
    const { qb, id } = await withIncident();
    const send = (reply: object) => sendReply(qb, id, { ...message, ...reply }, "request-1", actor);
    await expect(send({ channel: "pigeon" })).rejects.toThrow();
    await expect(send({ requests: ["nope"] })).rejects.toThrow();
    await closeIncident(qb, id, "Done", actor);
    await expect(send({})).rejects.toMatchObject({ reason: "resolved" });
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
    const { qb, ids } = await group({ support: { groupLimit: 3 } });
    const options = { ...message, batch: "batch-001", confirmedRecipients: 2 };
    await expect(sendGroupReply(qb, ids, options, actor)).rejects.toMatchObject({
      reason: "too_many",
    });
    await expect(
      sendGroupReply(qb, ids, { ...options, channel: "sms" }, actor),
    ).rejects.toMatchObject({ reason: "no_group" });
  });

  it("tells which ones failed", async () => {
    const outbox = memoryEmail({ from: "a@example.com" });
    const email: EmailAdapter = {
      name: "half",
      send: (mail) =>
        JSON.stringify(mail.to).includes("u4")
          ? Promise.resolve({ status: "failed", provider: "half", retryable: true, detail: "Full" })
          : outbox.send(mail),
    };
    const { qb, ids } = await group({ email });
    const options = { ...message, batch: "batch-001", confirmedRecipients: 2 };
    expect(await sendGroupReply(qb, ids, options, actor)).toMatchObject({
      sent: 1,
      failed: [{ error: "Full" }],
    });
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
