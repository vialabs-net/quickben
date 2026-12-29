/** The emails to the team about deadlines that passed, on every kind of database. */
import { memoryEmail } from "@quickben/core";
import { describe, expect, it, vi } from "vitest";

import { assignIncident, closeIncident, runSupport, sendReply, textToDocument } from "../src";
import { LEAVING_MS } from "../src/store";

import { databases } from "./databases";
import { incidentsIn } from "./read";
import { actor, breakable, refusing, setup } from "./setup";

import type { SupportOptions, TeamMember } from "../src";
import type { EmailAdapter } from "@quickben/core";

const minute = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * minute);

const team: TeamMember[] = [
  { id: "ana", name: "Ana", email: "ana@team.example", level: "lead" },
  { id: "eva", name: "Eva", email: "eva@team.example", level: "lead" },
  { id: "leo", name: "Leo", email: "leo@team.example", level: "agent" },
  { id: "max", name: "Max", email: "max@team.example", level: "agent" },
  { id: "sam", name: "Sam", level: "lead" },
];

describe.each(databases("support_overdue"))("on %s", (_name, connect) => {
  /** Leo has the case of `u1`, and nobody the one of `u2`. Their first answer is due in an hour. */
  const start = async (support: Partial<SupportOptions> = {}, email?: EmailAdapter) => {
    const { db, limit } = breakable(await connect());
    const mails = memoryEmail({ from: "Acme <support@example.com>" });
    const app = await setup({
      db,
      support: {
        team: () => Promise.resolve(team),
        overdueEmails: { url: "https://shop.example/support/", email: email ?? mails },
        ...support,
      },
    });
    app.shop.person("u1", { name: "Ada Lovelace" });
    app.shop.order("u1", "rejected");
    app.shop.order("u2", "rejected");
    await runSupport(app.qb);
    const [first, second] = await incidentsIn(app.qb);
    if (!first || !second) throw new Error("There are no cases");
    await assignIncident(app.qb, first.id, "leo", actor);
    const subjects = () =>
      mails.messages
        .map(({ to, subject }) => `${to[0]?.address ?? ""}: ${subject}`)
        .toSorted((a, b) => a.localeCompare(b));
    return { ...app, limit, mails, subjects, first, second };
  };

  it("tells the leads about every case, and an agent about their own, in one email each", async () => {
    const { qb, mails, subjects, outbox, first } = await start();
    expect((await runSupport(qb, later(30))).overdueEmails).toBe(0);
    expect(subjects()).toEqual([]);
    const run = await runSupport(qb, later(61));
    expect(run).toMatchObject({ missedDeadlines: 2, overdueEmails: 3 });
    expect(subjects()).toEqual([
      "ana@team.example: 2 overdue cases",
      "eva@team.example: 2 overdue cases",
      "leo@team.example: 1 overdue case",
    ]);
    const own = mails.messages.find(({ to }) => to[0]?.address === "leo@team.example");
    expect(own?.text).toMatch(
      new RegExp(
        [
          "^#1 Ada Lovelace",
          "The payment was rejected",
          String.raw`Due: \w+ \d+, \d+, \d+:\d+\s[AP]M`,
          "Assigned to: Leo",
          `https://shop.example/support/incidents/${first.id}$`,
        ].join("\n"),
      ),
    );
    expect(own?.html).toContain("<strong>#1 Ada Lovelace</strong><br>The payment was rejected<br>");
    expect(own?.html).toContain(`href="https://shop.example/support/incidents/${first.id}"`);
    expect(own?.headers).toMatchObject({ "Auto-Submitted": "auto-generated" });
    const every = mails.messages.find(({ to }) => to[0]?.address === "ana@team.example");
    expect(every?.text).toContain("Assigned to: nobody");
    expect(every?.html?.match(/Open the case/g)).toHaveLength(2);
    // The people of the cases never get anything from a run.
    expect(outbox.messages).toEqual([]);
  });

  it("does not repeat an email, and tells about the next deadline", async () => {
    const { qb, subjects, mails, second } = await start();
    await runSupport(qb, later(61));
    expect(mails.messages).toHaveLength(3);
    expect(await runSupport(qb, later(66))).toMatchObject({ overdueEmails: 0 });
    await closeIncident(qb, second.id, "Paid", actor);
    // The solution of the first case was due in a day.
    await runSupport(qb, later(25 * 60));
    expect(subjects()).toEqual([
      "ana@team.example: 1 overdue case",
      "ana@team.example: 2 overdue cases",
      "eva@team.example: 1 overdue case",
      "eva@team.example: 2 overdue cases",
      "leo@team.example: 1 overdue case",
      "leo@team.example: 1 overdue case",
    ]);
  });

  it("runs at the same time tell each person about each case once", async () => {
    const { qb, shop, mails } = await start();
    for (let index = 3; index < 9; index += 1) shop.order(`u${String(index)}`, "rejected");
    await runSupport(qb);
    const now = later(61);
    await Promise.all([1, 2, 3, 4].map(() => runSupport(qb, now)));
    const cases = (address: string) =>
      mails.messages
        .filter(({ to }) => to[0]?.address === address)
        .flatMap(({ text }) => text?.match(/^#\d+/gm) ?? [])
        .toSorted((a, b) => a.localeCompare(b));
    const all = Array.from({ length: 8 }, (_, index) => `#${String(index + 1)}`);
    expect(cases("ana@team.example")).toEqual(all);
    expect(cases("eva@team.example")).toEqual(all);
    expect(cases("leo@team.example")).toEqual(["#1"]);
  });

  it("sends again only the email that did not leave", async () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const { email, outbox: sent, refused } = refusing("eva@team.example");
    const { qb } = await start({}, email);
    expect(await runSupport(qb, later(61))).toMatchObject({ overdueEmails: 2 });
    expect(sent.messages).toHaveLength(2);
    refused.clear();
    expect(await runSupport(qb, later(66))).toMatchObject({ overdueEmails: 1 });
    expect(sent.messages.at(-1)).toMatchObject({
      to: [{ address: "eva@team.example" }],
      subject: "2 overdue cases",
    });
    expect(await runSupport(qb, later(71))).toMatchObject({ overdueEmails: 0 });
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("leaves out what was answered or assigned to another person before the email left", async () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const { email, outbox: sent, refused } = refusing("leo@team.example");
    refused.add("ana@team.example");
    const { qb, first, second } = await start({}, email);
    await runSupport(qb, later(61));
    refused.clear();
    await assignIncident(qb, first.id, "max", actor);
    const reply = { channel: "email", subject: "Hi", body: textToDocument("Hi") };
    await sendReply(qb, second.id, reply, "request-1", actor);
    await runSupport(qb, later(66));
    expect(sent.messages.map(({ to, subject }) => [to[0]?.address, subject])).toEqual([
      ["eva@team.example", "2 overdue cases"],
      ["ana@team.example", "1 overdue case"],
    ]);
    error.mockRestore();
  });

  it("a run that stopped does not lose the emails", async () => {
    let isStopping = true;
    const mails = memoryEmail({ from: "Acme <support@example.com>" });
    const { qb } = await start(
      {},
      {
        name: "stopping",
        send: (mail) =>
          isStopping ? Promise.reject(new Error("The server stopped")) : mails.send(mail),
      },
    );
    await expect(runSupport(qb, later(61))).rejects.toThrow("The server stopped");
    isStopping = false;
    expect(await runSupport(qb, later(66))).toMatchObject({ overdueEmails: 0 });
    expect(await runSupport(qb, later(62 + LEAVING_MS / minute))).toMatchObject({
      overdueEmails: 3,
    });
    expect(mails.messages).toHaveLength(3);
  });

  it("writes to nobody without the option", async () => {
    const { qb, mails, outbox } = await start({ overdueEmails: undefined });
    expect(await runSupport(qb, later(61))).toMatchObject({ missedDeadlines: 2, overdueEmails: 0 });
    expect([...mails.messages, ...outbox.messages]).toEqual([]);
  });
});

it("writes in the language of the emails", async () => {
  const mails = memoryEmail({ from: "Acme <support@example.com>" });
  const { qb, shop } = await setup({
    support: {
      brand: { name: "Acme", lang: "es" },
      team: () => Promise.resolve(team.slice(0, 1)),
      overdueEmails: { url: "https://shop.example/support", email: mails },
    },
  });
  shop.order("u1", "rejected");
  await runSupport(qb);
  await runSupport(qb, later(61));
  expect(mails.messages[0]).toMatchObject({ subject: "1 caso vencido" });
  expect(mails.messages[0]?.text).toMatch(/Venció: .+\nResponsable: nadie\nhttps:/);
});
