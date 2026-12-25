import { describe, expect, it } from "vitest";

import {
  addNote,
  assignIncident,
  closeIncident,
  confirmCause,
  createIncident,
  handOff,
  openAgain,
  readBoard,
  readIncident,
  runSupport,
  saveDatum,
  setSeverity,
  setStatus,
} from "../src";

import { causeByCode, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, ago, second, setup } from "./setup";

async function withIncident() {
  const app = await setup();
  app.shop.order("u1", "rejected");
  await runSupport(app.qb);
  const { id } = await onlyIncident(app.qb);
  return { ...app, id };
}

describe("an incident opened by hand", () => {
  it("takes the person of the app and is assigned to who opens it", async () => {
    const { qb, shop } = await setup();
    shop.person("u1");
    const cause = await causeAfterSetup(qb);
    await createIncident(
      qb,
      { process: "orders", cause, person: "u1", summary: "Called us", note: "Third call" },
      actor,
    );
    expect(await onlyIncident(qb)).toMatchObject({
      subject: "user:u1",
      name: "Person u1",
      assignee: "ana",
      confirmedCause: cause,
      detectedCause: null,
      step: "payment",
      facts: { platform: "ios" },
    });
    expect(await typesIn(qb)).toEqual(["opened", "note"]);
  });

  const causeAfterSetup = async (qb: Awaited<ReturnType<typeof setup>>["qb"]) => {
    await runSupport(qb);
    return (await causeByCode(qb, "ORD-REJECTED")).id;
  };

  it("can be about nobody, and then two are never the same case", async () => {
    const { qb } = await setup();
    for (const summary of ["One", "Two"]) {
      await createIncident(qb, { process: "returns", summary }, actor);
    }
    expect(await incidentsIn(qb)).toHaveLength(2);
  });

  it("joins the one the detector already opened", async () => {
    const { qb, id } = await withIncident();
    const cause = (await causeByCode(qb, "ORD-REJECTED")).id;
    await expect(
      createIncident(qb, { process: "orders", cause, person: "u1", summary: "Again" }, actor),
    ).rejects.toMatchObject({ reason: "already_open", details: { id } });
  });

  it.each([
    ["process", { process: "nope" }],
    ["step", { process: "orders", step: "nope" }],
    ["person", { process: "orders", person: "nobody" }],
    ["cause", { process: "returns", cause: "orders-cause" }],
  ])("refuses an unknown %s", async (path, input) => {
    const { qb } = await setup();
    await expect(createIncident(qb, { summary: "Hello", ...input }, actor)).rejects.toMatchObject({
      issues: [{ path }],
    });
  });
});

