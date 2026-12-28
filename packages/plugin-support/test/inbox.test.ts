/** What people send back, on every kind of database. */
import { memoryEmail } from "@quickben/core";
import { getFiles } from "@quickben/plugin-files";
import { describe, expect, it, vi } from "vitest";

import {
  assignIncident,
  closeIncident,
  confirmCause,
  createCause,
  createIncident,
  eraseSubject,
  mergeCauses,
  openAgain,
  previewReply,
  readBoard,
  readIncident,
  receiveEmail,
  runSupport,
  sendGroupReply,
  sendReply,
  sendTest,
  setSeverity,
  setStatus,
  textToDocument,
} from "../src";

import { databases } from "./databases";
import { mailTo } from "./mail";
import { causeByCode, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, breakable, heif, inbox, PNG, second, setup, TEAM, withIncident } from "./setup";

import type { SupportOptions } from "../src";
import type { MailInput } from "./mail";
import type { SetupOptions } from "./setup";
import type { EmailAdapter, InboundEmail, Quickben } from "@quickben/core";

const message = {
  channel: "email",
  subject: "Your order",
  body: textToDocument("Hi {{name}}"),
};
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ");
const HTML = new TextEncoder().encode("<script>alert(1)</script>");
const minutesOf = (from: string | undefined, to: string | undefined) =>
  Math.round((Date.parse(to ?? "") - Date.parse(from ?? "")) / 60_000);
const nowhere = `case-${"0".repeat(32)}@reply.example.com`;

type Input = Omit<MailInput, "to">;

