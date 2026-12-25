// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { closeIncident, confirmCause, createCause, createIncident, listCauses } from "../src";

import { choose, click, editorOf, openConsole, press, seen, type } from "./console";
import { causeByCode, incidentsIn } from "./read";
import { actor, ago, hour } from "./setup";

import type { OpenOptions } from "./console";
import type { Quickben } from "@quickben/core";

/** Two people called, and nobody knows why they are stopped. */
async function twoCalls(qb: Quickben) {
  for (const summary of ["My payment was rejected again", "The parcel is wet"]) {
    await createIncident(qb, { process: "orders", summary }, actor);
  }
}

const rows = () =>
  screen.getAllByRole("rowheader").map((header) => within(header).getByRole("link").textContent);

async function openCause(options: OpenOptions = {}) {
  const app = await openConsole(options);
  const { id } = await causeByCode(app.qb, "ORD-REJECTED");
  act(() => {
    app.go(`/causes/${id}`);
  });
  await screen.findByRole("heading", { name: "The payment was rejected" });
  return { ...app, id };
}

describe("the catalog", () => {
  it("says why people are stopped, how many and what to answer", async () => {
    await openConsole({ path: "/causes", before: ({ qb }) => twoCalls(qb) });
    await seen("2 cases without a cause");
    expect(rows()).toEqual(["The payment was rejected", "The payment did not finish"]);
    expect(screen.getByText("Try another card")).toBeTruthy();
    await seen(/“The parcel is wet”/);
    click("button", "Solved in");
    click("button", "Last 30 days");
    const column = screen.getByRole("columnheader", { name: "Last 30 days" });
    expect(column.getAttribute("aria-sort")).toBe("descending");
    type(/^Search by name/, "ORD-UNF");
    expect(rows()).toEqual(["The payment did not finish"]);
    click("link", "Classify");
    await screen.findByRole("heading", { name: "Without a cause" });
  });

  it("creates the cause that is missing, and warns about one that looks the same", async () => {
    const { qb } = await openConsole({ path: "/causes" });
    await seen("The payment was rejected");
    type(/^Search by name/, "Refund");
    await seen("No cause matches “Refund”.");
    click("button", "Create this cause");
    const dialog = await screen.findByRole("dialog", { name: "Create a cause" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Name").value).toBe("Refund");
    type("Name", "Payment was rejected twice");
    await seen("“The payment was rejected” already exists.");
    click("radio", "Returns", dialog);
    type("Name", "The refund is late");
    click("button", "Create a cause", dialog);
    await screen.findByRole("heading", { name: "The refund is late" });
    expect((await listCauses(qb)).map(({ title }) => title)).toContain("The refund is late");
  });

  it("uses the one that exists", async () => {
    await openConsole({ path: "/causes" });
    await press("button", "Create a cause");
    type("Name", "Payment was rejected twice");
    click("button", "Use that one");
    expect(await screen.findByRole("heading", { name: "The payment was rejected" })).toBeTruthy();
  });

  it("says when it cannot be loaded", async () => {
    const { network, go } = await openConsole();
    await seen("Ada Lovelace");
    network.isDown = true;
    act(() => {
      go("/causes/other");
    });
    await seen("The causes could not be loaded");
    network.isDown = false;
    act(() => {
      go("/causes/nothing");
    });
    expect(await seen("This cause does not exist")).toBeTruthy();
  });
});

describe("a cause", () => {
  it("shows how often, where and what solved it", async () => {
    await openCause({
      before: async ({ qb }) => {
        const [ada] = await incidentsIn(qb);
        if (!ada) return;
        await confirmCause(qb, ada.id, ada.cause, actor);
        await closeIncident(qb, ada.id, "They used another card", actor);
      },
    });
    const page = document.body.textContent;
    for (const text of [
      "100%",
      "Support confirmed 1 of 1",
      "They used another card",
      "ORD-REJECTED",
      "1 day",
      "iPhone",
      "Website",
      "Phone",
      "Grace Hopper",
    ]) {
      expect(page).toContain(text);
    }
    const chart = screen.getByRole("img", { name: "2 cases in the last 30 days" });
    const today = chart.lastElementChild;
    if (today) fireEvent.mouseEnter(today);
    await seen(/: 2 cases$/);
    if (chart.parentElement) fireEvent.mouseLeave(chart.parentElement);
  });

  it("is edited, and keeps its code", async () => {
    const { qb } = await openCause();
    click("button", "Edit");
    const dialog = await screen.findByRole("dialog", { name: "Edit the cause" });
    expect(dialog.textContent).toContain("The code stays the same: ORD-REJECTED");
    type(/^Known solution/, "Ask for the last digits\nCall the bank");
    type("Name", "The bank rejected the payment");
    click("radio", "Development", dialog);
    click("button", "Save", dialog);
    await screen.findByRole("heading", { name: "The bank rejected the payment" });
    await seen("Call the bank");
    expect(await causeByCode(qb, "ORD-REJECTED")).toMatchObject({ resolver: "development" });
  });

  it("is merged with another one that is the same", async () => {
    const { qb } = await openCause({
      before: ({ qb: app }) =>
        createCause(app, {
          process: "orders",
          title: "The card was declined",
          firstResponseMinutes: 60,
          solutionMinutes: 600,
        }),
    });
    click("button", "Merge");
    const dialog = await screen.findByRole("dialog", { name: "Merge causes" });
    await choose("Choose a cause", "The card was declined");
    await seen("2 open cases move to “The card was declined”");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^The payment was rejected/ }));
    await seen("0 open cases move to “The payment was rejected”");
    click("button", "Merge", dialog);
    await waitFor(async () => {
      expect(await listCauses(qb)).toHaveLength(4);
    });
    await screen.findByText("Leads to this cause");
  });

  it("has replies that start each message", async () => {
    const { qb } = await openCause();
    click("link", "Add");
    await editorOf();
    type("Name of the reply", "Wait one day");
    type("Subject", "Give it a day");
    const editor = await editorOf();
    act(() => {
      editor.commands.insertContent("Hi there");
    });
    await seen(/^How \w+ would get it$/);
    await screen.findByTitle("Preview");
    click("button", "Save");
    await seen("The reply is saved");
    const names = async () =>
      (await causeByCode(qb, "ORD-REJECTED")).replies.map(({ name }) => name);
    expect(await names()).toEqual(["Try another card", "Wait one day"]);

    await press("link", /^Try another card/);
    type("Name of the reply", "Use another card");
    click("button", "Save");
    await press("link", /^Use another card/);
    click("button", "Delete");
    await seen("The reply was deleted");
    expect(await names()).toEqual(["Wait one day"]);
  });
});

