// @vitest-environment happy-dom
import { createAdminI18n, missingMessages } from "@quickben/admin/i18n";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

import { firstName } from "../src";
import { SupportConsole, supportAdmin, supportMessages } from "../src/admin";
import {
  blockPlace,
  canConvert,
  convertBlock,
  duplicateBlock,
  removeBlock,
  textBlocks,
} from "../src/admin/editor-blocks";
import { fromMessage, isUnfinished, toMessage } from "../src/admin/editor-content";
import { Callout, LinkButton } from "../src/admin/editor-nodes";
import { eventText } from "../src/admin/event-text";
import { dueOf, duration, excerptOf, term } from "../src/admin/format";
import { rankCauses, similarTo } from "../src/admin/search";
import { emailColor } from "../src/email";
import { fillKnown, fillLine } from "../src/message";

import type { MessageDocument } from "../src";

const i18n = createAdminI18n({ locale: "en", timeZone: "America/New_York", overrides: {} });
const now = new Date("2026-05-20T16:00:00Z");
const options = { processes: [] };
const common = { process: "orders", severity: "high" } as const;
const at = (iso: string, kind: "firstResponse" | "solution" | "review" = "firstResponse") =>
  dueOf(
    i18n,
    options,
    {
      ...common,
      status: "new",
      resolvedAt: null,
      deadline: { kind, dueAt: iso, overdue: new Date(iso) < now },
    },
    now,
  );

describe("the text of the screens", () => {
  it("is complete in both languages", () => {
    expect(missingMessages(supportMessages)).toEqual([]);
  });

  it("says when a case is due", () => {
    expect(at("2026-05-20T16:40:00Z")).toMatchObject({ text: "Due in 40 min", tone: "now" });
    expect(at("2026-05-20T20:05:00Z")).toMatchObject({ text: "Due 4:05 PM", tone: "" });
    expect(at("2026-05-21T16:00:00Z").text).toBe("Due tomorrow");
    expect(at("2026-05-20T13:55:00Z")).toMatchObject({ text: "2 h 5 min late", tone: "bad" });
    expect(at("2026-05-21T16:00:00Z", "review").text).toBe("Review tomorrow");
    expect(at("2026-05-20T16:40:00Z").title).toBe(
      "High severity. First answer: due today at 12:40 PM",
    );
    const resolved = { ...common, status: "resolved", deadline: null } as const;
    expect(
      dueOf(i18n, options, { ...resolved, resolvedAt: "2026-05-20T15:00:00Z" }, now).text,
    ).toBe("11:00 AM");
    expect(
      dueOf(i18n, options, { ...resolved, resolvedAt: "2026-05-18T15:00:00Z" }, now).text,
    ).toBe("Mon, May 18");
  });

  it("shows the first sentence of an email after its greeting", () => {
    expect(excerptOf("Hello Ada:\n\nTry again now.\n\nThe shop")).toBe("Try again now.");
    expect(excerptOf("Yes, it is ready.\n\nThe shop")).toBe("Yes, it is ready.");
  });

  it("writes terms in hours and working days", () => {
    expect([90, 120, 24 * 60].map((minutes) => term(i18n, minutes, null))).toEqual([
      "90 minutes",
      "2 hours",
      "1 day",
    ]);
    expect(term(i18n, 16 * 60, 8 * 60)).toBe("2 working days");
    expect(duration(i18n, 3 * 24 * 60)).toBe("3 d");
  });

  it("tells each event in one line", () => {
    const names = {
      processes: [],
      data: [{ key: "phone", label: "Phone", ask: null }],
    };
    const tell = (type: Parameters<typeof eventText>[3]["type"], data: Record<string, unknown>) =>
      eventText(i18n, names, "orders", { type, data, actorName: "Ana" });
    expect(tell("cause", { cause: "B", from: "A" })).toBe("merged the cause “A” into “B”.");
    expect(tell("cause", { cause: "B", changed: false })).toBe("confirmed the cause.");
    expect(tell("assigned", { id: "ana", name: "Ana" })).toBe("took the case.");
    expect(tell("assigned", { id: "leo", name: "Leo" })).toBe("assigned the case to Leo.");
    expect(tell("datum", { key: "phone" })).toBe("wrote down Phone.");
    expect(tell("step", { step: "payment" })).toBe("moved on to “payment”.");
    expect(tell("resolved", { type: "duplicate", number: 7 })).toBe(
      "closed it as a duplicate of 7.",
    );
    expect(tell("deadline_missed", { kind: "solution" })).toBe(
      "The deadline of the solution passed.",
    );
    expect(tell("reopened", { reason: "It failed" })).toBe("reopened the case: It failed");
    expect(tell("contact", {})).toBe("corrected the contact data.");
    expect(tell("erased", {})).toBe("deleted the data of the person.");
    expect(tell("sent", {})).toBe("");
  });
});

