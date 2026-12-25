import { handleEndpointRequest } from "@quickben/core/http";
import { describe, expect, it } from "vitest";

import {
  closeIncident,
  confirmCause,
  createCause,
  createIncident,
  eraseSubject,
  listCauses,
  mergeCauses,
  moveSubject,
  openAgain,
  readCause,
  readIncident,
  runSupport,
  saveDatum,
  sendReply,
  textToDocument,
  updateCause,
  addNote,
} from "../src";
import { saveDraft } from "../src/replies";

import { actionsIn, causeByCode, eventsIn, incidentsIn, onlyIncident } from "./read";
import { actor, ana, hour, images, PNG, setup, withIncident } from "./setup";

import type { MessageDocument } from "../src";
import type { Quickben } from "@quickben/core";

const cause = {
  process: "orders",
  title: "Wrong address é",
  firstResponseMinutes: 60,
  solutionMinutes: 600,
};
const message = { channel: "email", subject: "Hi", body: textToDocument("Hi {{name}}") };
const listed = async (qb: Quickben, code: string) => {
  const found = (await listCauses(qb)).find((entry) => entry.code === code);
  if (!found) throw new Error(`${code} is not in the catalog`);
  return found;
};

describe("the catalog", () => {
  it("starts with the causes of the app and one unclassified for each process", async () => {
    const { qb } = await setup();
    await Promise.all([listCauses(qb), listCauses(qb)]);
    const codes = (await listCauses(qb)).map(({ code }) => code);
    expect(codes).toHaveLength(4);
    expect(new Set(codes)).toEqual(
      new Set(["ORD-REJECTED", "ORD-UNCLASSIFIED", "ORD-UNFINISHED", "RET-UNCLASSIFIED"]),
    );
  });

  it("counts a case on the day it opened, also when it opens again", async () => {
    const { qb, shop } = await setup();
    const day = (count: number) => new Date(Date.now() - count * 24 * hour);
    shop.order("u1", "rejected", day(40));
    await runSupport(qb, day(40));
    expect((await listed(qb, "ORD-REJECTED")).counts).toMatchObject({ recent: 0, previous: 1 });
    const { id } = await onlyIncident(qb);
    await closeIncident(qb, id, "Paid", actor);
    await openAgain(qb, id, "It failed again", actor);
    expect((await listed(qb, "ORD-REJECTED")).counts).toMatchObject({ recent: 1, previous: 0 });
  });

  it("keeps what support edits and gives new causes a code", async () => {
    const { qb } = await setup();
    await listCauses(qb);
    const rejected = await causeByCode(qb, "ORD-REJECTED");
    await updateCause(qb, rejected.id, { title: "Rejected", solutionMinutes: 30 });
    const codes = [await createCause(qb, cause), await createCause(qb, cause)].map(
      ({ code }) => code,
    );
    expect(codes).toEqual(["ORD-WRONG-ADDRESS", "ORD-WRONG-ADDRESS-2"]);
    await runSupport(qb);
    expect(await causeByCode(qb, "ORD-REJECTED")).toMatchObject({ title: "Rejected" });
    await expect(createCause(qb, { ...cause, step: "nope" })).rejects.toThrow();
    await expect(createCause(qb, { ...cause, requiredData: ["nope"] })).rejects.toThrow();
    await expect(updateCause(qb, "missing", {})).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("counts what happens with each cause", async () => {
    const { qb, shop } = await setup();
    shop.person("u2", { platform: "android" });
    for (const user of ["u1", "u2", "u3"]) shop.order(user, "rejected");
    await runSupport(qb);
    const [first, second] = await incidentsIn(qb);
    const rejected = await causeByCode(qb, "ORD-REJECTED");
    const unfinished = await causeByCode(qb, "ORD-UNFINISHED");
    await confirmCause(qb, first!.id, rejected.id, actor);
    await confirmCause(qb, second!.id, unfinished.id, actor);
    await closeIncident(qb, first!.id, "Done", actor);
    expect(await listed(qb, "ORD-REJECTED")).toMatchObject({
      counts: { open: 1, recent: 2, previous: 0, medianMinutes: expect.any(Number) as number },
      places: [{ facts: { platform: "ios" }, count: 2 }],
    });
    expect((await listed(qb, "ORD-UNFINISHED")).counts).toMatchObject({ reviewed: 1, matched: 0 });
  });
});

describe("a merge", () => {
  it("moves the incidents, and the old code keeps working in the detectors", async () => {
    const { qb, shop, id } = await withIncident();
    const from = await causeByCode(qb, "ORD-REJECTED");
    const into = await createCause(qb, cause);
    await confirmCause(qb, id, from.id, actor);
    expect(await mergeCauses(qb, from.id, into.id, actor)).toEqual({ moved: 1 });
    expect(await mergeCauses(qb, from.id, into.id, actor)).toEqual({ moved: 0 });
    expect(await onlyIncident(qb)).toMatchObject({
      cause: into.id,
      confirmedCause: into.id,
      detectedCause: into.id,
    });
    shop.order("u2", "rejected");
    await runSupport(qb);
    expect((await incidentsIn(qb)).map((row) => row.cause)).toEqual([into.id, into.id]);
    expect((await listCauses(qb)).map(({ code }) => code)).not.toContain("ORD-REJECTED");
    expect((await listed(qb, into.code)).counts).toMatchObject({ open: 2, recent: 2 });
    await expect(updateCause(qb, from.id, { title: "No" })).rejects.toMatchObject({
      reason: "merged",
    });
  });

  it("closes the second incident of the same person as a duplicate", async () => {
    const { qb } = await withIncident();
    const from = await createCause(qb, cause);
    const into = await causeByCode(qb, "ORD-REJECTED");
    await createIncident(
      qb,
      { process: "orders", cause: from.id, person: "u1", summary: "Called us" },
      actor,
    );
    await mergeCauses(qb, from.id, into.id, actor);
    expect((await incidentsIn(qb)).map(({ status, resolution }) => [status, resolution])).toEqual([
      ["new", null],
      ["resolved", { type: "duplicate", number: 1 }],
    ]);
  });

  it("is refused across processes, with the unclassified one, and both ways", async () => {
    const { qb } = await setup();
    await listCauses(qb);
    const [rejected, unfinished, unclassified, returns] = await Promise.all(
      ["ORD-REJECTED", "ORD-UNFINISHED", "ORD-UNCLASSIFIED", "RET-UNCLASSIFIED"].map((code) =>
        causeByCode(qb, code),
      ),
    );
    const merge = (from = rejected, into = unfinished) =>
      mergeCauses(qb, from!.id, into!.id, actor);
    await expect(merge(rejected, rejected)).rejects.toThrow();
    await expect(merge(rejected, returns)).rejects.toMatchObject({ reason: "other_process" });
    await expect(merge(rejected, unclassified)).rejects.toMatchObject({ reason: "unclassified" });
    await merge();
    await expect(merge(unfinished, rejected)).rejects.toMatchObject({ reason: "merged" });
  });
});

describe("a person", () => {
  it("that joins another one gives them the incidents", async () => {
    const { qb, shop } = await setup();
    const order = shop.order("u1", "rejected");
    const second = shop.order("u2", "rejected");
    shop.order("u10", "rejected");
    await runSupport(qb);
    expect(await moveSubject(qb, "u1", "u2")).toBe(1);
    expect(await moveSubject(qb, "u1", "u2")).toBe(0);
    const [moved, kept, other] = await incidentsIn(qb);
    expect(moved).toMatchObject({
      person: "u2",
      subject: "user:u2",
      status: "resolved",
      resolution: { type: "duplicate", number: kept!.number },
    });
    expect(other).toMatchObject({ person: "u10", subject: "user:u10", status: "new" });

    order.user = "u3";
    second.user = "u3";
    shop.person("u3");
    await moveSubject(qb, "u2", "u3");
    await runSupport(qb);
    const open = (await incidentsIn(qb)).filter(({ status }) => status !== "resolved");
    expect(open.map(({ subject }) => subject)).toEqual(["user:u3", "user:u10"]);
  });

  it("keeps an open case when the other person only has it solved", async () => {
    const { qb, shop } = await setup();
    const order = shop.order("u1", "rejected");
    shop.order("u2", "rejected");
    await runSupport(qb);
    const [, solved] = await incidentsIn(qb);
    await closeIncident(qb, solved!.id, "Paid", actor);
    await moveSubject(qb, "u1", "u2");
    expect(await incidentsIn(qb)).toMatchObject([
      { status: "new", person: "u2", subject: "user:u2" },
      { status: "resolved", person: "u2", resolution: { text: "Paid" } },
    ]);
    // The open one follows what the detector sees now.
    shop.orders.length = 0;
    shop.orders.push({ ...order, user: "u2", status: "shipped" });
    await runSupport(qb);
    expect(await incidentsIn(qb)).toMatchObject([
      { status: "resolved", resolution: { type: "done" } },
      { resolution: { text: "Paid" } },
    ]);
  });

  it("is erased from every field, and the figures of the cause stay", async () => {
    const { qb, shop, outbox } = await setup();
    const secret = "Zoe Secret";
    const phone = "+15550199";
    shop.person("u1", { name: secret, email: "zoe@secret.example", phone, city: "Lakeside" });
    shop.order("u1", "rejected");
    shop.order("u2", "rejected");
    await runSupport(qb);
    const [{ id } = { id: "" }] = await incidentsIn(qb);
    const rejected = await causeByCode(qb, "ORD-REJECTED");
    await confirmCause(qb, id, rejected.id, actor);
    await addNote(qb, id, `${secret} called from ${phone}`, actor);
    await saveDatum(qb, id, "receipt", `receipt of ${secret}`, actor);
    await sendReply(qb, id, message, "request-1", actor);
    await saveDraft(qb, id, message, actor);
    await closeIncident(qb, id, `${secret} paid`, actor);
    const before = await listed(qb, "ORD-REJECTED");
    expect(outbox.messages).toHaveLength(1);

    shop.people.delete("u1");
    expect(await eraseSubject(qb, "u1")).toBe(1);
    expect(await eraseSubject(qb, "u1")).toBe(0);
    const left = JSON.stringify([await incidentsIn(qb), await eventsIn(qb), await actionsIn(qb)]);
    for (const trace of ["Zoe", "Secret", "secret.example", phone, "Lakeside", "u1"]) {
      expect(left).not.toContain(trace);
    }
    const [erased] = await incidentsIn(qb);
    expect(erased).toMatchObject({
      number: 1,
      cause: rejected.id,
      status: "resolved",
      resolution: { type: "staff" },
      facts: { platform: "ios" },
    });
    expect((await eventsIn(qb, id)).map(({ type }) => type)).toEqual(["erased"]);
    const after = await listed(qb, "ORD-REJECTED");
    for (const figure of ["counts", "days", "places"] as const) {
      expect(after[figure]).toEqual(before[figure]);
    }
    await expect(openAgain(qb, id, "Again", actor)).rejects.toMatchObject({ reason: "erased" });
    expect(await readIncident(qb, id, actor)).toMatchObject({ name: null, events: [{}] });
    await runSupport(qb);
    expect(await incidentsIn(qb)).toHaveLength(2);
  });

  it("takes the images of their emails, but not the ones that others also got", async () => {
    const { qb, config, shop } = await setup({ support: { images } });
    for (const user of ["u1", "u2"]) shop.order(user, "rejected");
    await runSupport(qb);
    const [own, other] = await incidentsIn(qb);
    const upload = async () => {
      const request = new Request("http://shop.example/api/support/images", {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG,
      });
      const response = await handleEndpointRequest(config, request, { user: ana });
      return ((await response?.json()) as { url: string }).url;
    };
    const [alone, shared, saved] = [await upload(), await upload(), await upload()];
    const withImages = (...urls: string[]) => ({
      ...message,
      body: {
        type: "doc",
        content: urls.map((src) => ({ type: "image", attrs: { src, alt: "Steps" } })),
      } as MessageDocument,
    });
    await sendReply(qb, own!.id, withImages(alone, shared, saved), "request-1", actor);
    await sendReply(qb, other!.id, withImages(shared), "request-1", actor);
    const { id, replies } = await causeByCode(qb, "ORD-REJECTED");
    await updateCause(qb, id, { replies: [{ ...replies[0]!, body: withImages(saved).body }] });
    await eraseSubject(qb, "u1");
    const read = async (url: string) => {
      const request = new Request(url.replace("https", "http"));
      return (await handleEndpointRequest(config, request, { user: null }))?.status;
    };
    expect(await read(alone)).toBe(404);
    expect(await read(shared)).toBe(200);
    expect(await read(saved)).toBe(200);
  });

  it("keeps nothing that is written after", async () => {
    const { qb, id } = await withIncident();
    await eraseSubject(qb, "u1");
    const refused = { reason: "erased" };
    await expect(addNote(qb, id, "They live here", actor)).rejects.toMatchObject(refused);
    await expect(saveDraft(qb, id, message, actor)).rejects.toMatchObject(refused);
    await expect(sendReply(qb, id, message, "request-1", actor)).rejects.toMatchObject(refused);
    expect(await actionsIn(qb)).toEqual([]);
  });

  it("closes their open incident without counting it as solved", async () => {
    const { qb } = await withIncident();
    await eraseSubject(qb, "user:u1");
    expect(await onlyIncident(qb)).toMatchObject({
      status: "resolved",
      resolution: { type: "erased" },
    });
    expect((await listed(qb, "ORD-REJECTED")).counts).toMatchObject({
      open: 0,
      recent: 1,
      medianMinutes: null,
    });
  });
});

describe("what solved the cases", () => {
  it("is counted by cause, and a text of one person is erased with them", async () => {
    const { qb, shop } = await setup();
    for (const user of ["u1", "u2", "u3"]) shop.order(user, "rejected");
    await runSupport(qb);
    const [first, other, last] = await incidentsIn(qb);
    const [reply] = (await listed(qb, "ORD-REJECTED")).replies;
    const sent = { ...message, reply: reply!.id };
    await sendReply(qb, first!.id, sent, "request-1", actor);
    await sendReply(qb, first!.id, sent, "request-2", actor);
    await closeIncident(qb, first!.id, "Paid with another card", actor);
    await closeIncident(qb, other!.id, "Paid with another card", actor);
    await closeIncident(qb, last!.id, "Called Zoe Secret", actor);
    const { id } = await causeByCode(qb, "ORD-REJECTED");
    expect(await readCause(qb, id)).toMatchObject({
      replies: [{ name: "Try another card", uses: 1 }],
      solutions: [
        { text: "Paid with another card", count: 2 },
        { text: "Called Zoe Secret", count: 1 },
      ],
    });
    for (const user of ["u1", "u3"]) await eraseSubject(qb, user);
    expect(await readCause(qb, id)).toMatchObject({
      replies: [{ uses: 1 }],
      solutions: [{ text: "Paid with another card", count: 2 }],
    });
  });

  it("follows a merge, with the replies and the old code", async () => {
    const { qb, id: incident } = await withIncident();
    await closeIncident(qb, incident, "Paid", actor);
    const from = await causeByCode(qb, "ORD-REJECTED");
    const into = await causeByCode(qb, "ORD-UNFINISHED");
    await updateCause(qb, from.id, { knownSolution: "Ask for another card" });
    await mergeCauses(qb, from.id, into.id, actor);
    const expected = {
      id: into.id,
      codes: ["ORD-REJECTED"],
      knownSolution: "Ask for another card",
      replies: [{ name: "Try another card" }],
      solutions: [{ text: "Paid", count: 1 }],
      counts: { recent: 1 },
    };
    expect(await readCause(qb, into.id)).toMatchObject(expected);
    expect(await readCause(qb, from.id)).toMatchObject(expected);
    await expect(readCause(qb, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
