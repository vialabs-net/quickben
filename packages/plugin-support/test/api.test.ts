import { memoryStorage } from "@quickben/core";
import { handleEndpointRequest } from "@quickben/core/http";
import { generateOpenApi } from "@quickben/openapi";
import { describe, expect, it } from "vitest";

import { textToDocument, updateCause } from "../src";

import { causeByCode, incidentsIn, onlyIncident } from "./read";
import { ana, outsider, setup } from "./setup";

import type { SupportChange, SupportOptions } from "../src";
import type { QuickbenUser } from "@quickben/core";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

async function api(support: Partial<SupportOptions> = {}) {
  const changes: SupportChange[] = [];
  const app = await setup({
    storage: memoryStorage(),
    support: {
      onChange: (change) => {
        changes.push(change);
      },
      canManage: ({ roles }) => roles?.includes("admin") === true,
      ...support,
    },
  });
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    user: QuickbenUser | null = ana,
  ) => {
    const isBytes = body instanceof Uint8Array;
    const request = new Request(`http://shop.example/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { body: isBytes ? Uint8Array.from(body) : JSON.stringify(body) }),
      headers: { "content-type": isBytes ? "image/png" : "application/json" },
    });
    const response = await handleEndpointRequest(app.config, request, { user });
    if (!response) throw new Error(`No endpoint for ${method} ${path}`);
    const type = response.headers.get("content-type") ?? "";
    const data = type.includes("json") ? ((await response.json()) as unknown) : null;
    return { status: response.status, data: data as Record<string, never>, response };
  };
  return { ...app, call, changes };
}

const body = textToDocument("Hi {{name}}");

describe("the API", () => {
  it("is for support only, all of it", async () => {
    const { config, call } = await api();
    const document = generateOpenApi(config);
    const routes = Object.entries(document.paths).flatMap(([path, item]) =>
      path.startsWith("/support/")
        ? Object.keys(item)
            .filter((method) => ["get", "post", "put", "patch", "delete"].includes(method))
            .map((method) => ({ method: method.toUpperCase(), path }))
        : [],
    );
    expect(routes.length).toBeGreaterThan(20);
    for (const { method, path } of routes) {
      if (path === "/support/images/{name}") continue;
      const url = path.replaceAll(/\{\w+\}/g, "x");
      const send = method === "GET" ? undefined : {};
      expect((await call(method, url, send, null)).status, `${method} ${path}`).toBe(401);
      expect((await call(method, url, send, outsider)).status, `${method} ${path}`).toBe(403);
    }
  });

  it("takes an incident from the first call to the reply", async () => {
    const { qb, shop, call, outbox, changes } = await api();
    shop.person("u1");
    const people = await call("GET", "/support/people?search=person");
    expect(people.data).toEqual({
      people: [{ id: "u1", name: "Person u1", detail: "u1@example.com" }],
    });
    expect((await call("GET", "/support/people?search=pe")).data).toEqual({ people: [] });
    const created = await call("POST", "/support/incidents", {
      process: "orders",
      person: "u1",
      summary: "Called us",
    });
    expect(created).toMatchObject({ status: 201, data: { number: 1 } });
    const { id } = await onlyIncident(qb);
    const at = `/support/incidents/${id}`;
    const again = await call("POST", "/support/incidents", {
      process: "orders",
      person: "u1",
      summary: "Called us",
    });
    expect(again).toMatchObject({
      status: 409,
      data: { error: { details: { reason: "already_open", number: 1, id } } },
    });
    const { id: cause } = await causeByCode(qb, "ORD-REJECTED");
    const steps: [string, string, object?][] = [
      ["PUT", `${at}/assignee`, { assignee: "leo" }],
      ["PUT", `${at}/status`, { status: "in_progress" }],
      ["PUT", `${at}/severity`, { severity: "high" }],
      ["PUT", `${at}/cause`, { cause }],
      ["PUT", `${at}/data/receipt`, { value: "R-1" }],
      ["POST", `${at}/notes`, { body: "Looks fine" }],
      ["POST", `${at}/handoff`, { resolver: "development", note: "Please check" }],
      ["PUT", `${at}/draft`, { channel: "email", subject: "Hi", body }],
      ["DELETE", `${at}/draft`],
      ["POST", `${at}/replies`, { channel: "email", subject: "Hi", body, requestKey: "request-1" }],
      ["POST", `${at}/resolve`, { reason: "Done" }],
      ["POST", `${at}/reopen`, { reason: "It failed again" }],
    ];
    for (const [method, path, input] of steps) {
      expect((await call(method, path, input)).status, `${method} ${path}`).toBe(200);
    }
    expect(outbox.messages).toHaveLength(1);
    const detail = await call("GET", at);
    expect(detail.data).toMatchObject({ number: 1, severity: "high", status: "new", reopened: 1 });
    const board = await call("GET", "/support/board");
    expect(board.data).toMatchObject({ total: 1, incidents: [{ id }] });
    expect(changes.map(({ operation, target }) => [operation, target])).toEqual([
      ["support.incident.create", id],
      ["support.incident.assign", id],
      ["support.incident.move", id],
      ["support.incident.severity", id],
      ["support.incident.cause", id],
      ["support.incident.datum", id],
      ["support.incident.note", id],
      ["support.incident.handoff", id],
      ["support.reply.send", id],
      ["support.incident.resolve", id],
      ["support.incident.reopen", id],
    ]);
    expect(changes[0]?.user).toEqual(ana);
  });

  it("writes to a group after a preview", async () => {
    const { qb, shop, call, outbox } = await api();
    for (const user of ["u1", "u2"]) {
      shop.person(user);
      await call("POST", "/support/incidents", { process: "orders", person: user, summary: "Hi" });
    }
    const incidents = (await incidentsIn(qb)).map(({ id }) => id);
    const reply = { channel: "email", subject: "Hi", body, incidents };
    expect((await call("POST", "/support/replies/preview", reply)).data).toMatchObject({
      recipients: [{ number: 1 }, { number: 2 }],
      sample: { subject: "Hi" },
    });
    const sent = await call("POST", "/support/replies", {
      ...reply,
      batch: "batch-001",
      confirmedRecipients: 2,
    });
    expect(sent.data).toMatchObject({ sent: 2, pending: 0 });
    expect(outbox.messages).toHaveLength(2);
  });

  it("edits the catalog and the permissions", async () => {
    const { qb, call } = await api();
    const list = await call("GET", "/support/causes");
    expect(list.data).toMatchObject({ causes: expect.any(Array) as unknown[] });
    const cause = {
      process: "orders",
      title: "Wrong address",
      firstResponseMinutes: 60,
      solutionMinutes: 600,
      replies: [{ name: "Ask", subject: "About your order", body }],
    };
    const created = await call("POST", "/support/causes", cause);
    expect(created.status).toBe(201);
    const { id } = await causeByCode(qb, "ORD-WRONG-ADDRESS");
    expect((await call("PATCH", `/support/causes/${id}`, { title: "Address" })).status).toBe(200);
    expect((await call("GET", `/support/causes/${id}`)).data).toMatchObject({
      title: "Address",
      replies: [{ id: expect.any(String) as string, name: "Ask", uses: 0 }],
      solutions: [],
    });
    const into = await causeByCode(qb, "ORD-REJECTED");
    const merged = await call("POST", `/support/causes/${id}/merge`, { into: into.id });
    expect(merged.data).toEqual({ moved: 0 });
    await expect(updateCause(qb, id, {})).rejects.toMatchObject({ reason: "merged" });

    const path = "/support/permissions/orders/resend";
    expect((await call("GET", "/support/permissions")).status).toBe(200);
    expect((await call("PUT", path, { mode: "automatic" })).status).toBe(403);
    const admin = { ...ana, roles: ["support", "admin"] };
    expect((await call("PUT", path, { mode: "automatic" }, admin)).status).toBe(200);
    expect((await call("GET", "/support/options", undefined, admin)).data).toMatchObject({
      user: { id: "ana", name: "Ana", canManage: true },
      processes: [
        { id: "orders", board: "steps" },
        { id: "returns", board: "status" },
      ],
      channels: [
        { id: "email", notice: null },
        { id: "sms", group: false },
      ],
      facts: [
        {
          key: "platform",
          values: {
            ios: { label: "iPhone", icon: "apple" },
            web: { label: "Website", icon: null },
          },
        },
        { key: "city" },
      ],
      workday: null,
      images: false,
    });
  });

  it("corrects a contact and sends a test to who writes", async () => {
    const { qb, shop, call, outbox } = await api();
    shop.person("u1", { platform: "symbian" });
    const incident = { process: "orders", person: "u1", summary: "Hi" };
    await call("POST", "/support/incidents", incident);
    const { id } = await onlyIncident(qb);
    expect((await call("PUT", `/support/incidents/${id}/contact`, {})).status).toBe(400);
    const email = "right@example.com";
    expect((await call("PUT", `/support/incidents/${id}/contact`, { email })).status).toBe(200);
    expect((await call("GET", "/support/board")).data).toMatchObject({
      incidents: [{ email, warnings: ["platform"] }],
    });
    const reply = { channel: "email", subject: "Hi", body, incident: id };
    const test = await call("POST", "/support/replies/test", reply);
    expect(test.data).toEqual({ to: "ana@shop.example", error: null });
    expect(outbox.messages[0]?.to).toMatchObject([{ address: "ana@shop.example" }]);
    const noEmail = { id: "leo", roles: ["support"] };
    expect((await call("POST", "/support/replies/test", reply, noEmail)).status).toBe(400);
  });

  it("refuses a message with nodes it does not know, or without a request key", async () => {
    const { qb, shop, call, outbox } = await api();
    shop.person("u1");
    await call("POST", "/support/incidents", { process: "orders", person: "u1", summary: "Hi" });
    const { id } = await onlyIncident(qb);
    const reply = { channel: "email", subject: "Hi", body, requestKey: "request-1" };
    const html = { type: "doc", content: [{ type: "html", attrs: { html: "<b>x</b>" } }] };
    for (const wrong of [{ body: html }, { body: "<b>x</b>" }, { requestKey: undefined }]) {
      const sent = await call("POST", `/support/incidents/${id}/replies`, { ...reply, ...wrong });
      expect(sent.status).toBe(400);
    }
    expect(outbox.messages).toHaveLength(0);
  });

  it("keeps the images of the emails, and only images", async () => {
    const { call } = await api({ images: { publicUrl: "https://shop.example/api/" } });
    const { status, data } = await call("POST", "/support/images", PNG);
    expect(status).toBe(201);
    const { url } = data as unknown as { url: string };
    expect(url).toMatch(/^https:\/\/shop\.example\/api\/support\/images\/[\da-f-]{36}\.png$/);
    const path = url.replace("https://shop.example/api", "");
    const { response } = await call("GET", path, undefined, null);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    const page = new TextEncoder().encode("<svg onload=alert(1)>");
    expect((await call("POST", "/support/images", page)).status).toBe(400);
    expect((await call("GET", "/support/images/..%2Fsecret", undefined, null)).status).toBe(404);
  });

  it("has no images until the app says where they are read", async () => {
    const { call } = await api();
    expect((await call("POST", "/support/images", PNG)).status).toBe(404);
  });

  it("does not open its collections, not even to administrators", async () => {
    const { qb } = await api();
    const read = qb.find("support-incidents", {}, { user: { ...ana, roles: ["admin"] } });
    await expect(read).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
