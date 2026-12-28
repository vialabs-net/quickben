// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  assignIncident,
  chatChannel,
  closeIncident,
  confirmCause,
  createIncident,
  days,
  defaultVariables,
  emailChannel,
  handOff,
  readIncident,
  receiveEmail,
  receiveMessage,
  runSupport,
  sendReply,
  textToDocument,
  updateCause,
} from "../src";
import { system } from "../src/store";

import { choose, click, editorOf, gone, leave, openConsole, press, seen, type } from "./console";
import { mailTo } from "./mail";
import { causeByCode, eventsIn, incidentsIn } from "./read";
import { actor, ago, heif, hour, inbox, PNG, refusing, second } from "./setup";

import type { InboundMessage } from "../src";
import type { App, OpenOptions } from "./console";
import type { Shop } from "./setup";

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

/** The photos of the page: `look` brings them into view, and a `broken` one cannot be drawn. */
function photos({ isBroken = false } = {}) {
  const views: (() => void)[] = [];
  vi.stubGlobal("IntersectionObserver", function (tell: (entries: object[]) => void) {
    views.push(() => {
      tell([{ isIntersecting: true }]);
    });
    return { observe: vi.fn(), disconnect: vi.fn() };
  });
  vi.stubGlobal("createImageBitmap", () =>
    isBroken ? Promise.reject(new Error("Damaged")) : Promise.resolve({ close: vi.fn() }),
  );
  const kept = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
  const freed = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  onTestFinished(() => {
    kept.mockRestore();
    freed.mockRestore();
  });
  const look = () => {
    for (const view of views) view();
  };
  return { look, kept, freed, places: () => history().querySelectorAll(".qbs-photo").length };
}

const history = () => screen.getByRole("region", { name: "History" });
const panel = () => screen.getByRole("complementary", { name: "Data" });
const sendButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send email" });