describe("the work on an incident", () => {
  it("is written down with its author", async () => {
    const { qb, id } = await withIncident();
    await assignIncident(qb, id, "leo", actor);
    await setSeverity(qb, id, "low", actor);
    await setStatus(qb, id, "in_progress", second);
    await handOff(qb, id, { resolver: "provider", name: " The bank ", note: "Ask them" }, actor);
    await saveDatum(qb, id, "receipt", "R-1", actor);
    await addNote(qb, id, "Looks fine", second);
    // The same value again is not a change.
    await assignIncident(qb, id, "leo", actor);
    await setSeverity(qb, id, "low", actor);
    const incident = await onlyIncident(qb);
    expect(incident).toMatchObject({
      assignee: "leo",
      assigneeName: "Leo",
      severity: "low",
      status: "in_progress",
      level: 2,
      resolver: "provider",
      resolverName: "The bank",
      data: { receipt: { value: "R-1", source: "staff" } },
    });
    expect((await eventsIn(qb)).slice(2)).toMatchObject([
      { type: "assigned", actorName: "Ana", data: { name: "Leo" } },
      { type: "severity", data: { severity: "low" } },
      { type: "status", actorName: "Leo", data: { status: "in_progress" } },
      { type: "handoff", body: "Ask them" },
      { type: "datum", data: { key: "receipt", cleared: false } },
      { type: "note", body: "Looks fine" },
    ]);
  });

  it("belongs to who starts it, when nobody has it", async () => {
    const { qb, id } = await withIncident();
    await setStatus(qb, id, "waiting", second);
    const waiting = await onlyIncident(qb);
    expect(waiting).toMatchObject({ assignee: "leo", status: "waiting" });
    expect(waiting.deadlines.review?.dueAt).toBeDefined();
    await setStatus(qb, id, "in_progress", actor);
    const back = await onlyIncident(qb);
    expect(back.assignee).toBe("leo");
    expect(back.deadlines.review?.metAt).toBeDefined();
  });

  it("is over once it closes, until it reopens", async () => {
    const { qb, id } = await withIncident();
    await closeIncident(qb, id, "They paid", actor);
    for (const change of [
      setStatus(qb, id, "new", actor),
      setSeverity(qb, id, "low", actor),
      assignIncident(qb, id, null, actor),
      closeIncident(qb, id, "Again", actor),
      saveDatum(qb, id, "phone", "1", actor),
    ]) {
      await expect(change).rejects.toMatchObject({ reason: "resolved" });
    }
    await openAgain(qb, id, "It failed again", second);
    await saveDatum(qb, id, "phone", "555-0123", actor);
    expect((await readIncident(qb, id, actor)).data).toEqual([]);
    expect(await onlyIncident(qb)).toMatchObject({
      status: "new",
      reopened: 1,
      assignee: "leo",
      resolvedAt: null,
      phone: "555-0123",
      deadlines: { solution: { dueAt: expect.any(String) as string } },
    });
    await openAgain(qb, id, "Twice", second);
    expect((await onlyIncident(qb)).reopened).toBe(1);
  });

  it("confirms the cause or changes it, and counts both", async () => {
    const { qb, id } = await withIncident();
    const [rejected, unfinished, unclassified] = await Promise.all(
      ["ORD-REJECTED", "ORD-UNFINISHED", "ORD-UNCLASSIFIED"].map((code) => causeByCode(qb, code)),
    );
    await confirmCause(qb, id, rejected!.id, actor);
    expect((await eventsIn(qb)).at(-1)).toMatchObject({ type: "cause", data: { changed: false } });
    await confirmCause(qb, id, unfinished!.id, actor);
    expect(await onlyIncident(qb)).toMatchObject({
      cause: unfinished!.id,
      detectedCause: rejected!.id,
      severity: "normal",
      resolver: "provider",
    });
    await expect(confirmCause(qb, id, unclassified!.id, actor)).rejects.toMatchObject({
      reason: "unclassified",
    });
  });

  it("goes only to people of support", async () => {
    const { qb, id } = await withIncident();
    await expect(assignIncident(qb, id, "bob", actor)).rejects.toThrow();
    await expect(saveDatum(qb, id, "nope", "1", actor)).rejects.toThrow();
    await expect(addNote(qb, "missing", "Hi", actor)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("what the screens read", () => {
  it("shows open incidents by urgency and what was resolved today", async () => {
    const { qb, shop, id } = await withIncident();
    shop.order("u2", "paying", ago(40 * 60_000));
    shop.order("u3", "rejected");
    await runSupport(qb);
    const all = await incidentsIn(qb);
    const third = all.find(({ person }) => person === "u3");
    await closeIncident(qb, third!.id, "Done", actor);
    const board = await readBoard(qb);
    expect(board.total).toBe(3);
    expect(board.incidents.map(({ name }) => name)).toEqual([
      "Person u1",
      "Person u2",
      "Person u3",
    ]);
    expect(board.incidents[0]).toMatchObject({
      id,
      cause: { title: "The payment was rejected", confirmed: false, unclassified: false },
      deadline: { kind: "firstResponse", overdue: false },
      terms: ["555-0100"],
      facts: { platform: "ios", city: "Springfield" },
    });
    const later = await readBoard(qb, new Date(Date.now() + 48 * 3_600_000));
    expect(later.incidents).toHaveLength(2);
    expect(later.incidents[0]?.deadline).toMatchObject({ overdue: true });
  });

  it("shows everything about one incident", async () => {
    const { qb, shop, id } = await withIncident();
    shop.order("u2", "rejected");
    await runSupport(qb);
    await createIncident(
      qb,
      { process: "returns", person: "u1", summary: "Wants a refund" },
      actor,
    );
    const detail = await readIncident(qb, id, actor);
    expect(detail).toMatchObject({
      cause: {
        code: "ORD-REJECTED",
        replies: [{ name: "Try another card", subject: "Your order {{order}}" }],
      },
      detectedCause: { title: "The payment was rejected" },
      person: { href: "/people/u1", lines: [{ label: "Orders", value: "2", note: null }] },
      related: { type: "order", id: "o1", href: "/orders/o1", label: "Order o1" },
      steps: [
        { id: "payment", state: "current", at: "2026-01-01T00:00:00.000Z" },
        { id: "shipping", state: "pending", at: null },
      ],
      data: [{ key: "phone", required: true, value: "555-0100", source: "system" }],
      sameCause: { count: 1, incidents: [{ name: "Person u2" }] },
      otherIncidents: [{ process: "returns", cause: "Unclassified" }],
      channels: [
        { id: "email", address: "u1@example.com", reason: null },
        { id: "sms", address: null, reason: "No phone" },
      ],
      variables: { name: "Person", step: "Payment", sender: "Ana" },
      draft: null,
      failed: null,
    });
    expect(detail.events.map(({ type }) => type)).toEqual(["past", "opened"]);
    expect(detail.deadlines.map(({ kind }) => kind)).toEqual(["firstResponse", "solution"]);
  });

  it("hides the record when the app has no page for it", async () => {
    const { qb, shop } = await setup({ support: { relatedLink: () => null } });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const [card] = (await readBoard(qb)).incidents;
    expect((await readIncident(qb, card!.id, actor)).related).toBeNull();
  });
});
