// @vitest-environment happy-dom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { choose, click, gone, openConsole, press, seen, threePeople, type } from "./console";
import { causeByCode, incidentsIn } from "./read";
import { ago, hour } from "./setup";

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
    expect(within(lane("New")).getAllByText("High severity")).toHaveLength(2);
    expect(within(lane("New")).getAllByText(/^Due/)).toHaveLength(3);
    expect(lane("Resolved today").textContent).toContain("Nothing resolved yet");
  });

  it("speaks Spanish", async () => {
    await openConsole({ locale: "es" });
    await seen("Ada Lovelace");
    expect(cardsOf("Nuevo")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Nueva incidencia" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Pedidos/ })).toBeTruthy();
  });

  it("keeps the search and the filters in the address", async () => {
    const { go } = await openConsole();
    await seen("Ada Lovelace");
    type(/^Search by name/, "GRACE rejected");
    await gone("Ada Lovelace");
    expect(globalThis.location.search).toBe("?q=GRACE+rejected");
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
    click("menuitem", "Remove the filters");
    await seen("Linus Torvalds");
  });

  it("says when a view has nothing", async () => {
    const { go } = await openConsole({ fill: () => undefined });
    await seen("Nobody is stopped now");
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
    await choose("Options of the case of Ada Lovelace", "Assign to me", "menuitem");
    await seen("Ada is assigned to you");
    expect((await incidentsIn(qb)).map(({ assignee }) => assignee)).toEqual(["ana", null, null]);
    click("button", "Undo");
    await waitFor(async () => {
      expect((await incidentsIn(qb))[0]?.assignee).toBeNull();
    });
    await choose("Options of the case of Grace Hopper", "Leo", "menuitem");
    await seen("Grace is assigned to Leo");

    await choose("Options of the case of Linus Torvalds", "In progress", "menuitem");
    await seen("Linus moved to “In progress”");
    expect(cardsOf("In progress")).toEqual(["Linus Torvalds. The payment did not finish"]);
    click("button", "Undo");
    await waitFor(() => {
      expect(cardsOf("In progress")).toEqual([]);
    });
  });

  it("resolves a case with what solved it, and opens it again", async () => {
    const { qb } = await openConsole();
    await choose("Options of the case of Linus Torvalds", "Resolve…", "menuitem");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    const button = within(dialog).getByRole<HTMLButtonElement>("button", { name: "Resolve" });
    expect(button.disabled).toBe(true);
    type("What solved it, in one sentence", "They paid with another card");
    fireEvent.click(button);
    await seen("Linus Torvalds is resolved");
    await waitFor(() => {
      expect(cardsOf("Resolved today")).toHaveLength(1);
    });
    const { knownSolution } = await causeByCode(qb, "ORD-UNFINISHED");
    expect(knownSolution).toBe("They paid with another card");

    await choose("Options of the case of Linus Torvalds", "New", "menuitem");
    await screen.findByRole("dialog", { name: "Reopen the case" });
    type("Why does it open again?", "It happened again");
    click("button", "Reopen");
    await seen("Linus is open again");
    expect((await incidentsIn(qb)).map(({ status }) => status)).toEqual(["new", "new", "new"]);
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

  it("has a board by step for a process", async () => {
    await openConsole({ path: "?process=orders" });
    await seen("Ada Lovelace");
    expect(cardsOf("Payment")).toHaveLength(3);
    expect(lane("Shipping").textContent).toContain("Nobody is stopped at this step");
    await press("button", "View");
    click("menuitemradio", "By status");
    expect(cardsOf("New")).toHaveLength(3);
    click("menuitemradio", "Name");
    expect(cardsOf("New")[0]).toContain("Ada");
    click("menuitemradio", "Newest");
    expect(cardsOf("New")).toHaveLength(3);
    click("button", /^Returns/);
    await seen("Nobody is stopped now");
  });

  it("is a list too, and the case keeps the view", async () => {
    const { qb } = await openConsole({ path: "?view=list" });
    const row = await screen.findByRole("link", { name: /Grace Hopper/ });
    const [, grace] = await incidentsIn(qb);
    expect(row.getAttribute("href")).toBe(`/support/incidents/${String(grace?.id)}?view=list`);
    click("button", "Board");
    expect(cardsOf("New")).toHaveLength(3);
  });

  it("lets support choose which cases to see", async () => {
    await openConsole();
    await choose("Options of the case of Ada Lovelace", "Assign to me", "menuitem");
    await seen("Ada is assigned to you");
    await choose("Which cases to see", "Mine");
    expect(globalThis.location.search).toBe("?scope=mine");
    expect(cardsOf("New")).toEqual(["Ada Lovelace. The payment was rejected"]);
  });

  it("says when the board cannot be loaded, and tries again", async () => {
    const { network } = await openConsole({ path: "?scope=free" });
    await seen("Ada Lovelace");
    network.isDown = true;
    await choose("Options of the case of Ada Lovelace", "In progress", "menuitem");
    expect(await seen("There is no connection. Try again.")).toBeTruthy();
  });

  it("lets the app send the requests its own way", async () => {
    const send = vi.fn((url: string, init: RequestInit) => fetch(url, init));
    await openConsole({ send });
    await seen("Ada Lovelace");
    expect(send.mock.calls.map(([url]) => url)).toContain("/api/support/board");
  });
});
