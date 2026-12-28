/** What each level of the team can do. The server decides it in each request. */
import { describe, expect, it } from "vitest";

import { runSupport, textToDocument } from "../src";

import { api, routesOf } from "./client";
import { causeByCode, incidentsIn, onlyIncident } from "./read";
import { ago, ana, hour, inbox, leo, outsider } from "./setup";

import type { TeamMember } from "../src";

const body = textToDocument("Hi {{name}}");
const message = { channel: "email", subject: "Your order", body };

/** `u1` could not pay. Nobody has the case yet. */
async function open() {
  const app = await api();
  app.shop.order("u1", "rejected");
  await runSupport(app.qb);
  const { id } = await onlyIncident(app.qb);
  return { ...app, id, at: `/support/incidents/${id}` };
}

describe("a person of support", () => {
  it("has the routes of their level, and no others", async () => {
    const { config, call } = await api({ inbox });
    const refused: string[] = [];
    for (const { method, path, url } of routesOf(config)) {
      const send = method === "GET" ? undefined : {};
      const route = `${method} ${path}`;
      expect((await call(method, url, send, ana)).status, route).not.toBe(403);
      if ((await call(method, url, send, leo)).status === 403) refused.push(route);
    }
    expect(refused.toSorted((a, b) => a.localeCompare(b))).toEqual([
      "GET /support/team",
      "PATCH /support/causes/{id}",
      "POST /support/causes",
      "POST /support/causes/{id}/merge",
      "POST /support/replies",
    ]);
  });

  it("loses or changes the level in the next request", async () => {
    const team: TeamMember[] = [{ id: "leo", name: "Leo", level: "lead" }];
    const { call } = await api({ team: () => Promise.resolve(team) });
    expect((await call("GET", "/support/team", undefined, leo)).status).toBe(200);
    team[0] = { id: "leo", name: "Leo", level: "agent" };
    expect((await call("GET", "/support/team", undefined, leo)).status).toBe(403);
    expect((await call("GET", "/support/board", undefined, leo)).status).toBe(200);
    team.pop();
    expect((await call("GET", "/support/board", undefined, leo)).status).toBe(403);
  });

  // Roles of the app say nothing here: only the list of the team does.
  it("is in the list of the team", async () => {
    const { call } = await api();
    const admin = { ...outsider, roles: ["platform-admin", "support"] };
    expect((await call("GET", "/support/board", undefined, admin)).status).toBe(403);
  });
});

