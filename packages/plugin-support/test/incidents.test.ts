import { describe, expect, it } from "vitest";

import {
  addNote,
  assignIncident,
  casesOf,
  closeIncident,
  confirmCause,
  createCause,
  createIncident,
  handOff,
  openAgain,
  readBoard,
  readIncident,
  runSupport,
  saveDatum,
  setReview,
  setSeverity,
  setStatus,
} from "../src";
import { INCIDENTS } from "../src/collections";
import { system } from "../src/store";

import { causeByCode, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, ago, second, setup, withIncident } from "./setup";

import type { Quickben } from "@quickben/core";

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
    await setStatus(qb, id, "waiting", second);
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
      status: "waiting",
      level: 2,
      resolver: "provider",
      resolverName: "The bank",
      data: { receipt: { value: "R-1", source: "staff" } },
    });
    expect((await eventsIn(qb)).slice(2)).toMatchObject([
      { type: "assigned", actorName: "Ana", data: { name: "Leo" } },
      { type: "severity", data: { severity: "low" } },
      { type: "status", actorName: "Leo", data: { status: "waiting" } },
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
      status: "in_progress",
      reopened: 1,
      assignee: "leo",
      resolvedAt: null,
      phone: "555-0123",
      deadlines: { solution: { dueAt: expect.any(String) as string } },
    });
    await openAgain(qb, id, "Twice", second);
    expect((await onlyIncident(qb)).reopened).toBe(1);
  });

  it("has nobody when it goes back to new, and starts when someone gets it", async () => {
    const { qb, id } = await withIncident();
    await assignIncident(qb, id, "leo", actor);
    expect(await onlyIncident(qb)).toMatchObject({ status: "in_progress", assignee: "leo" });
    await setStatus(qb, id, "new", actor);
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", assignee: null });
  });

  const sinceOpened = async (qb: Quickben, kind: "firstResponse" | "solution" | "review") => {
    const { deadlines, openedAt } = await onlyIncident(qb);
    return Math.round((+new Date(deadlines[kind]?.dueAt ?? 0) - +new Date(openedAt)) / 60_000);
  };

  it("is due sooner when it is more urgent, and as at the opening when it is less", async () => {
    const { qb, id } = await withIncident();
    const due = async () => [
      await sinceOpened(qb, "firstResponse"),
      await sinceOpened(qb, "solution"),
    ];
    expect(await due()).toEqual([60, 24 * 60]);
    await setSeverity(qb, id, "low", actor);
    expect(await due()).toEqual([8 * 60, 48 * 60]);
    await setSeverity(qb, id, "high", actor);
    expect(await due()).toEqual([60, 24 * 60]);
    await confirmCause(qb, id, (await causeByCode(qb, "ORD-UNFINISHED")).id, actor);
    expect(await due()).toEqual([120, 48 * 60]);
  });

  it("comes back tomorrow or when someone chooses, and in a day when it reopens", async () => {
    const { qb, id } = await withIncident();
    await expect(setReview(qb, id, "week", actor)).rejects.toMatchObject({ reason: "not_waiting" });
    await setSeverity(qb, id, "low", actor);
    await setStatus(qb, id, "waiting", actor);
    expect(await sinceOpened(qb, "review")).toBe(24 * 60);
    await setReview(qb, id, "week", actor);
    expect(await sinceOpened(qb, "review")).toBe(7 * 24 * 60);
    await closeIncident(qb, id, "Done", actor);
    await openAgain(qb, id, "Not yet", actor);
    expect(Object.keys((await onlyIncident(qb)).deadlines)).toEqual(["solution"]);
    expect(await sinceOpened(qb, "solution")).toBe(24 * 60);
  });

  it("only has to be taken when it is about the app", async () => {
    const { qb } = await setup({
      support: { processes: [{ id: "jobs", label: "Jobs", steps: [], system: true }] },
    });
    await createIncident(qb, { process: "jobs", summary: "The job failed" }, actor);
    const { id } = await onlyIncident(qb);
    await setStatus(qb, id, "new", actor);
    expect((await onlyIncident(qb)).deadlines.firstResponse?.metAt).toBeUndefined();
    await assignIncident(qb, id, "leo", actor);
    expect((await onlyIncident(qb)).deadlines.firstResponse?.metAt).toBeDefined();
  });

  it("goes to the process of its cause, and its detector lets it be", async () => {
    const { qb, id, shop } = await withIncident();
    const cause = await createCause(qb, {
      process: "returns",
      title: "Wants the money back",
      firstResponseMinutes: 60,
      solutionMinutes: 600,
    });
    await confirmCause(qb, id, cause.id, actor);
    const moved = { process: "returns", step: null, cause: cause.id, status: "new" };
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject(moved);
    shop.orders[0]!.status = "shipped";
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ ...moved, detectionKey: null });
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
  it("shows the open incidents and what was resolved today", async () => {
    const { qb, shop, id } = await withIncident();
    shop.order("u2", "paying", ago(40 * 60_000));
    shop.order("u3", "rejected");
    await runSupport(qb);
    const all = await incidentsIn(qb);
    const third = all.find(({ person }) => person === "u3");
    await closeIncident(qb, third!.id, "Done", actor);
    const board = await readBoard(qb);
    expect(board.total).toBe(3);
    expect(board.incidents).toHaveLength(3);
    expect(board.incidents.find((card) => card.id === id)).toMatchObject({
      cause: { title: "The payment was rejected", confirmed: false, unclassified: false },
      deadline: { kind: "firstResponse", overdue: false },
      terms: ["555-0100"],
      facts: { platform: "ios", city: "Springfield" },
    });
    const later = await readBoard(qb, new Date(Date.now() + 48 * 3_600_000));
    expect(later.incidents).toHaveLength(2);
    expect(later.incidents[0]?.deadline).toMatchObject({ overdue: true });
  });

  it("shows what is due first when there are more cases than it can show", async () => {
    const { qb } = await withIncident();
    const { number: first, process, cause } = await onlyIncident(qb);
    const now = Date.now();
    for (let index = 1; index <= 1000; index += 1) {
      const dueAt = new Date(now + index * 3_600_000).toISOString();
      const openedAt = new Date(now + index).toISOString();
      const deadlines = { solution: { dueAt } };
      const subject = `user:x${String(index)}`;
      const number = first + index;
      await qb.create(INCIDENTS, { number, process, cause, subject, openedAt, deadlines }, system);
    }
    const { total, incidents } = await readBoard(qb);
    expect([total, incidents.length]).toEqual([1001, 1000]);
    const numbers = new Set(incidents.map(({ number }) => number));
    expect(numbers.has(first)).toBe(true);
    expect(numbers.has(first + 1000)).toBe(false);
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
        { id: "delivered", state: "pending", at: null },
      ],
      deadlines: [{ kind: "firstResponse" }, { kind: "solution" }],
      data: [
        { key: "phone", required: true, value: "555-0100", source: "system", href: "/orders/o1" },
      ],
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

  it("lists the last cases of a person", async () => {
    const { qb, shop, id } = await withIncident();
    shop.order("u2", "rejected");
    await runSupport(qb);
    await closeIncident(qb, id, "Done", actor);
    await createIncident(qb, { process: "returns", person: "u1", summary: "A refund" }, actor);
    expect(await casesOf(qb, "u1")).toMatchObject([
      { process: "returns", status: "new", cause: "Unclassified" },
      { id, status: "resolved", cause: "The payment was rejected" },
    ]);
    expect(await casesOf(qb, "nobody")).toEqual([]);
  });

  it("hides the record when the app has no page for it", async () => {
    const { qb, shop } = await setup({ support: { relatedLink: () => null } });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const [card] = (await readBoard(qb)).incidents;
    expect(await readIncident(qb, card!.id, actor)).toMatchObject({
      related: null,
      data: [{ value: "555-0100", href: null }],
    });
  });
});