describe.each(databases("support_inbox_test"))("an email from a person on %s", (kind, connect) => {
  /** A case that already wrote to the person, and `write` answers that message. */
  const start = async (options: SetupOptions = {}, extra: Partial<SupportOptions> = {}) => {
    const { db, limit } = breakable(await connect());
    const app = await withIncident({ ...options, db, support: { inbox, ...extra } });
    await sendReply(app.qb, app.id, message, "first", actor);
    const address = app.outbox.messages[0]?.replyTo[0]?.address ?? "";
    const write = (input: Input = {}) => receiveEmail(app.qb, mailTo(address, input));
    const received = async () => (await eventsIn(app.qb)).filter(({ type }) => type === "received");
    return { ...app, limit, address, write, received };
  };

  it("arrives at the address of its case, which never changes", async () => {
    const { qb, id, shop, outbox, address } = await start();
    expect(outbox.messages[0]?.replyTo[0]?.name).toBe("Acme support");
    expect(address).toMatch(/^case-[\da-f]{32}@reply\.example\.com$/);
    await sendReply(qb, id, message, "second", actor);
    await closeIncident(qb, id, "Done", actor);
    await openAgain(qb, id, "Not yet", actor);
    await sendReply(qb, id, message, "third", second);
    shop.order("u2", "rejected");
    await runSupport(qb);
    const other = (await incidentsIn(qb)).find(({ person }) => person === "u2");
    await sendReply(qb, other?.id ?? "", message, "fourth", actor);
    const used = outbox.messages.map(({ replyTo }) => replyTo[0]?.address);
    expect(used.slice(0, 3)).toEqual([address, address, address]);
    expect(used[3]).not.toBe(address);
    // A test goes to someone of support, and its answer is not of the person.
    await sendTest(qb, id, message, { ...actor, to: "ana@shop.example" });
    expect(outbox.messages.at(-1)?.replyTo).toEqual([]);
  });

  it("arrives at the case of who answers a message to a group", async () => {
    const { qb, shop, outbox, received } = await start();
    shop.order("u2", "rejected");
    await runSupport(qb);
    const ids = (await incidentsIn(qb)).map(({ id }) => id);
    await sendGroupReply(qb, ids, { ...message, batch: "b1", confirmedRecipients: 2 }, actor);
    const to = (address: string) =>
      outbox.messages.findLast((mail) => mail.to[0]?.address === address)?.replyTo[0]?.address;
    expect(to("u1@example.com")).not.toBe(to("u2@example.com"));
    await receiveEmail(qb, mailTo(to("u2@example.com") ?? "", { from: "u2@example.com" }));
    expect((await received()).map(({ incident }) => incident)).toEqual([ids[1]]);
  });

  it("is saved without the earlier messages, and an answer is due from then", async () => {
    const { qb, id, write, received } = await start();
    await setStatus(qb, id, "waiting", actor);
    const text = `Still broken\n\nOn Fri, Dec 25, 2026 at 10:30 AM Acme support wrote:\n> Hi Person u1`;
    expect(await write({ text })).toBe("saved");
    const [event] = await received();
    expect(event).toMatchObject({
      actor: "customer",
      body: "Still broken",
      data: { channel: "email", subject: "Re: Your order", files: [] },
    });
    expect(event?.data.quoted).toContain("> Hi Person u1");
    expect(event?.data).not.toHaveProperty("from");
    expect(event?.data).not.toHaveProperty("unconfirmed");
    const { status, deadlines, assignee } = await onlyIncident(qb);
    expect({ status, assignee }).toEqual({ status: "in_progress", assignee: "ana" });
    expect(deadlines.response?.startedAt).toBe(event?.at);
    expect(minutesOf(event?.at, deadlines.response?.dueAt)).toBe(60);
    expect(deadlines.review?.metAt).toBeTruthy();
    const [card] = (await readBoard(qb)).incidents;
    expect(card).toMatchObject({ wroteAt: event?.at, deadline: { kind: "response" } });
    expect((await readIncident(qb, id, actor)).deadlines.map(({ kind }) => kind)).not.toContain(
      "firstResponse",
    );
  });

  it("stops the clock with an answer, and each new one starts it again", async () => {
    const { qb, id, write } = await start();
    await write();
    const { deadlines: before } = await onlyIncident(qb);
    await write({ text: "Hello?" });
    const { deadlines: again } = await onlyIncident(qb);
    expect(again.response?.dueAt && again.response.dueAt >= (before.response?.dueAt ?? "")).toBe(
      true,
    );
    await sendReply(qb, id, message, "second", actor);
    expect((await onlyIncident(qb)).deadlines.response?.metAt).toBeTruthy();
    expect((await readBoard(qb)).incidents[0]?.wroteAt).toBeNull();
    await write({ text: "Thanks" });
    expect((await onlyIncident(qb)).deadlines.response?.metAt).toBeUndefined();
    await setStatus(qb, id, "waiting", actor, (await readBoard(qb)).incidents[0]?.wroteAt);
    expect((await onlyIncident(qb)).deadlines.response?.metAt).toBeTruthy();
  });

  it("that support has not seen keeps its case open", async () => {
    const { qb, id, write } = await start();
    await write();
    const seen = (await readBoard(qb)).incidents[0]?.wroteAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await write({ text: "Something else" });
    const again = { reason: "wrote_again" };
    await expect(closeIncident(qb, id, "Done", actor)).rejects.toMatchObject(again);
    await expect(closeIncident(qb, id, "Done", actor, seen)).rejects.toMatchObject(again);
    await expect(setStatus(qb, id, "waiting", actor, seen)).rejects.toMatchObject(again);
    const answer = sendReply(qb, id, { ...message, wroteAt: seen ?? null }, "late", actor);
    await expect(answer).rejects.toMatchObject(again);
    const { status, deadlines } = await onlyIncident(qb);
    expect(status).toBe("in_progress");
    expect(deadlines.response?.metAt).toBeUndefined();
    await closeIncident(qb, id, "Done", actor, (await readBoard(qb)).incidents[0]?.wroteAt);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });
  });

  it("leaves its case out of a message for a group until it has an answer", async () => {
    const { qb, id, shop, write, limit, outbox } = await start();
    shop.order("u2", "rejected");
    await runSupport(qb);
    const ids = (await incidentsIn(qb)).map((incident) => incident.id);
    const send = (to: string[], batch: string) =>
      sendGroupReply(qb, to, { ...message, batch, confirmedRecipients: 1 }, actor);
    outbox.messages.length = 0;
    if (kind === "postgres") {
      // It arrives after the count.
      limit.beforeWrite = write;
      expect((await send([id], "b0")).people).toMatchObject([{ incident: id, state: "left_out" }]);
    } else await write();
    const { people } = await send(ids, "b1");
    expect(people.find(({ incident }) => incident === id)?.state).toBe("left_out");
    expect(outbox.messages.map(({ to }) => to[0]?.address)).toEqual(["u2@example.com"]);
    const { excluded } = await previewReply(qb, ids, message);
    expect(excluded).toMatchObject([{ id, reason: "wrote" }]);
    expect((await incidentsIn(qb))[0]).toMatchObject({ status: "in_progress" });
  });

  it("still needs an answer when it arrives while another one leaves", async () => {
    const other = memoryEmail({ from: "Acme <support@example.com>" });
    let meanwhile: (() => Promise<void>) | null = null;
    const email: EmailAdapter = {
      name: "slow",
      send: async (mail) => {
        const result = await other.send(mail);
        await meanwhile?.();
        return result;
      },
    };
    const { qb, id } = await start({ email });
    const address = other.messages[0]?.replyTo[0]?.address ?? "";
    meanwhile = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(await receiveEmail(qb, mailTo(address))).toBe("saved");
    };
    await sendReply(qb, id, message, "second", actor);
    const { status, deadlines } = await onlyIncident(qb);
    expect(status).toBe("in_progress");
    expect(deadlines.response).toMatchObject({ startedAt: expect.any(String) as string });
    expect(deadlines.response?.metAt).toBeUndefined();
    expect((await readBoard(qb)).incidents[0]?.wroteAt).toBeTruthy();
  });

  it("records a late answer once, and a run does not close the case before it", async () => {
    const { qb, shop, write } = await start();
    await write();
    const order = shop.orders[0];
    if (order) order.status = "shipped";
    const later = new Date(Date.now() + 90 * 60_000);
    await runSupport(qb, later);
    await runSupport(qb, later);
    expect(await onlyIncident(qb)).toMatchObject({ status: "in_progress" });
    const missed = (await eventsIn(qb)).filter(({ type }) => type === "deadline_missed");
    expect(missed.map(({ data }) => data.kind)).toEqual(["response"]);
    const { id } = await onlyIncident(qb);
    await sendReply(qb, id, message, "second", actor);
    await runSupport(qb, later);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });
  });

  it("is due sooner with a higher severity, and never later with a lower one", async () => {
    const { qb, id, write } = await start(
      {},
      { terms: { low: { firstResponseMinutes: 600, solutionMinutes: 6000 } } },
    );
    await setSeverity(qb, id, "low", actor);
    await write();
    const { startedAt, dueAt } = (await onlyIncident(qb)).deadlines.response ?? {};
    expect(minutesOf(startedAt, dueAt)).toBe(600);
    await setSeverity(qb, id, "high", actor);
    const sooner = (await onlyIncident(qb)).deadlines.response;
    expect(minutesOf(startedAt, sooner?.dueAt)).toBe(60);
    expect(sooner?.startedAt).toBe(startedAt);
    await setSeverity(qb, id, "low", actor);
    expect((await onlyIncident(qb)).deadlines.response).toEqual(sooner);
  });

  it("says when it came from another address or nobody confirms it", async () => {
    const { qb, write, received } = await start();
    await write({ from: "Someone <other@example.org>", confirmed: ["example.com"] });
    await write({ from: "not an address", confirmed: [] });
    await write({ from: "U1@Example.com" });
    expect((await received()).map(({ data }) => [data.from, data.unconfirmed])).toEqual([
      ["other@example.org", true],
      ["", true],
      [undefined, undefined],
    ]);
    expect(await onlyIncident(qb)).toMatchObject({ name: "Person u1", email: "u1@example.com" });
  });

  it("is only recorded when a program wrote it", async () => {
    const { qb, id, write, received } = await start();
    await setStatus(qb, id, "waiting", actor);
    const before = await onlyIncident(qb);
    await write({ headers: ["Auto-Submitted: auto-replied"], text: "I am on holiday" });
    await write({ returnPath: "", from: "Mail <mailer-daemon@mx.example.com>", text: "Failed" });
    expect((await received()).map(({ body, data }) => [body, data.automatic])).toEqual([
      ["I am on holiday", true],
      ["Failed", true],
    ]);
    const { status, deadlines } = await onlyIncident(qb);
    expect({ status, deadlines }).toEqual({ status: "waiting", deadlines: before.deadlines });
    await closeIncident(qb, id, "Done", actor);
    await write({ headers: ["X-Autoreply: yes"] });
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", reopened: 0 });
    expect(await received()).toHaveLength(3);
  });

  it("opens again a case that was resolved", async () => {
    const { qb, id, write } = await start();
    await closeIncident(qb, id, "Done", actor);
    await write({ text: "It failed again" });
    expect(await onlyIncident(qb)).toMatchObject({
      status: "in_progress",
      reopened: 1,
      resolution: null,
      assignee: "ana",
    });
    expect((await typesIn(qb)).slice(-3)).toEqual(["resolved", "received", "reopened"]);
  });

  it("arrives at the open case of the same cause, not at the old one", async () => {
    const { qb, id, shop, write, received } = await start();
    await closeIncident(qb, id, "Done", actor);
    shop.orders.length = 0;
    const cause = await causeByCode(qb, "ORD-REJECTED");
    const input = { process: "orders", cause: cause.id, person: "u1", summary: "Called us" };
    const open = await createIncident(qb, input, second);
    await write();
    expect((await received()).map(({ incident }) => incident)).toEqual([open.id]);
    expect((await incidentsIn(qb)).map(({ status }) => status)).toEqual([
      "resolved",
      "in_progress",
    ]);
  });

  /** The case of `start` and another of the same person, which stays when they are joined. */
  const withAnother = async () => {
    const app = await start();
    const { qb, id, shop } = app;
    shop.orders.length = 0;
    const into = await createCause(qb, {
      process: "orders",
      title: "Wrong address",
      firstResponseMinutes: 60,
      solutionMinutes: 600,
    });
    const input = { process: "orders", cause: into.id, person: "u1", summary: "Called us" };
    const kept = await createIncident(qb, input, second);
    await confirmCause(qb, id, (await causeByCode(qb, "ORD-REJECTED")).id, actor);
    const join = async () => {
      const from = await causeByCode(qb, "ORD-REJECTED");
      await mergeCauses(qb, from.id, into.id, actor);
    };
    const survivor = async () => {
      const open = (await incidentsIn(qb)).filter(({ status }) => status !== "resolved");
      expect(open).toHaveLength(1);
      return open[0]?.id;
    };
    return { ...app, kept, join, survivor };
  };

  it("arrives at the case that stayed when two were joined", async () => {
    const { qb, join, survivor, write, received } = await withAnother();
    await join();
    expect(await write()).toBe("saved");
    const stayed = await survivor();
    expect((await received()).map(({ incident }) => incident)).toEqual([stayed]);
    // It opens again when it was resolved, and not the one that closed as a duplicate.
    await sendReply(qb, stayed ?? "", message, "second", actor);
    await closeIncident(qb, stayed ?? "", "Done", actor);
    await write({ text: "It failed again" });
    expect(await survivor()).toBe(stayed);
    expect(await received()).toHaveLength(2);
  });

  // The others have no locks: PGlite has one connection, and memory one copy for each transaction.
  it.runIf(kind === "postgres").each(["joined", "erased"])(
    "finds the case again when it is %s just before it is locked",
    async (what) => {
      const { qb, join, survivor, write, received, limit } = await withAnother();
      limit.beforeWrite = what === "joined" ? join : () => eraseSubject(qb, "u1");
      expect(await write()).toBe(what === "joined" ? "saved" : "forwarded");
      const kept = what === "joined" ? [await survivor()] : [];
      expect((await received()).map(({ incident }) => incident)).toEqual(kept);
    },
  );

  it("goes with its answer to the case that stays, whenever they are joined", async () => {
    const { qb, join, survivor, write, received } = await withAnother();
    const [result] = await Promise.all([write(), join()]);
    expect(result).toBe("saved");
    await write({ text: "Hello?" });
    const id = await survivor();
    expect((await received()).map(({ incident }) => incident)).toEqual([id, id]);
    const open = (await incidentsIn(qb)).find((incident) => incident.id === id);
    expect(open).toMatchObject({ status: "in_progress" });
    expect(open?.deadlines.response?.metAt).toBeUndefined();
  });

  it("takes an email without an answer to the case that stays", async () => {
    const { qb, join, survivor, write, received } = await withAnother();
    await write();
    const { deadlines } = (await incidentsIn(qb))[0] ?? {};
    await join();
    const id = await survivor();
    expect((await received()).map(({ incident }) => incident)).toEqual([id]);
    const open = (await incidentsIn(qb)).find((incident) => incident.id === id);
    expect(open).toMatchObject({ status: "in_progress" });
    expect(open?.deadlines.response).toEqual(deadlines?.response);
  });

  it("stays with its person when the account passes to another", async () => {
    const { qb, id, shop, write, received } = await start();
    await write();
    shop.person("u1", { owner: "u9", name: "Someone else", email: "u9@example.com" });
    await runSupport(qb);
    const [before, after] = await incidentsIn(qb);
    expect(before).toMatchObject({ id, person: "u1", name: "Person u1", status: "in_progress" });
    expect(after).toMatchObject({ person: "u9", status: "new", replyCode: null });
    await runSupport(qb);
    expect(await incidentsIn(qb)).toHaveLength(2);
    await write({ text: "Hello?" });
    expect((await received()).map(({ incident }) => incident)).toEqual([id, id]);
    await eraseSubject(qb, "u1");
    expect(await received()).toEqual([]);
  });

  it("never arrives at the open case of another person", async () => {
    const { qb, id, shop, write, received, outbox } = await start();
    await closeIncident(qb, id, "Done", actor);
    shop.orders.length = 0;
    shop.person("u1", { owner: "u9" });
    const cause = await causeByCode(qb, "ORD-REJECTED");
    const input = { process: "orders", cause: cause.id, person: "u1", summary: "Called us" };
    expect(await createIncident(qb, input, second)).toMatchObject({ person: "u9" });
    outbox.messages.length = 0;
    expect(await write()).toBe("forwarded");
    expect(await received()).toEqual([]);
    expect(outbox.messages).toMatchObject([{ to: [{ address: TEAM }] }]);
  });

  it("does not go to the case of another person when their causes are joined", async () => {
    const app = await start();
    const { qb, id, shop, write, received } = app;
    await write();
    shop.orders.length = 0;
    shop.person("u1", { owner: "u9" });
    const into = await createCause(qb, {
      process: "orders",
      title: "Wrong address",
      firstResponseMinutes: 60,
      solutionMinutes: 600,
    });
    const input = { process: "orders", cause: into.id, person: "u1", summary: "Called us" };
    await createIncident(qb, input, second);
    await mergeCauses(qb, (await causeByCode(qb, "ORD-REJECTED")).id, into.id, actor);
    expect((await received()).map(({ incident }) => incident)).toEqual([id]);
    expect((await incidentsIn(qb)).map(({ person, status }) => [person, status])).toEqual([
      ["u1", "in_progress"],
      ["u9", "new"],
    ]);
  });

  const files = [
    { name: "photo of the box.png", bytes: PNG, type: "text/html" },
    { name: "receipt.pdf", bytes: PDF },
    { name: "page.png", bytes: HTML, type: "image/png" },
  ];

  it("keeps images and PDF files by their bytes, and names the others", async () => {
    const { id, qb, write, received, stored } = await start();
    await write({ files });
    const [event] = await received();
    expect(event?.data.files).toEqual([
      { name: "photo of the box.png", size: PNG.byteLength, file: expect.any(String) as string },
      { name: "receipt.pdf", size: PDF.byteLength, file: expect.any(String) as string },
      { name: "page.png", size: HTML.byteLength },
    ]);
    expect([...stored.objects.values()].map(({ contentType }) => contentType)).toEqual([
      "image/png",
      "application/pdf",
    ]);
    expect(await eraseSubject(qb, "u1")).toBe(1);
    expect(stored.objects.size).toBe(0);
    expect(await typesIn(qb, id)).toEqual(["erased"]);
  });

  it("knows a photo, a sound and a video by how they start, not by their name", async () => {
    const { write, received, stored } = await start();
    const bytesOf = (start: string) => Uint8Array.from(Buffer.from(start.padEnd(16), "latin1"));
    const types: [Uint8Array, string | null][] = [
      ...["heic", "heix", "hevc"].map((brand): [Uint8Array, string] => [heif(brand), "image/heic"]),
      ...["mif1", "msf1"].map((brand): [Uint8Array, string] => [heif(brand), "image/heif"]),
      [heif("M4A "), "audio/mp4"],
      [heif("qt  "), "video/quicktime"],
      ...["isom", "mp42", "3gp4"].map((brand): [Uint8Array, string] => [heif(brand), "video/mp4"]),
      [bytesOf("OggS"), "audio/ogg"],
      [bytesOf("RIFF....WAVE"), "audio/wav"],
      [bytesOf("#!AMR\n"), "audio/amr"],
      [bytesOf("ID3"), "audio/mpeg"],
      [bytesOf("\u00FF\u00FB"), "audio/mpeg"],
      [bytesOf("\u00FF\u00F1"), "audio/aac"],
      [heif("crx "), null],
    ];
    await write({ files: types.map(([bytes]) => ({ name: "file.txt", bytes })) });
    const files = (await received())[0]?.data.files as { file?: string }[];
    expect(files.map(({ file }) => file !== undefined)).toEqual(types.map(([, type]) => !!type));
    expect([...stored.objects.values()].map(({ contentType }) => contentType)).toEqual(
      types.flatMap(([, type]) => type ?? []),
    );
  });

  it("keeps 20 files, and the names of the others", async () => {
    const { write, received, stored } = await start();
    const names = Array.from({ length: 25 }, (__, index) => `${String(index)}.png`);
    await write({ files: names.map((name) => ({ name, bytes: PNG })) });
    const kept = (await received())[0]?.data.files as { name: string; file?: string }[];
    expect(kept.map(({ name }) => name)).toEqual(names);
    expect(kept.filter(({ file }) => file)).toHaveLength(20);
    expect(stored.objects.size).toBe(20);
  });

  it("names 30 files and counts the others, in the case and for the team", async () => {
    const { qb, write, received, outbox } = await start();
    const names = Array.from({ length: 33 }, (__, index) => `${String(index)}.txt`);
    const many = names.map((name) => ({ name, bytes: HTML }));
    await write({ files: many });
    await write({ files: many.slice(0, 30) });
    const [first, second] = (await received()).map(({ data }) => data);
    expect((first?.files as { name: string }[]).map(({ name }) => name)).toEqual(
      names.slice(0, 30),
    );
    expect(first).toMatchObject({ moreFiles: 3 });
    expect(second).not.toHaveProperty("moreFiles");
    outbox.messages.length = 0;
    await receiveEmail(qb, mailTo(nowhere, { files: many }));
    expect(outbox.messages[0]?.text).toContain(", 28.txt, 29.txt, +3\n");
  });

  it("leaves no file when the database stops while the person is erased", async () => {
    const { qb, write, stored, limit } = await start();
    await write({ files });
    let left = 0;
    while ((await onlyIncident(qb)).person !== null) {
      limit.left = left;
      await eraseSubject(qb, "u1").catch(() => 0);
      limit.left = Infinity;
      left += 1;
    }
    await getFiles(qb).run();
    expect(stored.objects.size).toBe(0);
  });

  it("keeps the names only when nothing can keep the files", async () => {
    const { write, received } = await start({}, { inbox: { ...inbox, files: undefined } });
    await write({ files });
    expect((await received())[0]?.data.files).toEqual(
      files.map(({ name, bytes }) => ({ name, size: bytes.byteLength })),
    );
  });

  it("is not saved when the person was erased, and the team gets it", async () => {
    const { qb, id, write, outbox, stored } = await start();
    await eraseSubject(qb, "u1");
    outbox.messages.length = 0;
    expect(await write({ files })).toBe("forwarded");
    expect(await typesIn(qb, id)).toEqual(["erased"]);
    expect(stored.objects.size).toBe(0);
    expect(outbox.messages).toHaveLength(1);
  });

  it("leaves nothing when the person is erased while it arrives", async () => {
    const { qb, id, write, stored } = await start();
    await Promise.all([write({ files }), eraseSubject(qb, "u1"), write({ files, id: "<b@x>" })]);
    expect(await typesIn(qb, id)).toEqual(["erased"]);
    expect(stored.objects.size).toBe(0);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved", replyCode: null });
  });

  it("without a case goes to the team, which can answer the person", async () => {
    const { qb, outbox } = await start();
    outbox.messages.length = 0;
    const from = "Someone <other@example.org>";
    const email = mailTo("hello@reply.example.com", { from, confirmed: [], files });
    expect(await receiveEmail(qb, email)).toBe("forwarded");
    expect(await receiveEmail(qb, mailTo(nowhere, { subject: "" }))).toBe("forwarded");
    const [first, second] = outbox.messages;
    expect(first).toMatchObject({
      to: [{ address: TEAM }],
      replyTo: [{ address: "other@example.org" }],
      subject: "Re: Your order",
      headers: { "Auto-Submitted": "auto-generated" },
    });
    expect(first?.text).toBe(
      "From: other@example.org, the sender is not confirmed\n" +
        "Files that are not here: photo of the box.png, receipt.pdf, page.png\n\nIt works now",
    );
    expect(second).toMatchObject({ subject: "Without a subject" });
    expect(second?.text).toBe("From: u1@example.com\n\nIt works now");
  });

  it("arrives at its case when the first address has none", async () => {
    const { qb, address, received } = await start();
    const email = { ...mailTo(address), to: ["hi@reply.example.com", nowhere, address] };
    expect(await receiveEmail(qb, email)).toBe("saved");
    expect(await received()).toHaveLength(1);
  });

  it("without a case never makes a loop", async () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { qb, outbox } = await start();
    outbox.messages.length = 0;
    const results = [];
    for (const input of [
      { headers: ["Auto-Submitted: auto-replied"] },
      { returnPath: "" },
      { from: TEAM },
      { from: "Someone <any@reply.example.com>" },
    ]) {
      results.push(await receiveEmail(qb, mailTo(nowhere, input)));
    }
    expect(results).toEqual(["discarded", "discarded", "discarded", "discarded"]);
    expect(outbox.messages).toEqual([]);
    const said = "[quickben] support: an email was discarded:";
    expect(spy.mock.calls.flat()).toEqual([
      `${said} no person wrote it`,
      `${said} no person wrote it`,
      `${said} it is our own`,
      `${said} it is our own`,
    ]);
    spy.mockRestore();
  });

  it("without a case is delivered again until the team gets it", async () => {
    const { qb } = await start();
    const send = vi
      .fn<EmailAdapter["send"]>()
      .mockResolvedValueOnce({ status: "failed", provider: "x", retryable: true, detail: "Down" })
      .mockResolvedValueOnce({ status: "sent", provider: "x", id: "1" });
    const other = await setup({ support: { inbox: { ...inbox, email: { name: "x", send } } } });
    await expect(receiveEmail(other.qb, mailTo(nowhere))).rejects.toThrow("Down");
    expect(await receiveEmail(other.qb, mailTo(nowhere))).toBe("forwarded");
    expect(await receiveEmail(qb, mailTo(nowhere))).toBe("forwarded");
  });

  it.each([
    ["with a Message-ID", "<a@mail.example.com>"],
    ["without one", null],
  ])("is saved once %s, also when it is delivered twice at the same time", async (__, id) => {
    const { address, qb, received, stored } = await start();
    const email = mailTo(address, { id, files: files.slice(0, 1) });
    const deliver = () => receiveEmail(qb, email);
    const results = await Promise.all([deliver(), deliver(), deliver()]);
    expect(results.toSorted()).toEqual(["repeated", "repeated", "saved"]);
    expect(await deliver()).toBe("repeated");
    expect(await received()).toHaveLength(1);
    expect(stored.objects.size).toBe(1);
    const { data } = (await received())[0] ?? {};
    expect(data?.files).toHaveLength(1);
    expect((await onlyIncident(qb)).reopened).toBe(0);
  });

  it("is saved when support changes the case at the same time", async () => {
    const { qb, id, write, received } = await start();
    await Promise.all([
      write({ text: "one" }),
      sendReply(qb, id, message, "second", actor),
      write({ text: "two" }),
      closeIncident(qb, id, "Done", second).catch(() => null),
      assignIncident(qb, id, "leo", actor).catch(() => null),
    ]);
    expect(new Set((await received()).map(({ body }) => body))).toEqual(new Set(["one", "two"]));
    const keys = (await eventsIn(qb)).map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is kept whole or not at all when the database stops", async () => {
    const { write, received, limit, stored } = await start();
    // The first transactions keep the file, and the one of the case fails.
    for (const left of [0, 1, 2]) {
      limit.left = left;
      await expect(write({ id: "<a@x>", files: files.slice(0, 1) })).rejects.toThrow();
      limit.left = Infinity;
      expect(await received()).toEqual([]);
    }
    expect(await write({ id: "<a@x>", files: files.slice(0, 1) })).toBe("saved");
    expect((await received())[0]?.data.files).toHaveLength(1);
    expect(stored.objects.size).toBeGreaterThan(0);
  });

  it("is saved with any character", async () => {
    const { write, received } = await start();
    const subject = `Re: a\u0000b\nc ${"\u{1F600}".repeat(200)}`;
    const name = "a\u0000/..\\b.pdf";
    const text = `One\u0000\uD800 two 👩‍💻\n> a${"\u{1F600}".repeat(50_000)}`;
    await write({ subject, text, files: [{ name, bytes: PDF }], from: "\u0000 <u1@example.com>" });
    const [event] = await received();
    expect(event?.body).toMatch(/^One.? two 👩‍💻/u);
    expect(event?.data.cut).toBe(true);
    expect(JSON.stringify(event)).not.toContain(String.raw`\u0000`);
  });

  it("without text says so, and the team gets one that nobody can read", async () => {
    const { qb, address, write, received, outbox } = await start();
    await write({ text: "\n \n" });
    expect((await received())[0]?.body).toBeNull();
    outbox.messages.length = 0;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const nested = Array.from({ length: 400 }, (__, level) => {
      const name = `level${String(level)}`;
      return `Content-Type: multipart/mixed; boundary="${name}"\n\n--${name}\n`;
    });
    const raw = `From: ada@example.com\nSubject: Help\n${nested.join("")}`;
    const email = { ...mailTo(address), raw: new TextEncoder().encode(raw) };
    expect(await receiveEmail(qb, email)).toBe("forwarded");
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
    expect(outbox.messages).toMatchObject([
      { to: [{ address: TEAM }], replyTo: [{ address: "ada@example.com" }], subject: "Help" },
    ]);
    expect(outbox.messages[0]?.text).toContain("From: ada@example.com\n\nThis email could not");
  });
});

describe("the option `inbox`", () => {
  const withInbox = (change: Partial<typeof inbox>) =>
    setup({ support: { inbox: { ...inbox, ...change } } });

  it("needs a domain, and a mailbox of the team outside it", async () => {
    await expect(withInbox({ domain: "" })).rejects.toThrow("inbox needs a domain");
    await expect(withInbox({ forwardTo: "nobody" })).rejects.toThrow("inbox needs a domain");
    await expect(withInbox({ forwardTo: "team@Reply.example.com" })).rejects.toThrow("outside");
  });

  it("changes nothing when it is not set", async () => {
    const { qb, id, outbox } = await withIncident();
    await sendReply(qb, id, message, "first", actor);
    expect(outbox.messages[0]?.replyTo).toEqual([]);
    expect(await onlyIncident(qb)).toMatchObject({ replyCode: null });
    const email: InboundEmail = mailTo(nowhere);
    await expect(receiveEmail(qb satisfies Quickben, email)).rejects.toThrow("set the option");
  });
});