describe.each([
  ["agent", leo, "Leo"],
  ["lead", ana, "Ana"],
] as const)("a person with the level %s", (level, user, name) => {
  it("sees and works on cases, creates one, writes notes and confirms the cause", async () => {
    const { qb, shop, call, id, at } = await open();
    const act = (method: string, path: string, input?: unknown) => call(method, path, input, user);
    expect((await act("GET", "/support/options")).data).toMatchObject({ user: { name, level } });
    expect((await act("GET", "/support/board")).data).toMatchObject({ incidents: [{ id }] });
    expect((await act("GET", at)).data).toMatchObject({ id });
    expect((await act("GET", "/support/causes")).status).toBe(200);
    const { id: detected } = await causeByCode(qb, "ORD-REJECTED");
    const { id: other } = await causeByCode(qb, "ORD-UNFINISHED");
    shop.person("u2");
    const created = { process: "orders", person: "u2", summary: "Called us" };
    expect((await act("POST", "/support/incidents", created)).status).toBe(201);
    const steps: [string, string, object][] = [
      ["PUT", `${at}/cause`, { cause: detected }],
      ["PUT", `${at}/cause`, { cause: other }],
      ["POST", `${at}/notes`, { body: "Looks fine" }],
      ["PUT", `${at}/severity`, { severity: "high" }],
      ["PUT", `${at}/data/receipt`, { value: "R-1" }],
      ["POST", `${at}/handoff`, { resolver: "development", note: "Please check" }],
    ];
    for (const [method, path, input] of steps) {
      expect((await act(method, path, input)).status, path).toBe(200);
    }
  });

  it("writes to a person and resolves", async () => {
    const { call, outbox, at } = await open();
    const reply = { ...message, requestKey: "request-1" };
    const incidents = [at.split("/").at(-1)];
    const preview = await call("POST", "/support/replies/preview", { ...message, incidents }, user);
    expect(preview.data).toMatchObject({ recipients: [{ name: "Person u1" }] });
    expect((await call("POST", `${at}/replies`, reply, user)).data).toMatchObject({
      state: "sent",
    });
    expect(outbox.messages).toHaveLength(1);
    expect((await call("POST", `${at}/resolve`, { reason: "Paid" }, user)).status).toBe(200);
    expect((await call("POST", `${at}/reopen`, { reason: "Again" }, user)).status).toBe(200);
  });

  it("takes a case and leaves it", async () => {
    const { qb, call, at } = await open();
    const assign = (assignee: string | null) => call("PUT", `${at}/assignee`, { assignee }, user);
    expect((await assign(user.id)).status).toBe(200);
    expect(await onlyIncident(qb)).toMatchObject({ assignee: user.id, assigneeName: name });
    expect((await assign(null)).status).toBe(200);
    expect(await onlyIncident(qb)).toMatchObject({ assignee: null });
    await assign(user.id);
    expect((await call("PUT", `${at}/status`, { status: "new" }, user)).status).toBe(200);
    expect(await onlyIncident(qb)).toMatchObject({ assignee: null, status: "new" });
  });

  const only = level === "lead" ? "can" : "cannot";
  const status = level === "lead" ? 200 : 403;

  it(`${only} assign a case to another person, or take it away from them`, async () => {
    const { qb, call, at } = await open();
    const other = user === ana ? "leo" : "ana";
    const assign = (assignee: string | null, who = user) =>
      call("PUT", `${at}/assignee`, { assignee }, who);
    expect((await assign(other)).status).toBe(status);
    await assign(other, ana);
    expect((await assign(null)).status).toBe(status);
    await assign(other, ana);
    expect((await call("PUT", `${at}/status`, { status: "new" }, user)).status).toBe(status);
    await assign(other, ana);
    const before = await onlyIncident(qb);
    expect(before).toMatchObject({ assignee: other, status: "in_progress" });
    // Working on it does not take it from them.
    expect((await call("PUT", `${at}/status`, { status: "waiting" }, user)).status).toBe(200);
    expect((await assign(other)).status).toBe(200);
    expect(await onlyIncident(qb)).toMatchObject({ assignee: other });
    // Anyone can continue the case of another person.
    expect((await assign(user.id)).status).toBe(200);
    expect(await onlyIncident(qb)).toMatchObject({ assignee: user.id });
  });

  it(`${only} see the load of the team`, async () => {
    const { call } = await open();
    expect((await call("GET", "/support/team", undefined, user)).status).toBe(status);
  });

  it(`${only} write to a group`, async () => {
    const { qb, shop, call, outbox } = await open();
    shop.order("u2", "rejected");
    await runSupport(qb);
    const incidents = (await incidentsIn(qb)).map(({ id }) => id);
    const group = { ...message, incidents, batch: "batch-001", confirmedRecipients: 2 };
    const preview = await call("POST", "/support/replies/preview", { ...message, incidents }, user);
    expect(preview.status).toBe(status);
    expect((await call("POST", "/support/replies", group, user)).status).toBe(status);
    expect(outbox.messages).toHaveLength(level === "lead" ? 2 : 0);
  });

  it(`${only} change causes, deadlines and suggested replies`, async () => {
    const { qb, call } = await open();
    const { id } = await causeByCode(qb, "ORD-REJECTED");
    const { id: into } = await causeByCode(qb, "ORD-UNFINISHED");
    const at = `/support/causes/${id}`;
    const terms = { firstResponseMinutes: 30, solutionMinutes: 600 };
    const replies = [{ name: "Ask", subject: "About your order", body }];
    const cause = { process: "orders", title: "Wrong address", ...terms };
    const created = await call("POST", "/support/causes", cause, user);
    expect(created.status).toBe(level === "lead" ? 201 : 403);
    for (const change of [{ title: "Another name" }, terms, { replies }]) {
      expect((await call("PATCH", at, change, user)).status).toBe(status);
    }
    expect((await call("POST", `${at}/merge`, { into }, user)).status).toBe(status);
    const { title, mergedInto } = await causeByCode(qb, "ORD-REJECTED");
    expect(title).toBe(level === "lead" ? "Another name" : "The payment was rejected");
    expect(mergedInto).toBe(level === "lead" ? into : null);
  });

  it("gets the links that the app gives to them", async () => {
    const seenBy: string[] = [];
    const { qb, shop, call } = await api({
      people: {
        search: () => Promise.resolve([]),
        load: () => Promise.resolve(null),
        describe: (_subject, _qb, viewer) => {
          seenBy.push(viewer.id);
          return Promise.resolve(viewer.id === "ana" ? { href: "/people/u1" } : { lines: [] });
        },
      },
      relatedLink: ({ id }, _qb, viewer) =>
        viewer.id === "ana" ? { href: `/orders/${id}`, label: "Order" } : null,
    });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    const { data } = await call("GET", `/support/incidents/${id}`, undefined, user);
    expect(seenBy).toEqual([user.id]);
    expect(data).toMatchObject(
      level === "lead"
        ? {
            person: { href: "/people/u1" },
            related: { href: "/orders/o1" },
            data: [{ value: "555-0100", href: "/orders/o1" }],
          }
        : { person: { href: null }, related: null, data: [{ value: "555-0100", href: null }] },
    );
  });
});

it("the load has each person, who left the team, and the cases of nobody", async () => {
  const team: TeamMember[] = [
    { id: "ana", name: "Ana", level: "lead" },
    { id: "leo", name: "Leo", level: "agent" },
    { id: "eva", name: "Eva", level: "agent" },
  ];
  const { qb, shop, call } = await api({ team: () => Promise.resolve(team) });
  // The first answer of the rejected ones is due in an hour, and the others in two.
  for (const person of ["u1", "u2", "u3"]) shop.order(person, "rejected");
  for (const person of ["u4", "u5"]) shop.order(person, "paying", ago(3 * hour));
  await runSupport(qb, ago(1.5 * hour));
  const [one, two, three, , five] = await incidentsIn(qb);
  const assign = (id: string | undefined, assignee: string) =>
    call("PUT", `/support/incidents/${id ?? ""}/assignee`, { assignee });
  await assign(one?.id, "leo");
  await assign(two?.id, "leo");
  await assign(three?.id, "eva");
  await assign(five?.id, "leo");
  await call("POST", `/support/incidents/${two?.id ?? ""}/resolve`, { reason: "Paid" });
  team.pop();
  const { data } = await call("GET", "/support/team");
  expect(data).toEqual({
    people: [
      { id: "leo", name: "Leo", open: 2, overdue: 1 },
      { id: "eva", name: "Eva", open: 1, overdue: 1 },
      { id: "ana", name: "Ana", open: 0, overdue: 0 },
      { id: null, name: null, open: 1, overdue: 0 },
    ],
  });
});
