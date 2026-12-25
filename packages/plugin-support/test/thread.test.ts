/** The thread that reads the emails, also when it fails or is not there. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readInTurn } from "../src/mail-reader";

import { mailTo, rawMail } from "./mail";
import { PNG } from "./setup";

import type { MailInput } from "./mail";
import type { InboundEmail } from "@quickben/core";
import type * as Threads from "node:worker_threads";

/** `code` runs in the thread in place of the reader, and `file` in place of its file. */
const threads = vi.hoisted(() => ({
  code: null as string | null,
  file: null as URL | null,
  started: 0,
  open: 0,
  most: 0,
  memory: undefined as number | undefined,
}));

vi.mock("node:worker_threads", async (load) => {
  const actual = await load<typeof Threads>();
  class Worker extends actual.Worker {
    constructor(file: URL, options: Threads.WorkerOptions) {
      super(threads.code ?? threads.file ?? file, { ...options, eval: threads.code !== null });
      threads.started += 1;
      threads.open += 1;
      threads.most = Math.max(threads.most, threads.open);
      threads.memory = this.resourceLimits?.maxOldGenerationSizeMb;
      this.on("exit", () => (threads.open -= 1));
    }

    /** The app is busy meanwhile, so an answer and an error of `code` arrive together. */
    override postMessage(...input: Parameters<Threads.Worker["postMessage"]>) {
      super.postMessage(...input);
      if (threads.code) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  return { ...actual, Worker };
});

const domain = "reply.example.com";
const read = (email: InboundEmail) => readInTurn(email, domain);
const email = (input: Omit<MailInput, "to"> = {}) => mailTo(`hello@${domain}`, input);
const large = "a".repeat(100_000);
let said: string[] = [];

beforeEach(() => {
  Object.assign(threads, { code: null, file: null, started: 0, open: 0, most: 0 });
  said = [];
  vi.spyOn(console, "error").mockImplementation((message: string) => {
    said.push(message);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(threads.open).toBe(0);
});

describe("the emails", () => {
  it("are read in a thread, one at a time and in order", async () => {
    const order: string[] = [];
    const texts = ["one", "two", "three"];
    await Promise.all(
      texts.map(async (text) => {
        const input = email({ text, files: [{ name: "a.png", bytes: PNG }] });
        // A function cannot go to a thread, and the reader of a provider can add one.
        const mail = await read(Object.assign(input, { accept: () => null }));
        expect(mail.files).toEqual([{ name: "a.png", bytes: PNG }]);
        order.push(mail.body);
      }),
    );
    expect(order).toEqual(texts);
    expect(threads).toMatchObject({ started: 3, most: 1, memory: 512 });
    expect(said).toEqual([]);
  });

  it("over a limit are refused, until the others are read", async () => {
    const results = await Promise.allSettled(Array.from({ length: 13 }, () => read(email())));
    const refused = results.filter(({ status }) => status === "rejected");
    expect(refused).toHaveLength(3);
    expect(refused[0]).toMatchObject({ reason: { name: "QuotaExceededError" } });
    expect(await read(email())).toMatchObject({ body: "It works now" });
  });

  it("move to the thread without a copy, but a small one can share its memory", async () => {
    const one = email({ text: large });
    await read(one);
    expect(one.raw).toHaveLength(0);
    const shared = Buffer.concat([Buffer.from("before"), email().raw, Buffer.from("after")]);
    const small = await read({ ...email(), raw: shared.subarray(6, -5) });
    expect(small).toMatchObject({ body: "It works now" });
    expect(shared.toString("latin1")).toMatch(/^before[^]+after$/);
  });

  it("with more than 1000 parts are not read", async () => {
    const withParts = (count: number) => ({
      ...email(),
      raw: Buffer.from(
        `From: ada@example.com\r\nSubject: Help\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n${"--x\r\n\r\nHi\r\n".repeat(count)}--x--`,
      ),
    });
    expect(await read(withParts(900))).toMatchObject({ isUnreadable: false });
    const mail = await read(withParts(1000));
    expect(mail).toMatchObject({ isUnreadable: true, from: "ada@example.com", subject: "Help" });
    expect(said).toEqual(["[quickben] support: an email could not be read: Error EMAXPARTCOUNT"]);
  });
});

describe("a thread", () => {
  const onEmail = (code: string) => `
    const { parentPort } = require("node:worker_threads");
    parentPort.once("message", () => { ${code} });
    parentPort.postMessage("ready");`;

  it.each([
    ["fails", `throw new TypeError("A bug")`, "TypeError"],
    ["ends", "process.exit(1)", "TimeoutError"],
    ["never ends", "for (;;);", "TimeoutError"],
    [
      "needs too much memory",
      "const all = []; for (;;) all.push(Array(100_000).fill(0.5));",
      "ERR_WORKER_OUT_OF_MEMORY",
    ],
  ])("that %s loses the text, but not the sender and the next email", async (_, code, reason) => {
    threads.code = onEmail(code);
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const limits = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(ms));
    if (reason === "TimeoutError") {
      limits.mockImplementationOnce((ms) => timeout(ms)).mockImplementationOnce(() => timeout(300));
    }
    const raw = rawMail({ to: "", subject: "Señal", text: large });
    expect(await read({ ...email(), raw })).toMatchObject({
      from: "u1@example.com",
      subject: "Señal",
      text: "",
      isUnreadable: true,
    });
    expect(said).toEqual([expect.stringMatching(`an email could not be read: .*${reason}`)]);
    threads.code = null;
    expect(await read(email())).toMatchObject({ body: "It works now", isUnreadable: false });
  });

  it("that fails after its answer does not stop the app", async () => {
    threads.code = onEmail(`parentPort.postMessage({ body: "Hi" }); throw new Error("Late")`);
    expect(await read(email())).toEqual({ body: "Hi" });
  });

  it("that a bundler left out is not needed", async () => {
    threads.file = new URL("nowhere.mjs", import.meta.url);
    expect(await read(email({ text: `Hi\n${large}` }))).toMatchObject({ isUnreadable: false });
    const reason = "the emails are read without a thread: Error ERR_MODULE_NOT_FOUND";
    expect(said).toEqual([`[quickben] support: ${reason}`]);
  });

  it("is not needed on a server that has none", async () => {
    const input = email({ files: [{ name: "a.png", bytes: PNG }] });
    const mail = await read(input);
    vi.resetModules();
    vi.doMock("node:worker_threads", () => ({ Worker: undefined }));
    const { readInTurn: readHere } = await import("../src/mail-reader");
    expect(await readHere(input, domain)).toEqual(mail);
    expect(threads.started).toBe(1);
    expect(said).toHaveLength(1);
  });
});
