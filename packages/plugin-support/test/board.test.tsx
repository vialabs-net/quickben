// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { receiveEmail, sendReply, textToDocument } from "../src";
import { system } from "../src/store";

import { choose, click, gone, openConsole, press, seen, threePeople, type } from "./console";
import { mailTo } from "./mail";
import { causeByCode, incidentsIn } from "./read";
import { actor, ago, hour, inbox } from "./setup";

import type { Shop } from "./setup";

const lane = (name: string) => screen.getByRole("region", { name });
const cardsOf = (name: string) =>
  within(lane(name))
    .queryAllByRole("article")
    .map((card) => card.getAttribute("aria-label"));

const aCrowd = (shop: Shop) => {
  threePeople(shop);
  for (const id of ["hedy", "tim", "alan"]) shop.order(id, "rejected", ago(hour));
};

describe("the board", () => {
  it("shows who is stopped, why and until when", async () => {
    await openConsole();
    await seen("Ada Lovelace");
    expect(cardsOf("New")).toEqual([
      "Grace Hopper. The payment was rejected",
      "Ada Lovelace. The payment was rejected",
      "Linus Torvalds. The payment did not finish",
    ]);
    expect(within(lane("New")).getAllByTitle(/^High severity/)).toHaveLength(2);
    expect(within(lane("New")).getAllByText(/^Due/)).toHaveLength(3);
    expect(lane("Resolved today").textContent).toContain("Nothing resolved yet");
  });

  it("puts first who waits longest, of the ones due at the same time", async () => {
    await openConsole({
      before: async ({ qb }) => {
        const deadlines = { solution: { dueAt: ago(-hour).toISOString() } };
        for (const [index, { id }] of (await incidentsIn(qb)).entries()) {
          const openedAt = ago((index + 1) * hour).toISOString();
          await qb.update("support-incidents", id, { deadlines, openedAt }, system);
        }
      },
    });
    await seen("Ada Lovelace");
    const names = cardsOf("New").map((label) => label?.split(".")[0]);
    expect(names).toEqual(["Linus Torvalds", "Grace Hopper", "Ada Lovelace"]);
  });

  it("says who wrote and has no answer yet", async () => {
    await openConsole({
      support: { inbox },
      before: async ({ qb, outbox }) => {
        const [ada, grace] = await incidentsIn(qb);
        const message = { channel: "email", subject: "Your order", body: textToDocument("Hi") };
        for (const { id } of [ada!, grace!]) await sendReply(qb, id, message, id, actor);
        for (const { replyTo } of outbox.messages) {
          await receiveEmail(qb, mailTo(replyTo[0]?.address ?? ""));
        }
        const startedAt = ago(24 * 60_000).toISOString();
        const deadlines = { response: { dueAt: ago(-hour).toISOString(), startedAt } };
        await qb.update("support-incidents", ada!.id, { deadlines }, system);
      },
    });
    await seen("Ada Lovelace");
    const cards = within(lane("In progress"));
    const notice = cards.getByText("Wrote 24 min ago");
    expect(notice.title).toBe("They wait for your answer");
    expect(notice.closest("article")?.getAttribute("aria-label")).toContain("Ada Lovelace");
    expect(cards.getByText("Wrote just now")).toBeTruthy();
    expect(screen.queryByText(/^Wrote/, { selector: "[data-tone=bad]" })).toBeNull();
    // Support has seen that message, so the case can wait.
    await choose("Options of the case of Ada Lovelace", "Waiting for an answer");
    await seen("Ada moved to Waiting for an answer");
    expect(screen.queryByText("Wrote 24 min ago")).toBeNull();
  });

  it("speaks Spanish", async () => {
    await openConsole({ locale: "es" });
    await seen("Ada Lovelace");
    expect(cardsOf("Nuevo")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Nuevo caso" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Pedidos/ })).toBeTruthy();
  });

  it("keeps the search and the filters in the address", async () => {
    const { go } = await openConsole();
    await seen("Ada Lovelace");
    type(/^Search by name/, "GRACE rejected");
    await gone("Ada Lovelace");
    expect(globalThis.location.search).toBe("?q=GRACE+rejected");
    type(/^Search by name/, "gr.ace-");
    expect(cardsOf("New")).toHaveLength(1);
    type(/^Search by name/, "nobody at all");
    await seen("No results");
    click("button", "Clear the search and the filters");
    await seen("Ada Lovelace");

    await press("button", "Filters");
    click("menuitem", "Platform");
    click("menuitemcheckbox", /^Website/);
    await gone("Ada Lovelace");
    expect(globalThis.location.search).toBe("?f.platform=web");
    expect(cardsOf("New")).toEqual(["Grace Hopper. The payment was rejected"]);
    click("button", "Remove the filter Website");
    await seen("Ada Lovelace");

    document.querySelector<HTMLElement>("[popover]")?.hidePopover();
    go("?f.cause=-");
    await seen("No results");
    await press("button", /^Filters/);
    click("menuitem", "Remove all");
    await seen("Linus Torvalds");
  });

  it("says when a view has nothing", async () => {
    const { go } = await openConsole({ fill: () => undefined });
    await seen("No open cases");
    expect(screen.getByText(/^When the system finds a problem/)).toBeTruthy();
    for (const [scope, text] of [
      ["mine", "You have no open cases."],
      ["free", "Every open case has someone."],
      ["overdue", "Every open case is on time."],
      ["resolved", "No case was resolved today."],
    ] as const) {
      go(`?scope=${scope}`);
      expect(await seen(text)).toBeTruthy();
    }
  });

  it("assigns and moves a case, and takes it back", async () => {
    const { qb } = await openConsole();
    await choose("Options of the case of Ada Lovelace", "Assign to me");
    await seen("Ada is with you");
    expect((await incidentsIn(qb)).map(({ assignee }) => assignee)).toEqual(["ana", null, null]);
    await choose("Which cases to see", "Mine");
    expect(cardsOf("In progress")).toEqual(["Ada Lovelace. The payment was rejected"]);
    await choose("Which cases to see", "Open");
    click("button", "Undo");
    await waitFor(async () => {
      expect((await incidentsIn(qb))[0]).toMatchObject({ assignee: null, status: "new" });
    });
    await choose("Options of the case of Grace Hopper", "Leo");
    await seen("Grace is with Leo");
    await waitFor(() => {
      expect(cardsOf("In progress")).toEqual(["Grace Hopper. The payment was rejected"]);
    });
    await choose("Options of the case of Grace Hopper", "New");
    await seen("Grace moved to New");

    await choose("Options of the case of Linus Torvalds", "In progress");
    await seen("Linus moved to In progress");
    expect(cardsOf("In progress")).toEqual(["Linus Torvalds. The payment did not finish"]);
    click("button", "Undo");
    await waitFor(() => {
      expect(cardsOf("In progress")).toEqual([]);
    });
  });

  it("resolves a case with what solved it, and opens it again", async () => {
    const { qb } = await openConsole();
    await choose("Options of the case of Linus Torvalds", "Resolve…");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    const button = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Resolve" });
    expect(button.disabled).toBe(true);
    type("Tell it in one sentence", "They paid with another card");
    fireEvent.click(button);
    await seen("Linus: case resolved");
    await waitFor(() => {
      expect(cardsOf("Resolved today")).toHaveLength(1);
    });
    const { knownSolution } = await causeByCode(qb, "ORD-UNFINISHED");
    expect(knownSolution).toBe("They paid with another card");

    await choose("Options of the case of Linus Torvalds", "New");
    await screen.findByRole("dialog", { name: "Reopen the case" });
    type("Why does it open again?", "It happened again");
    click("button", "Reopen");
    await seen("Linus: case open again");
    expect((await incidentsIn(qb)).map(({ status }) => status)).toEqual([
      "new",
      "new",
      "in_progress",
    ]);
  });

  it("shows one card for the people with the same cause", async () => {
    await openConsole({ fill: aCrowd });
    const name = "The payment was rejected, 5 people";
    await screen.findByRole("article", { name });
    expect(within(lane("New")).getByText("Rising")).toBeTruthy();
    expect(within(lane("New")).getByText(/and 2 more$/)).toBeTruthy();
    await choose("Options of the group The payment was rejected", "Show one by one", "menuitem");
    expect(cardsOf("New")).toHaveLength(6);
    await press("button", "View");
    click("menuitemcheckbox", "Group the same cause");
    click("menuitemcheckbox", "Group the same cause");
    expect(cardsOf("New")).toHaveLength(2);
    click("button", `Open ${name}`);
    await screen.findByRole("heading", { name: "5 people with the same cause" });
  });

  it("says how the people of a group sign in when their device is not known", async () => {
    await openConsole({
      fill: (shop) => {
        const ids = ["ada", "grace", "hedy", "tim", "alan"];
        for (const id of ids) {
          shop.person(id, { platform: "", city: id === "ada" ? "Apple" : "Google" });
          shop.order(id, "rejected", ago(hour));
        }
      },
      support: {
        facts: {
          platform: { label: "Device" },
          city: { label: { en: "Signs in with" }, card: "fallback" },
        },
      },
    });
    const group = await screen.findByRole("article", {
      name: "The payment was rejected, 5 people",
    });
    expect(group.textContent).toContain("Signs in with Google 4Apple 1");
    expect(group.textContent).not.toContain("not known");
  });

  it("has a board by step for a process", async () => {
    await openConsole({ path: "?process=orders" });
    await seen("Ada Lovelace");
    expect(cardsOf("Payment")).toHaveLength(3);
    expect(lane("Shipping").textContent).toContain("Nobody at this step");
    expect(lane("Delivered").textContent).toContain("Closes alone");
    expect(lane("Delivered").textContent).toContain("Nothing resolved yet");
    await press("button", "View");
    click("menuitemradio", "By status");
    expect(cardsOf("New")).toHaveLength(3);
    click("menuitemradio", "Name");
    expect(cardsOf("New")[0]).toContain("Ada");
    click("menuitemradio", "Newest");
    expect(cardsOf("New")).toHaveLength(3);
    click("button", /^Returns/);
    await seen("No open cases");
  });

  it("is a list too, and the case keeps the view", async () => {
    const { qb } = await openConsole({ path: "?view=list" });
    const row = await screen.findByRole("link", { name: /Grace Hopper/ });
    const [, grace] = await incidentsIn(qb);
    expect(row.getAttribute("href")).toBe(`/support/incidents/${String(grace?.id)}?view=list`);
    click("button", "Board");
    expect(cardsOf("New")).toHaveLength(3);
  });

  it("says when the board cannot be loaded, and tries again", async () => {
    const { network } = await openConsole({ path: "?scope=free" });
    await seen("Ada Lovelace");
    network.isDown = true;
    await choose("Options of the case of Ada Lovelace", "In progress");
    expect(await seen("There is no connection. Try again.")).toBeTruthy();
  });

  it("lets the app send the requests its own way", async () => {
    const send = vi.fn((url: string, init: RequestInit) => fetch(url, init));
    await openConsole({ send });
    await seen("Ada Lovelace");
    expect(send.mock.calls.map(([url]) => url)).toContain("/api/support/board");
  });
});
