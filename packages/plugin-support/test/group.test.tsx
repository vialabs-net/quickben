// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { closeIncident, sendReply, textToDocument } from "../src";

import { choose, click, openConsole, press, refusing, seen, threePeople } from "./console";
import { causeByCode, incidentsIn } from "./read";
import { actor, ago, hour } from "./setup";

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
  return { ...app, cause: id };
}

const box = (name: RegExp) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const review = (count: number) => press("button", `Review and send to ${String(count)}`);

describe("the message for a group", () => {
  it("goes to the people support chose, one email each, after seeing who they are", async () => {
    const { outbox, qb } = await openGroup();
    await screen.findByRole("heading", { name: "4 people with the same cause" });
    await seen("we do not have their address");
    fireEvent.click(box(/^Grace Hopper/));
    await seen("3 of 4 chosen");
    await review(3);
    const dialog = await screen.findByRole("dialog", { name: "Send to 2 people?" });
    expect(dialog.textContent).toContain("ada@example.com");
    expect(dialog.textContent).not.toContain("grace@example.com");
    expect(dialog.textContent).toContain("Tim Lee (we do not have their address)");
    expect(outbox.messages).toHaveLength(0);
    click("button", "Send 2 emails", dialog);
    await seen("2 emails sent");
    expect(new Set(outbox.messages.map(({ to }) => to[0]?.address))).toEqual(
      new Set(["ada@example.com", "hedy@example.com"]),
    );
    expect(outbox.messages[0]?.text).toContain("Hi ");
    const waiting = (await incidentsIn(qb)).filter(({ status }) => status === "waiting");
    expect(waiting).toHaveLength(2);
  });

  it("shows the message of each person, and sends a test", async () => {
    const { outbox } = await openGroup();
    await screen.findByRole("heading", { name: "4 people with the same cause" });
    const side = screen.getByRole("complementary", { name: "People and preview" });
    click("tab", "Preview", side);
    await screen.findByTitle("Preview");
    await seen("1 of 4");
    click("button", "Next person");
    await seen("2 of 4");
    click("button", "Previous person");
    click("button", "Previous person");
    await seen("4 of 4");
    click("button", "Send a test");
    await seen("The test was sent to ana@shop.example");
    expect(outbox.messages).toHaveLength(1);
    await choose("Suggested replies", "Start with a blank page", "menuitem");
    expect(
      screen.getAllByRole<HTMLButtonElement>("button", { name: /^Review and send/ })[0]?.disabled,
    ).toBe(true);
    click("tab", "People", side);
    fireEvent.click(box(/chosen$/));
    await seen("0 of 4 chosen");
    click("tab", "Preview", side);
    await seen("Nobody would get this email.");
  });

  it("tells which ones failed, and tries those again", async () => {
    const { email, outbox, refused } = refusing("hedy@example.com");
    await openGroup({ email });
    await seen("we do not have their address");
    await review(4);
    click("button", "Send 3 emails", await screen.findByRole("dialog"));
    await seen("2 emails sent");
    expect(screen.getByText("1 was not sent.")).toBeTruthy();
    const failed = screen.getByText("Not sent");
    expect(within(failed).getByRole("link")).toBeTruthy();
    refused.clear();
    click("button", "Try again");
    await seen("1 email sent");
    expect(outbox.messages).toHaveLength(3);
  });

  it("leaves out who already has a message", async () => {
    await openGroup({
      before: async ({ qb }) => {
        const [ada] = await incidentsIn(qb);
        const body = textToDocument("Hello");
        const message = { channel: "email", subject: "Hello", body };
        if (ada) await sendReply(qb, ada.id, message, "r1", actor);
      },
    });
    await seen("Already written to");
    expect(box(/^Ada Lovelace/).checked).toBe(false);
    expect(box(/^Hedy Lamarr/).checked).toBe(true);
  });

  it("says when nobody is left", async () => {
    const { go } = await openGroup({
      before: async ({ qb }) => {
        for (const { id } of await incidentsIn(qb)) await closeIncident(qb, id, "Done", actor);
      },
    });
    await seen("Nobody is stopped by this cause");
    click("link", "See the cause");
    await screen.findByRole("heading", { name: "The payment was rejected" });
    act(() => {
      go("/group");
    });
    expect(await seen("This cause does not exist")).toBeTruthy();
  });

  it("has a limit of people", async () => {
    await openGroup({ support: { groupLimit: 2 } });
    await seen("At most 2 people at a time.");
    await waitFor(() => {
      const [button] = screen.getAllByRole<HTMLButtonElement>("button", { name: /^Review/ });
      expect(button?.disabled).toBe(true);
    });
  });
});