describe("the search of causes", () => {
  const causes = [
    { id: "1", title: "The code does not arrive", explanation: null, step: "a" },
    { id: "2", title: "The payment was rejected", explanation: "The bank refused", step: "b" },
    { id: "3", title: "Wrong address", explanation: null, step: "b" },
  ].map((cause, index) => ({ ...cause, counts: { recent: index } }));

  it("finds one that says the same", () => {
    expect(similarTo("Rejected payments", causes)?.id).toBe("2");
    expect(similarTo("Payment of the shipping fee", causes)).toBeUndefined();
    expect(similarTo("", causes)).toBeUndefined();
  });

  it("orders them by what the person said, the step and how often", () => {
    const ids = (summary: string | null, step: string | null) =>
      rankCauses({ summary, step }, causes).map(({ cause }) => cause.id);
    expect(ids("The códe never arrived", null)[0]).toBe("1");
    expect(ids(null, "b")).toEqual(["3", "2", "1"]);
    expect(ids(null, null)).toEqual(["3", "2", "1"]);
  });
});

describe("the content of the editor", () => {
  const message: MessageDocument = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Hello" }] },
      { type: "button", attrs: { label: "Open", href: "https://shop.example" } },
      { type: "horizontalRule" },
    ],
  };

  it("is the message, with the text of a button as content", () => {
    const json = fromMessage(message);
    expect(json.content?.[1]).toMatchObject({ content: [{ type: "text", text: "Open" }] });
    expect(toMessage(json).content.slice(1)).toEqual(message.content.slice(1));
    expect(toMessage(json).content[0]).toMatchObject({ attrs: { level: 2 } });
  });

  it("leaves out what is not ready or not safe", () => {
    const text = (href: string) => ({
      type: "text",
      text: "x",
      marks: [{ type: "link", attrs: { href } }, { type: "code" }],
    });
    const json = {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "http://shop.example/a.png" } },
        { type: "button", attrs: { href: "javascript:alert(1)" }, content: [text("")] },
        { type: "paragraph", content: [text("javascript:alert(1)"), text("https://a.example")] },
      ],
    };
    expect(isUnfinished(json)).toBe(true);
    expect(toMessage(json).content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "x" },
          {
            type: "text",
            text: "x",
            marks: [{ type: "link", attrs: { href: "https://a.example" } }],
          },
        ],
      },
    ]);
    expect(toMessage({})).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("copies, deletes and converts a block", () => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), Callout, LinkButton],
      content: '<p>One</p><p>Two</p><div data-button="https://a.example">Go</div>',
    });
    const types = () => toMessage(editor.getJSON()).content.map(({ type }) => type);
    const first = { pos: 0 };
    const text = () => editor.getText({ blockSeparator: " " }).trim();
    duplicateBlock(editor, first);
    expect(text()).toBe("One One Two Go");
    removeBlock(editor, first);
    expect(text()).toBe("One Two Go");
    for (const [index, type] of [
      "paragraph",
      "heading",
      "heading",
      "bulletList",
      "orderedList",
      "blockquote",
      "callout",
    ].entries()) {
      const kind = textBlocks[index];
      if (kind) convertBlock(editor, first, kind);
      expect(types()).toEqual([type, "paragraph", "button"]);
    }
    expect(blockPlace(editor, first)).toEqual({ isFirst: true, isLast: false });
    const last = {
      pos: editor.state.doc.content.size - (editor.state.doc.lastChild?.nodeSize ?? 0),
    };
    expect(blockPlace(editor, last)).toEqual({ isFirst: false, isLast: true });
    expect([first, last].map((block) => canConvert(editor, block))).toEqual([true, false]);
    editor.destroy();
  });
});

describe("the data of a message", () => {
  it("fills what is known and leaves the rest to see", () => {
    const values = { name: "Ada", order: "" };
    expect(fillKnown("{{name}}, your order {{order}}", values)).toBe("Ada, your order {{order}}");
    expect(fillLine("{{name}}, your order {{order}}", values)).toBe("Ada, your order");
  });

  it("does not use a name that is only the start of the email", () => {
    const named = (name: string | null) => firstName({ name, email: "ada@example.com" });
    expect(named("Ada Lovelace")).toBe("Ada");
    expect(named("ADA LOVELACE")).toBe("Ada");
    expect([named("ada"), named("user42"), named(null)]).toEqual(["", "", ""]);
  });

  it("uses the color of the brand when it is one", () => {
    expect(emailColor({ name: "Acme", color: "#0f766e" })).toBe("#0f766e");
    expect(emailColor({ name: "Acme", color: "red;}" })).toMatch(/^#[\da-f]{6}$/);
  });
});

describe("the page in the admin", () => {
  it("is one, with its text and the console inside", async () => {
    const extension = supportAdmin({ basePath: "/panel", apiUrl: "/data" });
    const [page] = extension.pages ?? [];
    expect(extension.catalogs).toEqual([supportMessages]);
    const label = page?.label;
    const group = page?.group;
    expect(typeof label === "function" && label(i18n)).toBe("Support");
    expect(typeof group === "function" && group(i18n)).toBe("Work");
    const element = (await (page?.component as (props: object) => unknown)({})) as {
      type: unknown;
      props: object;
    };
    expect(element.type).toBe(SupportConsole);
    expect(element.props).toEqual({ apiUrl: "/data", basePath: "/panel/support" });
  });
});
