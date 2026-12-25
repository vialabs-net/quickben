// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  closeIncident,
  defaultVariables,
  receiveEmail,
  runSupport,
  saveDatum,
  sendReply,
  textToDocument,
  updateCause,
} from "../src";

import { choose, click, leave, openConsole, press, seen, threePeople, type } from "./console";
import { mailTo } from "./mail";
import { causeByCode, incidentsIn } from "./read";
import { actor, ago, breakable, hour, inbox, refusing, sentTo } from "./setup";

import type { IncidentRecord } from "../src";
import type { OpenOptions } from "./console";
import type { Shop } from "./setup";

const four = (shop: Shop) => {
  threePeople(shop);
  shop.person("hedy", { name: "Hedy Lamarr" });
  shop.person("tim", { name: "Tim Lee", email: null });
  shop.order("hedy", "rejected", ago(hour));
  shop.order("tim", "rejected", ago(hour));
};

async function openGroup(options: OpenOptions = {}) {
  const app = await openConsole({ fill: four, ...options });
  const { id } = await causeByCode(app.qb, "ORD-REJECTED");
  act(() => {
    app.go(`/group?cause=${id}`);
  });
  return app;
}

const box = (name: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const sendTo = (count: number) =>
  press("button", `Send to ${String(count)} ${count === 1 ? "person" : "people"}`);
const confirm = async (count: number) => {
  await sendTo(count);
  const dialog = await screen.findByRole("dialog", { name: /^Send \d emails?\?$/ });
  click("button", count === 1 ? "Send 1 email" : `Send ${String(count)} emails`, dialog);
  await leave();
};
const side = () => screen.getByRole("complementary", { name: "People and preview" });
const row = (name: string) => within(side()).getByText(name).closest("li") ?? document.body;
describe("the message for a group", () => {
  it("goes to the people support chose, one email each, after seeing who they are", async () => {
    const { outbox, qb } = await openGroup();
    await screen.findByRole("heading", { name: "4 people with the same cause" });
    await within(row("Tim Lee")).findByText("Without an email");
    expect(box(/^Tim Lee/).disabled).toBe(true);
    fireEvent.click(box(/^Grace Hopper/));
    await seen("2 of 4 chosen");
    await sendTo(2);
    const dialog = await screen.findByRole("dialog", { name: "Send 2 emails?" });
    expect(dialog.textContent).toContain("ada@example.com");
    expect(dialog.textContent).not.toContain("grace@example.com");
    expect(dialog.textContent).toContain("Tim Lee (without an email)");
    click("button", "Send 2 emails", dialog);
    await seen("Sending 2 emails…");
    click("button", "Undo");
    await screen.findByRole("textbox", { name: "Message" });
    await leave();
    expect(outbox.messages).toHaveLength(0);

    await confirm(2);
    await seen("2 emails sent");
    expect(sentTo(outbox)).toEqual(["ada@example.com", "hedy@example.com"]);
    expect(outbox.messages[0]?.text).toContain("Hi ");
    const waiting = (await incidentsIn(qb)).filter(({ status }) => status === "waiting");
    expect(waiting).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "People" })).toBeTruthy();
    expect(within(side()).queryByRole("tab")).toBeNull();
  });

  it("shows the message of each person, and sends a test", async () => {
    const { outbox } = await openGroup();
    await within(await screen.findByRole("list")).findByText("Without an email");
    click("tab", "Preview", side());
    await screen.findByTitle("Preview");
    await seen("1 of 4");
    click("button", "Previous person");
    await seen("4 of 4");
    click("button", "Next person");
    await seen("1 of 4");
    click("button", "Send a test");
    await seen("The test was sent to ana@shop.example");
    expect(outbox.messages).toHaveLength(1);
    await choose("Suggested replies", "Start with a blank page", "menuitem");
    const [button] = screen.getAllByRole<HTMLButtonElement>("button", { name: /^Send to/ });
    expect(button?.disabled).toBe(true);
    click("tab", "People", side());
    fireEvent.click(box(/chosen$/));
    await seen("0 of 4 chosen");
    click("tab", "Preview", side());
    await seen("Nobody would get this email.");
  });

  it("corrects in place who cannot get it", async () => {
    const closed = refusing("ada@example.com");
    const receipt = { label: "Receipt", value: ({ data }: IncidentRecord) => data.receipt?.value };
    await openGroup({
      email: closed.email,
      support: {
        variables: { ...defaultVariables, receipt, order: { label: "Order", value: () => "o1" } },
      },
      before: async ({ qb }) => {
        const { id, replies } = await causeByCode(qb, "ORD-REJECTED");
        const [reply] = replies;
        const body = textToDocument("Your receipt is {{receipt}}.");
        if (reply) await updateCause(qb, id, { replies: [{ ...reply, body }] });
        for (const incident of await incidentsIn(qb)) {
          if (incident.name === "Ada Lovelace") {
            const message = { channel: "email", subject: "Hello", body: textToDocument("Hello") };
            await sendReply(qb, incident.id, message, "r1", actor);
          }
          if (incident.name !== "Hedy Lamarr") {
            await saveDatum(qb, incident.id, "receipt", "R-1", actor);
          }
        }
      },
    });
    await seen("Their email bounced");
    expect(within(row("Hedy Lamarr")).getByText("Missing: Receipt")).toBeTruthy();
    await seen("1 of 4 chosen");

    const correct = async (name: string, button: string, label: string, value: string) => {
      click("button", button, row(name));
      const dialog = await screen.findByRole("dialog");
      type(label, value);
      click("button", "Save", dialog);
      await waitFor(() => {
        expect(box(new RegExp(`^${name}`)).checked).toBe(true);
      });
    };
    await correct("Tim Lee", "Add", "Email", "tim@example.com");
    await correct("Ada Lovelace", "Correct", "Email", "ada@new.example");
    await correct("Hedy Lamarr", "Complete", "Receipt", "R-2");
    await seen("4 of 4 chosen");
    await confirm(4);
    await seen("4 emails sent");
    expect(sentTo(closed.outbox)).toEqual([
      "ada@new.example",
      "grace@example.com",
      "hedy@example.com",
      "tim@example.com",
    ]);
  });

  it("tells which ones failed, and tries only those again", async () => {
    const { email, outbox, refused } = refusing("hedy@example.com");
    await openGroup({ email });
    await within(await screen.findByRole("list")).findByText("Without an email");
    await confirm(3);
    await seen("2 emails sent and 1 was not sent");
    const again = () => screen.getByRole<HTMLButtonElement>("button", { name: "Try again" });
    await waitFor(() => {
      expect(again().disabled).toBe(true);
    });
    refused.clear();
    click("button", "Correct", row("Hedy Lamarr"));
    const dialog = await screen.findByRole("dialog");
    type("Email", "hedy@new.example");
    click("button", "Save", dialog);
    await waitFor(() => {
      expect(again().disabled).toBe(false);
    });
    fireEvent.click(again());
    await leave();
    await seen("3 emails sent");
    expect(sentTo(outbox)).toEqual(["ada@example.com", "grace@example.com", "hedy@new.example"]);
  });

  it("shows who is left when the server stops half way, and goes on with them", async () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const { db, limit } = breakable();
    const { outbox } = await openGroup({ db });
    await within(await screen.findByRole("list")).findByText("Without an email");
    await sendTo(3);
    const dialog = await screen.findByRole("dialog", { name: "Send 3 emails?" });
    click("button", "Send 3 emails", dialog);
    await seen("Sending 3 emails…");
    limit.left = 1;
    await leave();
    await seen("0 emails sent");
    expect(within(side()).getAllByText("Not sent yet")).toHaveLength(2);
    expect(within(side()).getAllByText("Not confirmed")).toHaveLength(1);
    expect(within(side()).queryByText("Sent")).toBeNull();
    limit.left = Infinity;
    click("button", "Continue");
    await seen("2 emails sent");
    expect(within(side()).getAllByText("Not confirmed")).toHaveLength(1);
    expect(sentTo(outbox)).toEqual(["ada@example.com", "grace@example.com", "hedy@example.com"]);
    error.mockRestore();
  });

  it("goes on with the same request when the answer is lost", async () => {
    const { network, outbox } = await openGroup();
    await within(await screen.findByRole("list")).findByText("Without an email");
    network.isLosing = true;
    await confirm(3);
    await screen.findByRole("button", { name: "Continue" });
    expect(within(side()).queryByText("Sent")).toBeNull();
    network.isLosing = false;
    click("button", "Continue");
    await seen("3 emails sent");
    expect(outbox.messages).toHaveLength(3);
  });

  it("is for the people seen when it was opened", async () => {
    const { qb, shop, outbox } = await openGroup();
    await seen("3 of 4 chosen");
    shop.order("linus", "rejected", ago(hour));
    shop.person("late", { name: "Late Comer" });
    shop.order("late", "rejected", ago(hour));
    await runSupport(qb);
    fireEvent.click(box(/^Grace Hopper/));
    const [ada] = await incidentsIn(qb);
    if (ada) await closeIncident(qb, ada.id, "Done", actor);
    act(() => {
      globalThis.dispatchEvent(new Event("focus"));
    });
    await within(row("Ada Lovelace")).findByText("Already resolved");
    expect(screen.queryByText("Late Comer")).toBeNull();
    await seen("1 of 4 chosen");
    await confirm(1);
    await seen("1 email sent");
    expect(sentTo(outbox)).toEqual(["hedy@example.com"]);
  });

  it("leaves unmarked who already has a message", async () => {
    await openGroup({
      before: async ({ qb }) => {
        const [ada] = await incidentsIn(qb);
        const message = { channel: "email", subject: "Hello", body: textToDocument("Hello") };
        if (ada) await sendReply(qb, ada.id, message, "r1", actor);
      },
    });
    await seen("Already written to");
    expect(box(/^Ada Lovelace/).checked).toBe(false);
    expect(box(/^Hedy Lamarr/).checked).toBe(true);
  });

  it("leaves out who wrote and waits for an answer", async () => {
    await openGroup({
      support: { inbox },
      before: async ({ qb, outbox }) => {
        const [ada] = await incidentsIn(qb);
        const message = { channel: "email", subject: "Hello", body: textToDocument("Hello") };
        if (ada) await sendReply(qb, ada.id, message, "r1", actor);
        await receiveEmail(qb, mailTo(outbox.messages[0]?.replyTo[0]?.address ?? ""));
      },
    });
    await seen("Wrote and waits for an answer");
    expect(box(/^Ada Lovelace/).disabled).toBe(true);
  });

  it("says when nobody is left", async () => {
    const { go } = await openGroup({
      before: async ({ qb }) => {
        for (const { id } of await incidentsIn(qb)) await closeIncident(qb, id, "Done", actor);
      },
    });
    await seen("Nobody has this cause now");
    click("link", "See the cause");
    await screen.findByRole("heading", { name: "The payment was rejected" });
    act(() => {
      go("/group");
    });
    expect(await seen("This cause does not exist")).toBeTruthy();
  });
});
