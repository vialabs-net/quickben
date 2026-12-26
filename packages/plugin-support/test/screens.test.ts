// @vitest-environment happy-dom
import { createAdminI18n, missingMessages } from "@quickben/admin/i18n";
import { emailEditorMessages } from "@quickben/plugin-templates/email/editor";
import { describe, expect, it } from "vitest";

import { cleanEmail, firstName } from "../src";
import { SupportConsole, supportAdmin, supportMessages } from "../src/admin";
import { eventText } from "../src/admin/event-text";
import {
  dueOf,
  duration,
  excerptOf,
  isOnlyQuote,
  placeOf,
  tallyOf,
  term,
} from "../src/admin/format";
import { answerSubject } from "../src/admin/message";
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

describe("where a case comes from", () => {
  const fact = { values: {}, filter: false, section: null };
  const ios = { label: "iPhone", icon: "apple" } as const;
  const facts = [
    { ...fact, key: "device", label: "Device", card: true, values: { ios } },
    { ...fact, key: "store", label: "Store", card: true },
    { ...fact, key: "signIn", label: "Signs in with", card: "fallback" as const },
    { ...fact, key: "locale", label: "Language", card: false },
  ];
  const origins = { app: { label: "App", icon: null } };

  it("says on the card what is known, and nothing of the rest", () => {
    const place = (known: Record<string, string>, origin: string | null = "app") =>
      placeOf(i18n, { facts, origins }, { origin, facts: known });
    const all = { device: "ios", store: "Springfield", signIn: "Google", locale: "es" };
    expect(place(all)).toEqual({
      icons: ["apple"],
      texts: ["Springfield"],
      title: "App, Device: iPhone, Store: Springfield, Signs in with: Google",
    });
    expect(place({ device: "ios", signIn: "Google" }).texts).toEqual(["Signs in with Google"]);
    expect(place({ device: "ios" })).toMatchObject({ icons: ["apple"], texts: [] });
    expect(place({}).texts).toEqual(["App"]);
    expect(place({}, null)).toEqual({ icons: [], texts: [], title: "" });
  });

  it("counts in a group the first fact that is known", () => {
    const count = (...known: Record<string, string>[]) =>
      tallyOf(
        i18n,
        { facts },
        known.map((entry) => ({ facts: entry })),
      ).map(({ value, count: many }) => [value, many]);
    const [google, apple] = [{ signIn: "Google" }, { signIn: "Apple" }];
    expect(count({ ...google, device: "ios" }, google)).toEqual([["iPhone", 1]]);
    expect(count(apple, google, {}, google)).toEqual([
      ["Google", 2],
      ["Apple", 1],
    ]);
    expect(count({}, {})).toEqual([]);
  });
});

describe("an email the person sent", () => {
  const quote = "> Hi Ada:\n>\n>> It failed\n> The shop";

  it.each([
    "",
    "On Sat, Dec 26, 2026 at 9:12 AM Acme <help@example.com> wrote:\n\n",
    "On Sat, Dec 26, 2026 at 9:12 AM The support team of Acme\n<help@example.com> wrote:\n",
    "El sáb, 26 dic 2026 a la(s) 9:12 a.m., Acme (<help@example.com>) escribió:\n\n",
    "El 26-12-2026, a la(s) 09:12, Acme <help@example.com> escribió:\n",
  ])("is only an earlier message after %j", (start) => {
    expect(isOnlyQuote(`${start}${quote}\n`)).toBe(true);
  });

  it.each([
    `It fails\n${quote}`,
    `${quote}\nIt fails`,
    `${quote}\nIt fails\n${quote}`,
    `Sent from my phone\n${quote}`,
    `It fails\nOn Sat, Dec 26, 2026 at 9:12 AM Acme wrote:\n${quote}`,
    `El 24 no pude entrar y mi hermano me escribió:\n${quote}`,
    "From: Acme <help@example.com>\nSent: Saturday, 9:12\nSubject: Hi\n\nHi Ada:",
    "On Sat, Dec 26, 2026 at 9:12 AM Acme wrote:",
  ])("can have something of the person in %j", (text) => {
    expect(isOnlyQuote(text)).toBe(false);
  });
});

describe("the subject of an answer", () => {
  const event = (type: "sent" | "received" | "note", data: Record<string, unknown>) => ({
    ...{ id: "1", type, data, at: now.toISOString(), actor: "staff" as const },
    ...{ actorName: null, body: null },
  });
  const subjectAfter = (...events: ReturnType<typeof event>[]) => answerSubject({ events });

  it("is the one of the last email", () => {
    expect(subjectAfter()).toBe("");
    expect(subjectAfter(event("note", { subject: "A note" }))).toBe("");
    const sent = event("sent", { subject: "Your order" });
    expect(subjectAfter(sent)).toBe("Re: Your order");
    expect(subjectAfter(sent, event("sent", { subject: "" }))).toBe("Re: Your order");
    expect(subjectAfter(sent, event("received", { subject: "RE: re : My card" }))).toBe(
      "Re: My card",
    );
    const away = event("received", { subject: "On holiday", automatic: true });
    expect(subjectAfter(sent, away)).toBe("Re: Your order");
    expect(subjectAfter(event("sent", { subject: "a".repeat(200) }))).toHaveLength(200);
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
