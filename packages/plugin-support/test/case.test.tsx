// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  addNote,
  closeIncident,
  createIncident,
  handOff,
  readIncident,
  runSupport,
  sendReply,
  setSeverity,
  textToDocument,
} from "../src";

import { choose, click, editorOf, gone, openConsole, press, refusing, seen, type } from "./console";
import { causeByCode, incidentsIn } from "./read";
import { actor, ago, hour, second } from "./setup";

import type { App, OpenOptions } from "./console";

interface CaseOptions extends OpenOptions {
  readonly prepare?: (app: App & { id: string }) => Promise<unknown>;
}

/** The page of Ada's case. */
async function openCase({ prepare, ...options }: CaseOptions = {}) {
  const app = await openConsole({
    ...options,
    before: async (before) => {
      const [first] = await incidentsIn(before.qb);
      if (first) await prepare?.({ ...before, id: first.id });
    },
  });
  await seen("Ada Lovelace");
  const [ada] = await incidentsIn(app.qb);
  if (!ada) throw new Error("No case");
  const path = `/incidents/${ada.id}`;
  act(() => {
    app.go(path);
  });
  await screen.findByRole("heading", { name: "Ada Lovelace" });
  const reload = async () => {
    act(() => {
      app.go("/causes");
    });
    await screen.findByRole("heading", { name: "Causes" });
    act(() => {
      app.go(path);
    });
    await screen.findByRole("heading", { name: "Ada Lovelace" });
  };
  const read = async () => {
    const found = (await incidentsIn(app.qb)).find(({ id }) => id === ada.id);
    if (!found) throw new Error("No case");
    return found;
  };
  return { ...app, id: ada.id, read, reload };
}

const history = () => screen.getByRole("region", { name: "History" });
const panel = () => screen.getByRole("complementary", { name: "Data" });
const sendButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send email" });