describe("the cases without a cause", () => {
  it("are classified one after the other, with the keyboard too", async () => {
    const { qb } = await openConsole({
      path: "/unclassified",
      before: ({ qb: app }) => twoCalls(app),
    });
    await seen("Which cause is it?");
    const cases = screen.getByRole("list", { name: "Cases" });
    expect(within(cases).getAllByRole("button")).toHaveLength(2);
    fireEvent.click(within(cases).getByRole("button", { name: /rejected again/ }));
    expect(screen.getByText("It mentions payment and rejected")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "1" });
    await waitFor(() => {
      expect(within(cases).getAllByRole("button")).toHaveLength(1);
    });
    await press("button", "Search for another cause");
    type("Search for a cause", "The parcel got wet");
    click("menuitem", "Create “The parcel got wet”");
    click("button", "Create and use", await screen.findByRole("dialog"));
    await seen("Everything has a cause");
    const causes = await listCauses(qb);
    const names = new Map(causes.map(({ id, title }) => [id, title]));
    const incidents = await incidentsIn(qb);
    expect(incidents.slice(-2).map(({ cause }) => names.get(cause))).toEqual([
      "The payment was rejected",
      "The parcel got wet",
    ]);
  });
});

describe("a new case", () => {
  it("is opened for a person, with what they said", async () => {
    const { qb } = await openConsole({
      fill: (shop) => {
        shop.person("ada", { name: "Ada Lovelace" });
        shop.order("linus", "rejected", ago(hour));
      },
    });
    await press("button", "New case");
    const dialog = await screen.findByRole("dialog", { name: "New case" });
    type("Person Optional", "nobody");
    await seen("Nobody was found with “nobody”.");
    type("Person Optional", "ada");
    await press("option", /Ada Lovelace/);
    type("What happened", "I cannot see my order");
    click("radio", "Returns", dialog);
    click("radio", "Orders", dialog);
    await choose("Without a cause", "The payment did not finish");
    click("button", "Create the case", dialog);
    await screen.findByRole("heading", { name: "Ada Lovelace" });
    expect((await incidentsIn(qb)).at(-1)).toMatchObject({
      name: "Ada Lovelace",
      summary: "I cannot see my order",
    });
  });

  it("is not opened twice for the same person", async () => {
    await openConsole({ path: "?process=orders" });
    await press("button", "New case");
    const dialog = await screen.findByRole("dialog", { name: "New case" });
    type("Person Optional", "ada");
    await press("option", /Ada Lovelace/);
    type("What happened", "Again");
    await choose("Without a cause", "The payment was rejected");
    click("button", "Create the case", dialog);
    expect(await seen(/^This person already has an open case: \d+\.$/)).toBeTruthy();
  });
});
