import { describe, expect, it } from "vitest";

import {
  closeIncident,
  confirmCause,
  days,
  defineProcess,
  minutes,
  readIncident,
  runSupport,
  saveDatum,
} from "../src";
import { decide } from "../src/detection";

import { causeByCode, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, ago, options, setup, Shop, withIncident } from "./setup";

import type { Detector, Related, Signal } from "../src";

describe("decide", () => {
  const now = new Date("2026-05-31T12:00:00Z");
  const problem: Signal = { kind: "problem", cause: "A", evidence: "1", summary: "" };
  const other: Signal = { ...problem, evidence: "2" };
  const holder = (status: "new" | "resolved", signalKey: string | null, resolvedAt?: string) => ({
    status,
    signalKey,
    resolvedAt: resolvedAt ?? null,
  });
  it.each([
    ["creates the first time", null, problem, "create"],
    ["ignores who is fine", null, { kind: "done", summary: "" }, "nothing"],
    ["refreshes an open one", holder("new", "A|1"), problem, "refresh"],
    ["closes when it ends well", holder("new", "A|1"), { kind: "done", summary: "" }, "close"],
    ["respects who closed it", holder("resolved", "A|1", "2026-05-30"), problem, "nothing"],
    ["reopens with another problem", holder("resolved", "A|1", "2026-05-30"), other, "reopen"],
    ["opens a new one after a month", holder("resolved", "A|1", "2026-04-01"), other, "replace"],
    ["forgets a problem that went away", holder("resolved", "A|1"), { kind: "progress" }, "clear"],
    ["has nothing to forget", holder("resolved", null), { kind: "progress" }, "nothing"],
  ] as const)("%s", (_name, incident, signal, expected) => {
    expect(decide(incident, signal, now)).toBe(expected);
  });
});