describe("the page of a case", () => {
  it("tells what happened and what support has to know", async () => {
    await openCase();
    expect(history().textContent).toContain("Ada placed an order");
    expect(history().textContent).toContain("The system opened the case: Rejected by the bank");
    const data = panel().textContent;
    for (const text of ["Payment", "iPhone", "Springfield", "555-0100", "from the order"]) {
      expect(data).toContain(text);
    }
    expect(within(panel()).getByRole("link", { name: "Open" })).toBeTruthy();
    for (const name of ["Order o1", "555-0100"]) {
      const link = within(panel()).getByRole("link", { name });
      expect(link.getAttribute("href")).toBe("/orders/o1");
    }
  });

  /** What Ada answers to the first email of support. */
  const answered =
    (...answers: Partial<Parameters<typeof mailTo>[1]>[]) =>
    async ({ qb, id, outbox }: App & { id: string }) => {
      const message = { channel: "email", subject: "Your order", body: textToDocument("Hi") };
      await sendReply(qb, id, message, "first", actor);
      const address = outbox.messages[0]?.replyTo[0]?.address ?? "";
      const from = "Ada Lovelace <ada@example.com>";
      for (const answer of answers) await receiveEmail(qb, mailTo(address, { from, ...answer }));
    };

  it("shows what the person answered as text, with its files and its notices", async () => {
    const text = "<b>It</b> fails\n\nOn Fri, Dec 25, 2026 at 10:30 AM Acme wrote:\n> Hi";
    const files = [
      { name: "screen.png", bytes: PNG },
      { name: "page.html", bytes: new TextEncoder().encode("<p>") },
    ];
    await openCase({
      support: { inbox },
      prepare: answered(
        { text, files },
        { text: "", from: "Bob <bob@example.org>" },
        { text: "I am on holiday", headers: ["Auto-Submitted: auto-replied"] },
        { text: `On Fri, Dec 25, 2026 Acme wrote:\n> Hi\n${"> an earlier line\n".repeat(5000)}` },
        {
          files: Array.from({ length: 17 }, () => files)
            .flat()
            .slice(0, 33),
        },
      ),
    });
    const [first, second, third, fourth, fifth] = within(history())
      .getAllByRole("listitem")
      .filter(({ dataset }) => dataset.from === "person");
    expect(first?.textContent).toContain("<b>It</b> fails");
    expect(first?.textContent).toContain(
      "page.html was not kept: only images, sound, video and PDF files are, up to 20 in each message.",
    );
    expect(first?.textContent).toContain("The earlier message");
    expect(first?.textContent).not.toContain("Part of the message is missing");
    expect(first?.textContent).toMatch(/Email, \d/);
    expect(first?.textContent).not.toContain("another address");
    expect(first?.querySelector("details")?.open).toBe(false);
    expect(first?.querySelector("details")?.textContent).toContain("> Hi");
    expect(second?.textContent).toContain("The message has no text");
    expect(second?.textContent).toContain("It came from another address: bob@example.org");
    expect(second?.textContent).toContain("It is not confirmed who sent it.");
    expect(third?.textContent).toContain("Automatic reply: the case did not change.");
    expect(fourth?.querySelector("details")?.open).toBe(true);
    expect(fourth?.textContent).toContain("It can include something the person wrote.");
    expect(fourth?.textContent).not.toContain("The message has no text");
    expect(fourth?.textContent).toContain("Part of the message is missing");
    expect(first?.textContent).not.toContain("More files");
    expect(fifth?.textContent).toContain("More files that were not kept: 3");

    const saved: string[] = [];
    const save = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    const keep = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    click("button", "screen.png");
    await waitFor(() => {
      expect(saved).toEqual(["screen.png"]);
    });
    expect(await (keep.mock.calls[0]?.[0] as Blob).arrayBuffer()).toEqual(PNG.buffer);
    save.mockRestore();
    keep.mockRestore();
  });

  const quote = "On Fri, Dec 25, 2026 at 10:30 AM Acme wrote:\n\n> Hi\n> The shop";

  it("shows a photo in the conversation once it is in view, and larger when pressed", async () => {
    const { look, freed, places } = photos();
    const file = { name: "photo.png", bytes: PNG };
    const { network, go } = await openCase({
      support: { inbox },
      prepare: answered({ text: quote, files: [file] }),
    });
    const read = () => network.calls.filter((call) => call.includes("/files/"));
    expect([places(), read()]).toEqual([1, []]);
    expect(history().querySelector("details")?.open).toBe(false);
    expect(history().textContent).not.toContain("The message has no text");
    look();
    const photo = await screen.findByRole("button", { name: "Enlarge photo.png" });
    expect(photo.getAttribute("src")).toBe("blob:photo");
    expect(read()).toHaveLength(1);
    for (const isLarge of ["true", "false"]) {
      fireEvent.click(photo);
      expect(photo.getAttribute("aria-pressed")).toBe(isLarge);
    }
    expect(screen.getByRole("button", { name: "photo.png" })).toBeTruthy();
    act(() => {
      go("/causes");
    });
    await waitFor(() => {
      expect(freed).toHaveBeenCalledWith("blob:photo");
    });
  });

  it.each([
    { why: "is damaged", name: "photo.png", bytes: PNG, isBroken: true },
    { why: "is of a type that few browsers show", name: "photo.jpg", bytes: heif() },
    { why: "does not arrive", name: "photo.png", bytes: PNG, isDown: true },
  ])("leaves the link of a photo that $why", async ({ name, bytes, isBroken, isDown = false }) => {
    const { look, kept, places } = photos({ isBroken });
    const { network } = await openCase({
      support: { inbox },
      prepare: answered({ files: [{ name, bytes }] }),
    });
    network.isDown = isDown;
    expect(places()).toBe(1);
    look();
    await waitFor(() => {
      expect(places()).toBe(0);
    });
    expect(kept).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  const chat = chatChannel({
    id: "chat",
    label: "Chat",
    send: () => Promise.resolve({ status: "sent", id: "1" }),
  });
  const withChat = { inbox, channels: [emailChannel(), chat] };
  /** What Ada writes in the chat. */
  const wrote =
    (message: Partial<InboundMessage> = {}) =>
    ({ qb }: App) =>
      receiveMessage(qb, {
        channel: "chat",
        id: crypto.randomUUID(),
        from: "+15550199",
        text: "It fails",
        incident: { process: "orders", subject: { key: "user:ada", person: "ada" } },
        ...message,
      });

  it("plays a voice note and a video, and leaves the link of what the browser cannot play", async () => {
    const { look } = photos();
    const files = [
      { name: "note.ogg", bytes: new TextEncoder().encode("OggS".padEnd(16)) },
      { name: "screen.mp4", bytes: heif("isom") },
      { name: "other.mp3", bytes: PNG },
    ];
    await openCase({ support: withChat, prepare: wrote({ files }) });
    const players = () => history().querySelectorAll(".qbs-player").length;
    expect(players()).toBe(3);
    look();
    const note = await screen.findByLabelText("Play note.ogg");
    expect([note.tagName, note.getAttribute("src")]).toEqual(["AUDIO", "blob:photo"]);
    expect((await screen.findByLabelText("Play screen.mp4")).tagName).toBe("VIDEO");
    await waitFor(() => {
      expect(players()).toBe(2);
    });
    fireEvent.error(note);
    expect(players()).toBe(1);
    for (const { name } of files) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("answers in the chat, and says until when it is possible", async () => {
    await openCase({ support: withChat, prepare: wrote() });
    const box = await screen.findByRole("textbox", { name: "Chat" });
    expect(await seen(/^Until (?:today|tomorrow) at .+, you can answer here\.$/)).toBeTruthy();
    expect(history().textContent).toMatch(/It failsChat, \d/);
    fireEvent.change(box, { target: { value: "Try again" } });
    click("button", "Send Chat");
    await leave();
    expect(await seen("Sent to Ada")).toBeTruthy();
  });

  it.each([
    { why: "nobody wrote", at: null, text: /^They have not written here yet/ },
    {
      why: "too long ago",
      at: ago(days(2)),
      text: /^Their last message is more than 24 hours old/,
    },
  ])("says why there is no answer in the chat: $why", async ({ at, text }) => {
    await openCase({ support: withChat, prepare: at ? wrote({ at }) : undefined });
    await editorOf();
    click("tab", "Chat");
    expect(await seen(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask by email" })).toBeNull();
  });

  it("says that a chat message came from another phone", async () => {
    const fill = (shop: Shop) => {
      shop.person("ada", { name: "Ada Lovelace", phone: "555-0100" });
      shop.order("ada", "rejected");
    };
    await openCase({ support: withChat, fill, prepare: wrote({ text: "" }) });
    expect(history().textContent).toContain("The message has no text");
    expect(history().textContent).toContain("It came from another phone: +15550199");
  });

  it("does not try to show a file that is not a photo", async () => {
    const { places } = photos();
    const pdf = new TextEncoder().encode("%PDF-1.7");
    const files = [
      { name: "photo.heic", bytes: heif() },
      { name: "receipt.pdf", bytes: pdf },
    ];
    await openCase({ support: { inbox }, prepare: answered({ files }) });
    expect(places()).toBe(0);
    for (const { name } of files) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("proposes the subject to answer an email, which is not a draft until someone writes", async () => {
    const { network, outbox } = await openCase({ support: { inbox }, prepare: answered({}) });
    const editor = await editorOf();
    const subject = () => screen.getByLabelText<HTMLInputElement>("Subject").value;
    const drafts = () => network.calls.filter((call) => call.endsWith("/draft"));
    expect(subject()).toBe("Re: Your order");
    expect(sendButton().disabled).toBe(true);
    await leave();
    expect(drafts()).toEqual([]);
    act(() => {
      editor.commands.insertContent("It is on its way");
    });
    await seen(/^Draft saved/);
    expect(sendButton().disabled).toBe(false);
    act(() => {
      editor.commands.clearContent(true);
    });
    await waitFor(() => {
      expect(drafts().at(-1)).toMatch(/^DELETE/);
    });
    expect(sendButton().disabled).toBe(true);
    act(() => {
      editor.commands.insertContent("It is on its way");
    });
    type("Subject", "Your new card");
    click("button", "Send email");
    await leave();
    await seen("Sent to Ada");
    expect(outbox.messages.at(-1)).toMatchObject({ subject: "Your new card" });
    click("button", "Write another");
    await editorOf();
    expect(subject()).toBe("Re: Your new card");
  });

  it("does not resolve a case with a message that is not on the screen", async () => {
    const app = await openCase({ support: { inbox }, prepare: answered({}) });
    const { qb, outbox, read, reload } = app;
    const address = outbox.messages[0]?.replyTo[0]?.address ?? "";
    await receiveEmail(qb, mailTo(address, { text: "Something else" }));
    const resolve = async () => {
      click("button", "Resolve");
      const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
      type("Tell it in one sentence", "It works");
      click("button", "Resolve", dialog);
    };
    await resolve();
    expect(await seen("The person wrote again. Read their message first.")).toBeTruthy();
    expect((await read()).status).toBe("in_progress");
    click("button", "Cancel");
    await reload();
    await seen("Something else");
    await resolve();
    expect(await seen("Ada: case resolved")).toBeTruthy();
  });

  it("sends nothing before support sees the last message of the person", async () => {
    const closing = { subject: "It is solved", text: "You can go on." };
    const app = await openCase({ support: { inbox, closing }, prepare: answered({}) });
    const { qb, outbox, read } = app;
    const address = outbox.messages[0]?.replyTo[0]?.address ?? "";
    const isRefused = async () => {
      await leave();
      await seen("The person wrote again. Read their message first.");
      expect(outbox.messages).toHaveLength(1);
      expect((await read()).status).toBe("in_progress");
    };
    await receiveEmail(qb, mailTo(address, { text: "Not solved" }));
    click("button", "Resolve");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    type("Tell it in one sentence", "It works");
    click("button", "Resolve and tell them", dialog);
    await isRefused();
    await seen("Not solved");

    const editor = await editorOf();
    act(() => {
      editor.commands.setContent("Try again");
    });
    type("Subject", "Your order");
    await receiveEmail(qb, mailTo(address, { text: "Still not solved" }));
    click("button", "Send email");
    await isRefused();
    await seen("Still not solved");
    click("button", "Send email");
    await leave();
    await waitFor(() => {
      expect(outbox.messages).toHaveLength(2);
    });
  });

  it("says when a file does not arrive", async () => {
    const { network } = await openCase({
      support: { inbox },
      prepare: answered({ files: [{ name: "screen.png", bytes: PNG }] }),
    });
    network.isDown = true;
    click("button", "screen.png");
    expect(await seen("There is no connection. Try again.")).toBeTruthy();
  });

  it("says that the person wrote back while the sent email is on the screen", async () => {
    const { qb, outbox } = await openCase({ support: { inbox } });
    await editorOf();
    await waitFor(() => {
      expect(sendButton().title).toBe("");
    });
    click("button", "Send email");
    await leave();
    await seen(/^Without an answer, it is back on your list/);
    const address = outbox.messages[0]?.replyTo[0]?.address ?? "";
    await receiveEmail(qb, mailTo(address, { text: "It works now" }));
    await press("button", "Confirm");
    await seen("Ada wrote back.");
    expect(screen.queryByRole("button", { name: /^Change when to look/ })).toBeNull();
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
    await seen("Leaving…");
    click("button", "Undo");
    await editorOf();
    await leave();
    expect(outbox.messages).toHaveLength(0);
    click("button", "Send email");
    await leave();
    await seen("Sent to Ada");
    expect(screen.queryByRole("tab", { name: "Preview" })).toBeNull();
    expect(outbox.messages).toHaveLength(1);
    expect(outbox.messages[0]).toMatchObject({ to: [{ address: "ada@example.com" }] });
    expect((await read()).status).toBe("waiting");
    await seen(/^Without an answer, it is back on your list/);
    await choose("Change when to look at it again", /^In two days/, "menuitem");
    await within(history()).findByText(/will look at it again: in two days/);
    click("button", "Write another");
    const editor = await editorOf();
    expect(editor.getText()).toBe("");
    act(() => {
      editor.commands.insertContent("One more thing");
    });
    type("Subject", "One more thing");
    click("button", "Send email");
    await leave();
    await seen("Sent to Ada");
    expect(outbox.messages).toHaveLength(2);
    click("button", "Next", screen.getByRole("region", { name: "History and reply" }));
    await gone("Sent to Ada");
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

  it("follows the cause with its suggested reply until someone writes", async () => {
    const { qb, id } = await openCase();
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent("<p>My own words</p>");
    });
    await seen(/^Draft saved/);
    await choose("Suggested replies", /^Try another card/);
    await waitFor(async () => {
      expect((await readIncident(qb, id, actor)).draft).toBeNull();
    });
    const { id: cause } = await causeByCode(qb, "ORD-UNFINISHED");
    const body = textToDocument("Finish your order here.");
    await updateCause(qb, cause, { replies: [{ name: "Finish it", subject: "One step", body }] });
    await confirmCause(qb, id, cause, actor);
    const refresh = () => act(() => vi.advanceTimersByTimeAsync(20 * 1000));
    await refresh();
    expect((await editorOf()).getText()).toBe("Finish your order here.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Subject").value).toBe("One step");
    type("Subject", "One more step");
    await seen(/^Draft saved/);
    await confirmCause(qb, id, (await causeByCode(qb, "ORD-REJECTED")).id, actor);
    await refresh();
    await seen("The payment was rejected");
    expect((await editorOf()).getText()).toBe("Finish your order here.");
  });

  it("knows who wrote the message while the server is slow", async () => {
    const { qb, id, network } = await openCase();
    const follow = async (code: string, text: string) => {
      const { id: cause } = await causeByCode(qb, code);
      const body = textToDocument(text);
      await updateCause(qb, cause, { replies: [{ name: text, subject: text, body }] });
      await confirmCause(qb, id, cause, actor);
      await act(() => vi.advanceTimersByTimeAsync(20 * 1000));
    };
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent("<p>My own words</p>");
    });
    await seen(/^Draft saved/);
    const answer = network.hold("DELETE");
    await choose("Suggested replies", /^Try another card/);
    await follow("ORD-UNFINISHED", "Finish your order here.");
    await seen("Saving…");
    expect((await editorOf()).getText()).toBe("Finish your order here.");
    type("Subject", "One more step");
    await act(answer);
    expect(screen.queryByText("Suggested reply, without changes")).toBeNull();
    await follow("ORD-REJECTED", "Try again.");
    expect((await editorOf()).getText()).toBe("Finish your order here.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Subject").value).toBe("One more step");
  });

  it("starts from a blank page or from another reply, and brings back the draft", async () => {
    await openCase();
    await editorOf();
    await choose("Suggested replies", "Start with a blank page", "menuitem");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Subject").value).toBe("");
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent("<p>My own words</p>");
    });
    await choose("Suggested replies", /^Try another card/);
    expect((await editorOf()).getText()).toContain("Your payment was rejected.");
    await seen("Your draft was replaced");
    click("button", "Undo");
    await waitFor(async () => {
      expect((await editorOf()).getText()).toBe("My own words");
    });
  });

  it.each([
    ["No opening recorded", {}],
    [/^Opened today at \d+:\d\d/, { at: new Date().toISOString() }],
    ["No way to know if they opened it", { hidden: true }],
  ])("says of an email with the pixel: %s", async (text, opened) => {
    await openCase({
      prepare: async ({ qb, id }) => {
        const body = textToDocument("Hi Ada");
        await sendReply(qb, id, { channel: "email", subject: "Hello", body }, "r1", actor);
        const sent = (await eventsIn(qb, id)).at(-1);
        const data = { ...sent?.data, opened };
        await qb.update("support-events", sent?.id ?? "", { data }, system);
      },
    });
    const mail = await within(history()).findByRole("button", { name: /^Hello/ });
    within(mail).getByText(text);
  });

  it.each([
    ["an answer", {}, null],
    ["an automatic answer", { headers: ["Auto-Submitted: auto-replied"] }, "No opening recorded"],
  ])("after %s, says of the email what is still true", async (_name, answer, state) => {
    await openCase({
      support: { inbox, openTracking: { publicUrl: "https://shop.example/api" } },
      prepare: answered({ text: "Thanks", ...answer }),
    });
    await within(history()).findByText("Thanks");
    expect(within(history()).queryByText(/^(Opened|No opening)/)?.textContent ?? null).toBe(state);
  });

  it("shows the email as the person will get it", async () => {
    await openCase();
    await editorOf();
    click("tab", "Preview");
    const frame = await screen.findByTitle("Preview");
    expect(frame.getAttribute("srcdoc")).toContain("Your payment was rejected.");
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    click("button", "As on a computer");
    click("button", "Write with a preview");
    await screen.findByRole("button", { name: "Back to the history" });
    await screen.findByTitle("Preview");
  });

  it("says when a message did not arrive, corrects the address and sends it again", async () => {
    const { email, outbox } = refusing("ada@example.com");
    const { read } = await openCase({ email });
    await editorOf();
    click("button", "Send email");
    await leave();
    await seen("Email: it was not sent");
    expect(screen.getAllByText(/The mailbox does not exist/).length).toBeGreaterThan(0);
    click("button", "Edit the message");
    await editorOf();
    click("button", "Correct the address");
    const dialog = await screen.findByRole("dialog", { name: "Correct the address" });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "ada@new.example" },
    });
    click("button", "Save and send again", dialog);
    await leave();
    await seen("Sent to Ada");
    expect(outbox.messages).toMatchObject([{ to: [{ address: "ada@new.example" }] }]);
    expect((await read()).status).toBe("waiting");
  });

  it("never writes twice when the answer of the server is lost", async () => {
    const { network, outbox, read } = await openCase();
    await editorOf();
    network.isLosing = true;
    click("button", "Send email");
    await leave();
    await screen.findByRole("button", { name: "Continue" });
    expect(screen.queryByRole("button", { name: "Send email" })).toBeNull();
    click("button", "Resolve");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    await within(dialog).findByText(/is on its way out/);
    click("button", "Cancel", dialog);
    network.isLosing = false;
    click("button", "Continue");
    await seen("Sent to Ada");
    expect(outbox.messages).toHaveLength(1);
    expect((await read()).status).toBe("waiting");
  });

  it("does not offer to send again a message that nobody can confirm", async () => {
    const error = vi.spyOn(console, "error").mockReturnValue();
    const email = { name: "down", send: () => Promise.reject(new Error("Socket closed")) };
    await openCase({ email });
    await editorOf();
    click("button", "Send email");
    await leave();
    await seen("There is no confirmation that it was sent");
    await within(history()).findByText(/^Not confirmed/);
    for (const name of ["Send email", "Edit the message"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    click("button", "Write another");
    expect((await editorOf()).getText()).toBe("");
    error.mockRestore();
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
    await seen("We do not have their phone");
    click("button", "Ask by email");
    expect((await editorOf()).getText()).toContain("What is your phone number?");
  });

  it("writes in the other channels of the app", async () => {
    const { shop } = await openCase({
      fill: (app) => {
        app.person("ada", { name: "Ada Lovelace", phone: "555-0111" });
        app.order("ada", "rejected", ago(hour));
      },
    });
    await editorOf();
    click("tab", "SMS");
    const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "SMS" });
    expect(box.value).toBe("");
    expect(screen.getByRole("button", { name: "Send SMS" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "Your order is safe" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await leave();
    await seen("Sent to Ada");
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

  it("opens on the channel the person wrote through, while it can be used", async () => {
    const origins = { sms: "SMS" };
    const { qb, go, shop } = await openConsole({ support: { origins } });
    const isChosen = async (person: string, tab: string) => {
      const input = { process: "returns", person, origin: "sms", summary: "Where is it?" };
      const { id } = await createIncident(qb, input, actor);
      act(() => {
        go(`/incidents/${id}`);
      });
      await waitFor(() => {
        expect(screen.getByRole("tab", { name: tab }).getAttribute("aria-selected")).toBe("true");
      });
    };
    await isChosen("linus", "SMS");
    expect(shop.people.get("ada")?.phone).toBeNull();
    await isChosen("ada", "Email");
  });

  it("is signed by who sends it, not by who has the case", async () => {
    const { outbox, read } = await openCase({
      prepare: ({ qb, id }) => assignIncident(qb, id, "leo", second),
    });
    await seen("Leo has this case. If you reply, it is signed with your name.");
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent('<p>Your support,</p><p><span data-variable="sender"></span></p>');
    });
    click("button", "Send email");
    await leave();
    await seen("Sent to Ada");
    expect(outbox.messages[0]?.text).toMatch(/Your support,\s+Ana/);
    expect((await read()).assignee).toBe("leo");
  });

  const { sender: who, ...others } = defaultVariables;
  const shouting = { label: "Who writes", value: () => "ANA" };
  it.each([
    ["agent", { ...others, agent: who }],
    ["sender", { ...others, sender: shouting }],
  ])("asks before the signature, when its variable is %s", async (key, variables) => {
    await openCase({ support: { variables } });
    const editor = await editorOf();
    act(() => {
      editor.commands.setContent(
        `<p>We need a number.</p><p><span data-variable="${key}"></span></p>`,
      );
    });
    click("button", "Edit Phone");
    const dialog = await screen.findByRole("dialog", { name: "Phone" });
    type("Value", "");
    click("button", "Save", dialog);
    await seen("We need to know");
    click("button", "Ask");
    await seen("In the message");
    const texts = (await editorOf()).getJSON().content.map((block) => JSON.stringify(block));
    expect(texts[1]).toContain("What is your phone number?");
    expect(texts[2]).toContain(key);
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
    await seen("Ada moved to In progress");
    // Who starts with a case keeps it.
    await choose("Person of support: Ana", "Nobody");
    await seen("Ada has no person of support");
    await choose("Person of support: Nobody", "Leo");
    await seen("Ada is with Leo");
    await choose("More options", "Low");
    await waitFor(async () => {
      expect((await read()).severity).toBe("low");
    });
    await choose("More options", "Hand off…", "menuitem");
    const dialog = await screen.findByRole("dialog", { name: "Hand off the case" });
    click("radio", "Provider", dialog);
    type(/^Which one/, "The bank");
    type("What they have to solve", "The charge was refused twice");
    click("button", "Hand off", dialog);
    await seen("Handed off to Provider");
    expect(await read()).toMatchObject({ resolver: "provider", resolverName: "The bank" });
    await within(history()).findByText(/handed the case off to The bank/);
    const lines = history().textContent;
    expect(lines).toContain("moved the case to “In progress”");
    expect(lines).toContain("assigned the case to Leo");
    expect(lines).toContain("left the case without a person");
    expect(lines).toContain("changed the severity to Low");
    await choose("More options", "Back to support", "menuitem");
    await within(history()).findByText(/took the case back/);
    expect((await read()).resolver).toBe("support");
  });

  it("confirms the cause, changes it and creates the one that is missing", async () => {
    const { qb, read } = await openCase();
    await press("button", "Confirm");
    await seen("Confirmed by Ana");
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
    click("button", "Ask");
    await seen("In the message");
    expect((await editorOf()).getText()).toContain("What is your phone number?");
    click("button", "Write it");
    type("Value", "555-0123");
    click("button", "Save", await screen.findByRole("dialog", { name: "Phone" }));
    await waitFor(async () => {
      expect(await read()).toMatchObject({ phone: "555-0123" });
    });
    expect(history().textContent).toContain("deleted Phone");
  });

  it("tells the person when it is resolved, and leaves it open if the email does not arrive", async () => {
    const { email, outbox, refused } = refusing("ada@example.com");
    const { read } = await openCase({
      email,
      support: { closing: { subject: "It is solved", text: "Hi {{name}},\n\nYou can go on." } },
      prepare: async ({ qb }) => {
        const [, grace] = await incidentsIn(qb);
        if (grace) await closeIncident(qb, grace.id, "They used another card", actor);
      },
    });
    const resolve = async () => {
      click("button", "Resolve");
      const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
      fireEvent.click(await within(dialog).findByLabelText(/^They used another card/));
      return dialog;
    };
    const dialog = await resolve();
    const tell = await within(dialog).findByLabelText<HTMLInputElement>("Tell them by email");
    expect(tell.checked).toBe(false);
    fireEvent.click(tell);
    expect(dialog.textContent).toContain("Hi Ada,");
    click("button", "Resolve and tell them", dialog);
    await seen("The message to Ada is leaving");
    await leave();
    await seen("The message was not sent");
    expect((await read()).status).not.toBe("resolved");

    refused.clear();
    const again = await resolve();
    fireEvent.click(within(again).getByLabelText("Tell them by email"));
    click("button", "Resolve and tell them", again);
    await leave();
    await seen("The case is resolved.");
    expect((await read()).status).toBe("resolved");
    expect(outbox.messages).toHaveLength(1);
  });

  it("does not bring the message back when it left and the case could not be resolved", async () => {
    const { outbox } = await openCase({
      support: { closing: { subject: "It is solved", text: "You can go on." } },
      send: (url, init) =>
        url.endsWith("/resolve")
          ? Promise.resolve(new Response(null, { status: 409 }))
          : fetch(url, init),
    });
    await editorOf();
    click("button", "Resolve");
    const dialog = await screen.findByRole("dialog", { name: "Resolve the case" });
    type("Tell it in one sentence", "They used another card");
    fireEvent.click(await within(dialog).findByLabelText("Tell them by email"));
    click("button", "Resolve and tell them", dialog);
    await leave();
    await seen("Sent to Ada");
    await seen("It could not be done. Try again.");
    expect(outbox.messages).toHaveLength(1);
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
    click("link", "Back to Support");
    expect(globalThis.location.search).toBe("?process=orders");
  });

  it("says when the case is not there or cannot be read", async () => {
    const { network } = await openConsole({ path: "/incidents/nothing" });
    await seen("This case does not exist");
    click("link", "Back to Support");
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
        await handOff(qb, id, { resolver: "development", note: "See the logs" }, second);
        await sendReply(qb, id, { channel: "email", subject: "Hello", body }, "r1", actor);
        const [order] = shop.orders;
        if (order) order.status = "shipped";
        await runSupport(qb);
      },
    });
    const text = history().textContent;
    expect(text).toContain("closed the case: the person got through");
    expect(text).toContain("handed the case off to Development");
    expect(text).toContain("See the logs");
    click("button", /^Hello/, history());
    expect(history().textContent).toContain("Hi Ada,");
  });
});
