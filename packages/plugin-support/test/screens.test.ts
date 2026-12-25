// @vitest-environment happy-dom
import { createAdminI18n, missingMessages } from "@quickben/admin/i18n";
import { emailEditorMessages } from "@quickben/plugin-templates/email/editor";
import { describe, expect, it } from "vitest";

import { cleanEmail, firstName } from "../src";
import { SupportConsole, supportAdmin, supportMessages } from "../src/admin";
import { eventText } from "../src/admin/event-text";
import { dueOf, duration, excerptOf, term } from "../src/admin/format";
import { rankCauses, similarTo } from "../src/admin/search";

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

describe("what the person gave", () => {
  it("does not use a name that is only the start of the email", () => {
    const named = (name: string | null) => firstName({ name, email: "ada@example.com" });
    expect(named("Ada Lovelace")).toBe("Ada");
    expect(named("ADA LOVELACE")).toBe("Ada");
    expect([named("ada"), named("user42"), named(null)]).toEqual(["", "", ""]);
  });

  it("reads one address", () => {
    expect(cleanEmail(" Ana@Example.com ")).toBe("ana@example.com");
    expect(cleanEmail("ana@")).toBeNull();
    expect(cleanEmail(null)).toBeNull();
  });
});

describe("the page in the admin", () => {
  it("is one, with its text and the console inside", async () => {
    const extension = supportAdmin({ basePath: "/panel", apiUrl: "/data" });
    const [page] = extension.pages ?? [];
    expect(extension.catalogs).toEqual([supportMessages, emailEditorMessages]);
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