describe("a run", () => {
  it("opens an incident with its context, data, history and deadlines", async () => {
    const { qb, shop } = await setup();
    const order = shop.order("u1", "rejected", ago(minutes(5)));
    const run = await runSupport(qb);
    expect(run.detection[0]).toMatchObject({
      process: "orders",
      observed: 1,
      opened: 1,
      failed: 0,
    });
    const incident = await onlyIncident(qb);
    expect(incident).toMatchObject({
      number: 1,
      process: "orders",
      step: "payment",
      status: "new",
      severity: "high",
      summary: "Rejected by the bank",
      subject: "user:u1",
      person: "u1",
      origin: "app",
      name: "Person u1",
      facts: { platform: "ios", city: "Springfield" },
      openedFacts: { platform: "ios", city: "Springfield" },
      related: { type: "order", id: order.id },
      data: { phone: { value: "555-0100", source: "system", note: "from the order" } },
    });
    const wait = (at?: string | null) =>
      Math.round((new Date(at ?? 0).getTime() - new Date(incident.openedAt).getTime()) / 60_000);
    expect(wait(incident.deadlines.firstResponse?.dueAt)).toBe(60);
    expect(wait(incident.dueAt)).toBe(60);
    expect(await eventsIn(qb)).toMatchObject([
      { type: "past", actor: "customer", data: { text: "placed an order" } },
      { type: "opened", actor: "system", data: { reason: "Rejected by the bank" } },
    ]);
  });

  it("writes nothing when nothing changed", async () => {
    const { qb } = await withIncident();
    const before = await onlyIncident(qb);
    await runSupport(qb);
    expect(await onlyIncident(qb)).toEqual(before);
    expect(await typesIn(qb)).toEqual(["past", "opened"]);
  });

  it("follows the person: new facts, another cause, the next step and the end", async () => {
    const { qb, shop } = await setup();
    const order = shop.order("u1", "paying", ago(minutes(40)));
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ severity: "normal", resolver: "provider" });

    order.status = "rejected";
    shop.person("u1", { platform: "android", email: "new@example.com" });
    await runSupport(qb);
    const rejected = await onlyIncident(qb);
    expect(rejected).toMatchObject({
      cause: (await causeByCode(qb, "ORD-REJECTED")).id,
      severity: "high",
      resolver: "support",
      email: "new@example.com",
      facts: { platform: "android" },
      openedFacts: { platform: "ios" },
    });

    order.status = "paid";
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", step: "shipping" });

    order.status = "shipped";
    const run = await runSupport(qb);
    expect(run.detection[0]).toMatchObject({ closed: 1 });
    expect(await onlyIncident(qb)).toMatchObject({
      status: "resolved",
      resolvedBy: "system",
      openKey: null,
      dueAt: null,
      resolution: { type: "done", text: "The order was shipped" },
    });
    expect(await typesIn(qb)).toEqual(["past", "opened", "detected", "step", "resolved"]);
  });

  describe("with a datum of the person", () => {
    const signal = { current: null as Signal | null };
    const sees = (
      note: string,
      kind: "problem" | "done" = "problem",
      evidence = "payment:1",
      related?: Related,
    ) => {
      const data = { receipt: { value: "B-1", note, ...(related && { related }) } };
      const problem = { cause: "ORD-REJECTED", evidence, summary: "It was rejected" };
      signal.current =
        kind === "done" ? { kind, summary: "Solved", data } : { kind, ...problem, data };
    };
    async function withReceipt() {
      const shop = new Shop();
      const [orders] = options(shop).processes;
      const who = { key: "user:u1", person: "u1" };
      const detect: Detector = () =>
        Promise.resolve(
          signal.current ? [{ track: "receipt:1", subject: who, signal: signal.current }] : [],
        );
      sees("not checked");
      const { qb } = await setup({
        shop,
        support: { processes: [{ ...orders!, detect: [detect] }] },
      });
      await runSupport(qb);
      const { id } = await onlyIncident(qb);
      return { qb, id, receipt: async () => (await onlyIncident(qb)).data.receipt };
    }

    it("follows what is known of it, also when the problem ends", async () => {
      const { qb, receipt } = await withReceipt();
      expect(await receipt()).toMatchObject({ value: "B-1", note: "not checked" });
      sees("checked by phone");
      await runSupport(qb);
      expect(await receipt()).toMatchObject({ value: "B-1", note: "checked by phone" });
      sees("checked at the shop", "done");
      await runSupport(qb);
      expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });
      expect(await receipt()).toMatchObject({ value: "B-1", note: "checked at the shop" });
    });

    it("links it to its record as soon as it is known, until support writes another", async () => {
      const { qb, id, receipt } = await withReceipt();
      const link = async () => (await readIncident(qb, id, actor)).data[1]?.href;
      const before = await receipt();
      expect(await link()).toBeNull();
      sees("not checked", "problem", "payment:1", { type: "receipt", id: "B-1" });
      await runSupport(qb, new Date(Date.now() + minutes(1)));
      expect(await link()).toBe("/orders/B-1");
      expect((await receipt())?.providedAt).toBe(before?.providedAt);
      await saveDatum(qb, id, "receipt", "B-2", actor);
      expect(await link()).toBeNull();
    });

    it("does not bring back what support cleared, until there is another problem", async () => {
      const { qb, id, receipt } = await withReceipt();
      await saveDatum(qb, id, "receipt", null, actor);
      sees("checked by phone");
      await runSupport(qb);
      expect(await receipt()).toEqual({});
      sees("checked by phone", "problem", "payment:2");
      await runSupport(qb);
      expect(await receipt()).toMatchObject({ value: "B-1", note: "checked by phone" });
    });

    it("keeps what support wrote", async () => {
      const { qb, id, receipt } = await withReceipt();
      await saveDatum(qb, id, "receipt", "B-2", actor);
      sees("checked at the shop", "done");
      await runSupport(qb);
      expect(await receipt()).toMatchObject({ value: "B-2", source: "staff" });
    });
  });

  it("reopens with a new problem and leaves alone what someone closed", async () => {
    const { qb, shop } = await setup();
    shop.order("u1", "rejected", ago(minutes(20)));
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    await closeIncident(qb, id, "They paid by phone", actor);
    await runSupport(qb);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });

    shop.order("u1", "rejected", ago(minutes(1)));
    const run = await runSupport(qb);
    expect(run.detection[0]).toMatchObject({ reopened: 1, opened: 0 });
    expect(await onlyIncident(qb)).toMatchObject({ status: "new", reopened: 1, resolution: null });
  });

  it("keeps the cause that support confirmed", async () => {
    const { qb, shop, id } = await withIncident();
    const unfinished = await causeByCode(qb, "ORD-UNFINISHED");
    await confirmCause(qb, id, unfinished.id, actor);
    shop.order("u1", "rejected", new Date(Date.now() + 1000));
    await runSupport(qb);
    const incident = await onlyIncident(qb);
    expect(incident.cause).toBe(unfinished.id);
    expect(incident.detectedCause).toBe((await causeByCode(qb, "ORD-REJECTED")).id);
  });

  it("reads old orders of open incidents, and no others", async () => {
    const { qb, shop } = await setup();
    const order = shop.order("u1", "rejected", ago(days(29)));
    shop.order("u2", "rejected", ago(days(31)));
    await runSupport(qb);
    const later = new Date(Date.now() + days(5));
    order.status = "shipped";
    const run = await runSupport(qb, later);
    expect(run.detection[0]).toMatchObject({ observed: 1, closed: 1 });
    expect(await incidentsIn(qb)).toHaveLength(1);
  });

  it("goes on when a process or a subject fails", async () => {
    const shop = new Shop();
    const [orders] = options(shop).processes;
    const broken = defineProcess({
      id: "broken",
      label: "Broken",
      steps: [],
      detect: () => Promise.reject(new Error("no database")),
    });
    const unknown = defineProcess({
      id: "unknown",
      label: "Unknown",
      steps: [],
      detect: () =>
        Promise.resolve([
          {
            track: "a:1",
            subject: { key: "a:1" },
            signal: { kind: "problem", cause: "NOPE", summary: "" },
          },
        ]),
    });
    const { qb } = await setup({ shop, support: { processes: [broken, unknown, orders!] } });
    shop.order("u1", "rejected");
    const { detection } = await runSupport(qb);
    expect(detection).toMatchObject([
      { process: "broken", failed: 1, error: "no database" },
      { process: "unknown", failed: 1, error: 'The catalog has no cause "NOPE"' },
      { process: "orders", opened: 1 },
    ]);
  });

  it("asks the other detectors of a process when one fails", async () => {
    const shop = new Shop();
    const [orders] = options(shop).processes;
    const failing = () => Promise.reject(new Error("no database"));
    const process = { ...orders!, detect: [failing, orders!.detect].flat() as Detector[] };
    const { qb } = await setup({ shop, support: { processes: [process] } });
    shop.order("u1", "rejected");
    const { detection } = await runSupport(qb);
    expect(detection).toMatchObject([{ opened: 1, failed: 1, error: "no database" }]);
  });

  it("records each deadline that passed once", async () => {
    const { qb } = await withIncident();
    const later = new Date(Date.now() + minutes(90));
    expect(await runSupport(qb, later)).toMatchObject({ missedDeadlines: 1 });
    expect(await runSupport(qb, later)).toMatchObject({ missedDeadlines: 0 });
    const incident = await onlyIncident(qb);
    expect(incident.dueAt).toBe(incident.deadlines.solution?.dueAt);
    const missed = (await eventsIn(qb)).filter(({ type }) => type === "deadline_missed");
    expect(missed).toMatchObject([{ data: { kind: "firstResponse" } }]);
  });
});
