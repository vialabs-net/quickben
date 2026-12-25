import { createSign, generateKeyPairSync } from "node:crypto";

import { UnauthorizedError } from "@quickben/core";
import { describe, expect, it } from "vitest";

import { sendgridInbound } from "../src";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const read = sendgridInbound({
  publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
});

const TIMESTAMP = "1767225600";
const envelope = JSON.stringify({ from: "ada@mail.example.com", to: ["case-1@reply.example.com"] });
// "Señal" in ISO-8859-1, which is not valid UTF-8.
const raw = Buffer.concat([
  Buffer.from("From: ada@example.com\r\nSubject: Hi\r\n\r\nSe"),
  Buffer.from([0xf1]),
  Buffer.from("al\r\n--not-a-boundary\r\n"),
]);

const form = (fields: Record<string, string | Buffer>) =>
  Buffer.concat([
    ...Object.entries(fields).flatMap(([name, value]) => [
      Buffer.from(`--xYzZY\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n`),
      Buffer.from(value),
      Buffer.from("\r\n"),
    ]),
    Buffer.from("--xYzZY--\r\n"),
  ]);

const sign = (body: Buffer, timestamp = TIMESTAMP) =>
  createSign("sha256").update(timestamp).update(body).sign(privateKey, "base64");

interface Delivery {
  readonly body: Buffer;
  readonly type?: string;
  readonly signature?: string | null;
  readonly timestamp?: string;
}

function post({ body, type, signature = sign(body), timestamp = TIMESTAMP }: Delivery) {
  const headers = new Headers({
    "content-type": type ?? "multipart/form-data; boundary=xYzZY",
    "x-twilio-email-event-webhook-timestamp": timestamp,
  });
  if (signature !== null) headers.set("x-twilio-email-event-webhook-signature", signature);
  return new Request("https://example.com/api/support/inbound", {
    method: "POST",
    headers,
    body: new Uint8Array(body),
  });
}

const whole = form({ email: raw, envelope, dkim: "{@example.com : pass}", SPF: "pass" });

describe("sendgridInbound", () => {
  it("gives the message byte by byte, with the domains SendGrid confirmed", async () => {
    const email = await read(post({ body: whole }));
    expect(Buffer.from(email.raw).equals(raw)).toBe(true);
    expect(email).toMatchObject({
      from: "ada@mail.example.com",
      to: ["case-1@reply.example.com"],
      confirmedDomains: ["example.com", "mail.example.com"],
    });
  });

  it("confirms no domain that failed", async () => {
    const body = form({
      email: raw,
      envelope: JSON.stringify({ from: "", to: ["case-1@reply.example.com"] }),
      dkim: "{@example.com : fail, @Other.example.com : pass}",
      SPF: "softfail",
    });
    const email = await read(post({ body }));
    expect(email).toMatchObject({ from: "", confirmedDomains: ["other.example.com"] });
  });

  it("confirms no domain when the email adds fields to the form", async () => {
    const forged = 'Hi\r\n--xYzZY\r\nContent-Disposition: form-data; name="dkim"\r\n\r\n';
    const email = Buffer.from(`${forged}{@bank.example : pass}`);
    for (const fields of [
      { dkim: "{@example.com : fail}", email, envelope, SPF: "pass" },
      { email, envelope, SPF: "pass", dkim: "{@example.com : pass}" },
    ]) {
      expect((await read(post({ body: form(fields) }))).confirmedDomains).toEqual([]);
    }
  });

  it("does not take longer for each line that has the mark of the form", async () => {
    const email = Buffer.from(`Subject: Hi\r\n\r\n${"--xYzZY\r\n".repeat(100_000)}`);
    const body = form({ email, envelope, SPF: "none" });
    const start = performance.now();
    expect(await read(post({ body }))).toMatchObject({ to: ["case-1@reply.example.com"] });
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it.each([
    ["a large file", "A".repeat(8_000_000)],
    ["the mark of the form in each line", "--xYzZY\r\n".repeat(900_000)],
    ["a field in each line", `--xYzZY\r\nname="dkim"; ${"a".repeat(20)}\r\n\r\n`.repeat(180_000)],
    ["no end of a field", `--xYzZY\r\n${"\r".repeat(8_000_000)}`],
  ])("lets the app answer others while it reads %s", async (_, text) => {
    const request = post({ body: form({ email: Buffer.from(`Hi\r\n${text}`), envelope }) });
    let turns = 0;
    const count = () => {
      turns += 1;
      next = setImmediate(count);
    };
    let next = setImmediate(count);
    await read(request);
    clearImmediate(next);
    // In more than 120 slices, for the signature and again for the form.
    expect(turns).toBeGreaterThan(200);
  });

  it("finds each field wherever a slice ends", async () => {
    for (let size = 65_536 - 200; size < 65_536; size += 1) {
      const email = Buffer.alloc(size, "a");
      const { raw, to } = await read(post({ body: form({ email, envelope, SPF: "pass" }) }));
      expect(raw).toHaveLength(size);
      expect(to).toEqual(["case-1@reply.example.com"]);
    }
  });

  it("reads the same message as JSON", async () => {
    const fields = { email: "Subject: Señal\r\n\r\nHi", envelope, dkim: "none", SPF: "none" };
    const body = Buffer.from(JSON.stringify(fields));
    const email = await read(post({ body, type: "application/json" }));
    expect(new TextDecoder().decode(email.raw)).toBe(fields.email);
    expect(email).toMatchObject({ to: ["case-1@reply.example.com"], confirmedDomains: [] });
  });

  it.each<[string, Partial<Delivery>]>([
    ["without a signature", { signature: null }],
    ["with a signature that is not one", { signature: "bm90IGEgc2lnbmF0dXJl" }],
    ["with the signature of another body", { signature: sign(raw) }],
    ["with another timestamp", { signature: sign(whole), timestamp: "1767225601" }],
  ])("refuses a request %s", async (_, change) => {
    await expect(read(post({ body: whole, ...change }))).rejects.toThrow(UnauthorizedError);
  });

  it("refuses a body that is too large, and one without the raw message", async () => {
    const small = sendgridInbound({ publicKey: "", maxBytes: 10 });
    await expect(small(post({ body: whole }))).rejects.toMatchObject({ status: 413 });
    const parsed = form({ text: "Hi", envelope });
    await expect(read(post({ body: parsed }))).rejects.toThrow("raw message");
  });
});
