import { ConflictError, NotFoundError, UnauthorizedError } from "@quickben/core";
import { handleEndpointRequest } from "@quickben/core/http";
import { generateOpenApi } from "@quickben/openapi";
import { getFiles } from "@quickben/plugin-files";
import { describe, expect, it, vi } from "vitest";

import { runSupport, textToDocument, updateCause } from "../src";

import { mailTo } from "./mail";
import { causeByCode, eventsIn, onlyIncident, typesIn } from "./read";
import { ana, heif, images, inbox, outsider, PNG, setup } from "./setup";

import type { SupportChange, SupportOptions } from "../src";
import type { ReceivedData } from "../src/records";
import type { InboundEmail, QuickbenUser } from "@quickben/core";

async function api(support: Partial<SupportOptions> = {}) {
  const changes: SupportChange[] = [];
  const app = await setup({
    support: {
      onChange: (change) => {
        changes.push(change);
      },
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
    const { config, call } = await api({ inbox });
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
      if (path === "/support/images/{id}" || path === "/support/inbound") continue;
      const url = path.replaceAll(/\{\w+\}/g, "x");
      const send = method === "GET" ? undefined : {};
      expect((await call(method, url, send, null)).status, `${method} ${path}`).toBe(401);
      expect((await call(method, url, send, outsider)).status, `${method} ${path}`).toBe(403);
    }
  });

  it("receives emails from the provider, and gives their files to support only", async () => {
    const read = vi.fn<(req: Request) => Promise<InboundEmail>>();
    const { qb, shop, call, outbox } = await api({ inbox: { ...inbox, read } });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    const reply = { channel: "email", subject: "Hi", body, requestKey: "request-1" };
    await call("POST", `/support/incidents/${id}/replies`, reply);
    const receive = () => call("POST", "/support/inbound", {}, null);

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "What Ada wrote";
    const cause = Object.assign(new Error(secret), { code: "22P02", detail: secret });
    for (const error of [
      new UnauthorizedError("The signature is not valid"),
      new ConflictError(secret),
      new NotFoundError(secret),
      new Error(`Failed query, params: ${secret}`, { cause }),
    ]) {
      read.mockRejectedValueOnce(error);
      const { status, data } = await receive();
      expect(status).toBe(503);
      expect(JSON.stringify(data)).not.toContain(secret);
    }
    const said = "[quickben] support: an email was not received:";
    expect(spy.mock.calls).toEqual([
      [`${said} UnauthorizedError UNAUTHORIZED`],
      [`${said} ConflictError CONFLICT`],
      [`${said} NotFoundError NOT_FOUND`],
      [`${said} Error Error 22P02`],
    ]);
    spy.mockRestore();
    expect(await typesIn(qb)).not.toContain("received");

    const name = 'a "photo" ñ.png';
    const address = outbox.messages[0]?.replyTo[0]?.address ?? "";
    const photo = { name: "IMG_0001.HEIC", bytes: heif() };
    const sent = [{ name, bytes: PNG, type: "text/html" }, photo];
    read.mockResolvedValue(mailTo(address, { files: sent }));
    expect(await receive()).toMatchObject({ status: 200, data: { result: "saved" } });
    expect(await receive()).toMatchObject({ status: 200, data: { result: "repeated" } });

    const [event] = (await eventsIn(qb)).filter(({ type }) => type === "received");
    const { files } = event?.data as unknown as ReceivedData;
    const path = `/support/incidents/${id}/files/${files[0]?.file ?? ""}`;
    const { status, response } = await call("GET", path);
    expect(status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/png",
      "content-disposition": "attachment; filename*=UTF-8''a%20%22photo%22%20%C3%B1.png",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    const heic = await call("GET", path.replace(files[0]?.file ?? "", files[1]?.file ?? ""));
    expect(new Uint8Array(await heic.response.arrayBuffer())).toEqual(photo.bytes);
    expect(Object.fromEntries(heic.response.headers)).toMatchObject({
      "content-type": "image/heic",
      "content-disposition": "attachment; filename*=UTF-8''IMG_0001.HEIC",
      "x-content-type-options": "nosniff",
    });
    expect((await call("GET", path, undefined, null)).status).toBe(401);
    expect((await call("GET", path, undefined, outsider)).status).toBe(403);
    // Not the files of another case, nor the ones that no email brought.
    expect((await call("GET", path.replace(id, "other"))).status).toBe(404);
    const { id: loose } = await getFiles(qb).put({ kind: "support-attachment", name, bytes: PNG });
    expect((await call("GET", `/support/incidents/${id}/files/${loose}`)).status).toBe(404);
  });

  it("does not receive emails without the option `inbox`", async () => {
    const { config } = await api();
    expect(Object.keys(generateOpenApi(config).paths)).not.toContain("/support/inbound");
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
      ["PUT", `${at}/status`, { status: "waiting" }],
      ["PUT", `${at}/review`, { review: "week" }],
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
    expect(detail.data).toMatchObject({ number: 1, severity: "high", reopened: 1 });
    const board = await call("GET", "/support/board");
    expect(board.data).toMatchObject({ total: 1, incidents: [{ id }] });
    expect(changes.map(({ operation, target }) => [operation, target])).toEqual([
      ["support.incident.create", id],
      ["support.incident.assign", id],
      ["support.incident.move", id],
      ["support.incident.severity", id],
      ["support.incident.move", id],
      ["support.incident.review", id],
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

  it("answers that a message left even when the app fails to keep a trace", async () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const { qb, shop, call, outbox } = await api({
      onChange: () => Promise.reject(new Error("The audit log is down")),
    });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    const reply = { channel: "email", subject: "Hi", body };
    const one = { ...reply, requestKey: "request-1" };
    const sent = await call("POST", `/support/incidents/${id}/replies`, one);
    expect(sent).toMatchObject({ status: 200, data: { state: "sent" } });
    const group = { ...reply, batch: "batch-001", incidents: [id], confirmedRecipients: 1 };
    const all = await call("POST", "/support/replies", group);
    expect(all).toMatchObject({ status: 200, data: { people: [{ state: "sent" }] } });
    const other = { ...one, subject: "Another subject" };
    expect((await call("POST", `/support/incidents/${id}/replies`, other)).status).toBe(409);
    expect(outbox.messages).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it("edits the catalog and says what the screens need", async () => {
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
    expect((await call("GET", "/support/options")).data).toMatchObject({
      user: { id: "ana", name: "Ana" },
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
      incidents: [{ email, warnings: [{ key: "platform", label: "Old phone" }] }],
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
    const { call } = await api({ images });
    const { status, data } = await call("POST", "/support/images", PNG);
    expect(status).toBe(201);
    const { url } = data as unknown as { url: string };
    expect(url).toMatch(/^https:\/\/shop\.example\/api\/support\/images\/[\da-f-]{36}$/);
    const path = url.replace("https://shop.example/api", "");
    const { response } = await call("GET", path, undefined, null);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    const page = new TextEncoder().encode("<svg onload=alert(1)>");
    expect((await call("POST", "/support/images", page)).status).toBe(400);
    expect((await call("POST", "/support/images", heif())).status).toBe(400);
    expect((await call("GET", "/support/images/nothing", undefined, null)).status).toBe(404);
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