describe("the page of a case", () => {
  it("tells what happened and what support has to know", async () => {
    await openCase();
    expect(history().textContent).toContain("Ada Lovelace placed an order");
    expect(history().textContent).toContain("The system opened the case: Rejected by the bank");
    const data = panel().textContent;
    for (const text of ["Payment", "iPhone", "Springfield", "555-0100", "from the order"]) {
      expect(data).toContain(text);
    }
    expect(within(panel()).getByRole("link", { name: "Ada Lovelace" })).toBeTruthy();
    expect(within(panel()).getByRole("link", { name: "Order o1" }).getAttribute("href")).toBe(
      "/orders/o1",
    );
  });

  it("writes the suggested reply for this person, sends it once and offers the next case", async () => {
    const { outbox, read } = await openCase();
    await editorOf();
    expect(screen.getByLabelText<HTMLTextAreaElement>("Subject").value).toMatch(/^Your order/);
    await waitFor(() => {
      expect(sendButton().title).toBe("");
    });
    expect(outbox.messages).toHaveLength(0);
    click("button", "Send email");
    await seen("Sent to Ada Lovelace");
    expect(screen.queryByRole("tab", { name: "Preview" })).toBeNull();
    expect(outbox.messages).toHaveLength(1);
    expect(outbox.messages[0]).toMatchObject({ to: [{ address: "ada@example.com" }] });
    expect((await read()).status).toBe("waiting");
    await seen(/^Back on your list/);
    click("button", "Write another");
    const editor = await editorOf();
    expect(editor.getText()).toBe("");
    act(() => {
      editor.commands.insertContent("One more thing");
    });
    type("Subject", "One more thing");
    click("button", "Send email");
    await seen("Sent to Ada Lovelace");
    expect(outbox.messages).toHaveLength(2);
    click("button", "Next", screen.getByRole("region", { name: "History and reply" }));
    await gone("Sent to Ada Lovelace");
    expect(screen.queryByRole("heading", { name: "Ada Lovelace" })).toBeNull();
  });

  it("keeps a draft, says what is missing and sends a test to the user", async () => {
    const { outbox, reload } = await openCase();
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent("<p>We found the problem.</p>");
    });
    type("Subject", "About your order");
    await seen(/^Draft saved/);
    click("button", "Send a test");
    await seen("The test was sent to ana@shop.example");
    expect(outbox.messages[0]).toMatchObject({ to: [{ address: "ana@shop.example" }] });
    type("Subject", "");
    await seen("The subject is missing");
    expect(sendButton().disabled).toBe(true);
    type("Subject", "Your {{unknown}} order");
    await seen("Still to fill in: unknown");
    await reload();
    expect((await editorOf()).getText()).toBe("We found the problem.");
  });

  it("starts from another reply or from a blank page", async () => {
    await openCase();
    await editorOf();
    await choose("Suggested replies", "Start with a blank page", "menuitem");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Subject").value).toBe("");
    await choose("Suggested replies", /^Try another card/);
    expect((await editorOf()).getText()).toContain("Your payment was rejected.");
  });

  it("shows the email as the person will get it", async () => {
    await openCase();
    await editorOf();
    click("tab", "Preview");
    const frame = await screen.findByTitle("Preview");
    expect(frame.getAttribute("srcdoc")).toContain("Your payment was rejected.");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    click("button", "As on a computer");
    click("button", "Write in the whole page");
    await screen.findByRole("button", { name: "See the history" });
    await screen.findByTitle("Preview");
  });

  it("says when a message did not arrive, corrects the address and sends it again", async () => {
    const { email, outbox } = refusing("ada@example.com");
    const { read } = await openCase({ email });
    await editorOf();
    click("button", "Send email");
    await seen("Email: the message was not sent");
    expect(screen.getAllByText("The mailbox does not exist").length).toBeGreaterThan(0);
    click("button", "Edit the message");
    await editorOf();
    act(() => {
      screen.getByLabelText("Subject").focus();
    });
    click("button", "Correct the email");
    const dialog = await screen.findByRole("dialog", { name: "Correct the email" });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "ada@new.example" },
    });
    click("button", "Save and send again", dialog);
    await seen("The address is saved and the message was sent");
    expect(outbox.messages).toMatchObject([{ to: [{ address: "ada@new.example" }] }]);
    expect((await read()).status).toBe("waiting");
  });

  it("asks for an address when there is none", async () => {
    await openCase({
      fill: (shop) => {
        shop.person("ada", { name: "Ada Lovelace", email: null });
        shop.order("ada", "rejected", ago(hour));
      },
    });
    expect(screen.getAllByRole("button", { name: "Add their email" })).toHaveLength(2);
    click("tab", "SMS");
    await seen("SMS cannot be used now");
    expect(screen.getByText("No phone")).toBeTruthy();
  });

  it("writes in the other channels of the app", async () => {
    const { shop } = await openCase({
      fill: (app) => {
        app.person("ada", { name: "Ada Lovelace", phone: "555-0111" });
        app.order("ada", "rejected", ago(hour));
      },
    });
    click("tab", "SMS");
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "SMS" });
    expect(box.value).toBe("Hi Ada,\n\nYour payment was rejected.");
    expect(screen.getByRole("button", { name: "Send by SMS" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "Your order is safe" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await seen("Sent to Ada Lovelace");
    expect(shop.texts).toEqual([{ to: "555-0111", text: "Your order is safe" }]);
    expect(within(history()).getByText("Your order is safe")).toBeTruthy();
  });

  it("starts with a note when there is nobody to write to", async () => {
    const { qb, go } = await openConsole();
    const { id } = await createIncident(qb, { process: "orders", summary: "Site down" }, actor);
    act(() => {
      go(`/incidents/${id}`);
    });
    const tab = await screen.findByRole("tab", { name: "Internal note" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });

  it("leaves notes only for the team", async () => {
    const { qb, id, outbox } = await openCase();
    const draft = async () => (await readIncident(qb, id, actor)).draft;
    click("tab", "Internal note");
    type("Internal note", "I called the bank");
    await waitFor(async () => {
      expect((await draft())?.channel).toBe("note");
    });
    click("button", "Save the note");
    expect(await within(history()).findByText("I called the bank")).toBeTruthy();
    expect(await draft()).toBeNull();
    expect(outbox.messages).toHaveLength(0);
  });

  it("changes the state, the person, the severity and who solves it", async () => {
    const { read } = await openCase();
    await choose("Status: New", "In progress");
    await seen("Ada moved to “In progress”");
    // Who starts with a case keeps it.
    await choose("Person of support: Ana", "Nobody");
    await seen("Ada has no person of support");
    await choose("Person of support: Nobody", "Leo");
    await seen("Ada is assigned to Leo");
    await choose("More options", "Low");
    await waitFor(async () => {
      expect((await read()).severity).toBe("low");
    });
    await choose("More options", "Hand off…", "menuitem");
    const dialog = await screen.findByRole("dialog", { name: "Hand off the case" });
    click("radio", "A provider", dialog);
    type(/^Name/, "The bank");
    type("What they need to know", "The charge was refused twice");
    click("button", "Hand off", dialog);
    await seen("Handed off to A provider");
    expect(await read()).toMatchObject({ resolver: "provider", resolverName: "The bank" });
    await within(history()).findByText(/handed it off to The bank/);
    const lines = history().textContent;
    expect(lines).toContain("changed the status to “In progress”");
    expect(lines).toContain("assigned it to Leo");
    expect(lines).toContain("left it without a person");
    expect(lines).toContain("changed the severity to Low");
  });

  it("confirms the cause, changes it and creates the one that is missing", async () => {
    const { qb, read } = await openCase();
    await press("button", "Confirm");
    await seen("Confirmed");
    await press("button", "Change");
    type("Search for a cause", "finish");
    fireEvent.keyDown(screen.getByLabelText("Search for a cause"), { key: "Enter" });
    await screen.findByRole("link", { name: "The payment did not finish" });
    await press("button", "Change");
    type("Search for a cause", "The coupon expired");
    await seen("No cause has that name.");
    click("menuitem", "Create “The coupon expired”");
    const dialog = await screen.findByRole("dialog", { name: "Create a cause" });
    click("radio", "High", dialog);
    type("When it happens", "The coupon was for last month");
    click("button", "Create and use", dialog);
    await screen.findByRole("link", { name: "The coupon expired" });
    const { cause } = await read();
    expect(cause).not.toBe((await causeByCode(qb, "ORD-REJECTED")).id);
  });

  it("asks for the data it needs, and writes it down", async () => {
    const { read } = await openCase({
      support: {},
      fill: (shop) => {
        shop.person("ada", { name: "Ada Lovelace" });
        shop.order("ada", "rejected", ago(hour));
      },
    });
    click("button", "Edit Phone");
    const dialog = await screen.findByRole("dialog", { name: "Phone" });
    type("Value", "");
    click("button", "Save", dialog);
    await seen("We need to know");
    click("button", "Ask in the message");
    await seen("Phone is in the message");
    expect((await editorOf()).getText()).toContain("To help you we need this: Phone.");
    click("button", "Write it");
    type("Value", "555-0123");
    click("button", "Save", await screen.findByRole("dialog", { name: "Phone" }));
    await waitFor(async () => {
      expect((await read()).data).toMatchObject({ phone: { value: "555-0123" } });
    });
    expect(history().textContent).toContain("deleted Phone");
    click("button", "Put First name in the message");
    expect((await editorOf()).getHTML()).toContain('data-variable="name"');
  });

  it("resolves with what worked before, and opens again with a reason", async () => {
    const { read } = await openCase({
      prepare: async ({ qb }) => {
        const [, grace] = await incidentsIn(qb);
        if (grace) await closeIncident(qb, grace.id, "They used another card", actor);
      },
    });
    click("button", "Resolve");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    fireEvent.click(await within(dialog).findByLabelText(/^They used another card/));
    click("button", "Resolve", dialog);
    await seen("Ada Lovelace is resolved");
    expect((await read()).status).toBe("resolved");
    await press("button", "Reopen");
    type("Why does it open again?", "The card failed too");
    click("button", "Reopen", screen.getByRole("dialog"));
    await seen("Ada is open again");
    await within(history()).findByText(/reopened the case: The card failed too/);
  });

  it("goes to the cases around it with the filters of the board", async () => {
    const { go } = await openCase();
    act(() => {
      go(`${globalThis.location.pathname.slice("/support".length)}?f.cause=-`);
    });
    await gone(/ of 3$/);
    act(() => {
      go(`${globalThis.location.pathname.slice("/support".length)}?process=orders`);
    });
    await seen("2 of 3");
    click("button", "Next");
    await screen.findByRole("heading", { name: "Linus Torvalds" });
    expect(globalThis.location.search).toBe("?process=orders");
    click("button", "Previous case");
    await screen.findByRole("heading", { name: "Ada Lovelace" });
    click("link", "Back to the board");
    expect(globalThis.location.search).toBe("?process=orders");
  });

  it("says when the case is not there or cannot be read", async () => {
    const { network } = await openConsole({ path: "/incidents/nothing" });
    await seen("This case does not exist");
    click("link", "Back to the board");
    await seen("Ada Lovelace");
    network.isDown = true;
    act(() => {
      globalThis.history.pushState(null, "", "/support/incidents/other");
    });
    await seen("The case could not be loaded");
    network.isDown = false;
    click("button", "Try again");
    expect(await seen("This case does not exist")).toBeTruthy();
  });

  it("writes each kind of event", async () => {
    await openCase({
      prepare: async ({ qb, id, shop }) => {
        const body = textToDocument("Hi Ada,\n\nIt is fixed.");
        await addNote(qb, id, "First note", second);
        await setSeverity(qb, id, "low", second);
        await handOff(qb, id, { resolver: "development", note: "See the logs" }, second);
        await sendReply(qb, id, { channel: "email", subject: "Hello", body }, "r1", actor);
        const [order] = shop.orders;
        if (order) order.status = "shipped";
        await runSupport(qb);
      },
    });
    const text = history().textContent;
    expect(text).toContain("closed the case: the person got through");
    expect(text).toContain("handed it off to Development");
    expect(text).toContain("See the logs");
    click("button", /^Hello/, history());
    expect(history().textContent).toContain("Hi Ada,");
  });
});
