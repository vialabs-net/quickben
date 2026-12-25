// @vitest-environment happy-dom
/** What the screens show to an agent and to a lead. */
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { assignIncident, updateCause } from "../src";

import { choose, gone, openConsole, press, seen, type } from "./console";
import { causeByCode, incidentsIn, onlyIncident } from "./read";
import { actor, ago, ana, hour, leo } from "./setup";

import type { App, OpenOptions } from "./console";

const names = (role: string, inside: HTMLElement = document.body) =>
  within(inside)
    .queryAllByRole(role)
    .map((element) => element.textContent);

/** Four people could not pay. Leo has the first case, which is late, and Ana the second. */
const many: OpenOptions = {
  fill: (shop) => {
    for (const [id, name] of [
      ["ada", "Ada Lovelace"],
      ["grace", "Grace Hopper"],
      ["linus", "Linus Torvalds"],
      ["edsger", "Edsger Dijkstra"],
    ] as const) {
      shop.person(id, { name });
      shop.order(id, "rejected", ago(hour));
    }
  },
  before: async ({ qb }: App) => {
    const [first, second] = await incidentsIn(qb);
    if (!first || !second) throw new Error("There are no cases");
    await assignIncident(qb, first.id, "leo", actor);
    await assignIncident(qb, second.id, "ana", actor);
    const deadlines = { ...first.deadlines, firstResponse: { dueAt: ago(hour).toISOString() } };
    await qb.update(
      "support-incidents",
      first.id,
      { deadlines },
      { user: null, overrideAccess: true },
    );
  },
};

describe("the board", () => {
  it("shows a lead what each person has, and filters by them", async () => {
    await openConsole(many);
    await press("button", "Team");
    const menu = await screen.findByRole("menu", { name: "Team" });
    await within(menu).findByText("Leo");
    expect(names("menuitem", menu)).toEqual(["LLeo1 open1 overdue", "AAna1 open", "Nobody2 open"]);
    await press("menuitem", /^LLeo|^Leo/, menu);
    await gone(/Grace Hopper/);
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(globalThis.location.search).toBe("?f.assignee=leo");

    await press("button", "Team");
    await press("menuitem", /Nobody/);
    await gone(/Ada Lovelace/);
    expect(globalThis.location.search).toBe("?f.assignee=-");
    await screen.findByText("Linus Torvalds");
  });

  it("shows an agent the cases, without the team, what is overdue or the groups", async () => {
    await openConsole({ ...many, user: leo, path: "?scope=overdue&f.assignee=ana" });
    // The four people, each one with their case.
    for (const name of ["Ada Lovelace", "Grace Hopper", "Linus Torvalds", "Edsger Dijkstra"]) {
      await seen(name);
    }
    expect(names("button")).not.toContain("Team");
    expect(screen.queryByRole("button", { name: "1 overdue" })).toBeNull();
    await press("button", "Which cases to see");
    expect(names("menuitemradio")).toEqual(["Open", "Mine", "Without a person", "Resolved today"]);
    await press("button", "Filters");
    expect(names("menuitem")).not.toContain("Person of support");
    await press("button", "View");
    expect(names("menuitemcheckbox")).toEqual([]);
  });

  it("offers a lead the group and what is overdue", async () => {
    await openConsole(many);
    await screen.findByRole("button", { name: "1 overdue" });
    await press("button", "View");
    expect(names("menuitemcheckbox")).toEqual(["Group the same cause"]);
  });
});

describe("a case", () => {
  const options = async () => names("menuitemradio", await screen.findByRole("menu"));
  const caseOf = async (index: number, user = leo) => {
    const app = await openConsole({ ...many, user });
    const { id = "" } = (await incidentsIn(app.qb))[index] ?? {};
    await seen("Ada Lovelace");
    app.go(`/incidents/${id}`);

    return { ...app, id };
  };

  it("an agent takes the case of another person, and cannot give it back", async () => {
    const { qb, id } = await caseOf(1);
    await press("button", "Person of support: Ana");
    expect(await options()).toEqual(["LAssign to me", "AAna"]);
    await press("menuitemradio", /Assign to me/);
    await seen("Grace is with you");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect((await incidentsIn(qb)).find((row) => row.id === id)).toMatchObject({ assignee: "leo" });
    // Now it is theirs, so they can leave it.
    await press("button", "Person of support: Leo");
    expect(await options()).toEqual(["LLeo", "Nobody"]);
  });

  it("an agent does not leave the case of another person without anyone", async () => {
    await caseOf(1);
    await press("button", "Status: In progress");
    expect(await options()).toEqual(["In progress", "Waiting for an answer", "Resolve…"]);
  });

  it.each([
    ["an agent", leo, 0],
    ["a lead", ana, 1],
  ] as const)("%s sees %3$i ways to the group", async (_who, user, count) => {
    await caseOf(1, user);
    await screen.findByRole("heading", { name: "Grace Hopper" });
    const link = { name: /other people with this cause/ };
    expect(screen.queryAllByRole("link", link)).toHaveLength(count);
  });
});

describe("the catalog", () => {
  const cause = async (user = leo) => {
    const app = await openConsole({ user, path: "/causes" });
    const { id } = await causeByCode(app.qb, "ORD-REJECTED");
    return { ...app, id };
  };

  it("an agent reads it, and changes nothing", async () => {
    await cause();
    await press("link", "The payment was rejected");
    await seen("Suggested replies");
    await seen("Try another card");
    for (const name of ["Edit", "Merge…", "Merge", "Create a cause"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    for (const name of ["Add", "Reply to the group", /Try another card/]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
  });

  it.each(["/group?cause=", "/causes/"])("an agent who types %s does not get there", async (to) => {
    const app = await openConsole({ user: leo });
    const { id } = await causeByCode(app.qb, "ORD-REJECTED");
    app.go(to === "/causes/" ? `/causes/${id}/replies/new` : `/group?cause=${id}`);

    if (to === "/causes/") await seen("Suggested replies");
    else await seen("Ada Lovelace");
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });

  it("an agent resolves without changing the known solution", async () => {
    const { qb } = await openConsole({
      user: leo,
      fill: (shop) => {
        shop.person("ada", { name: "Ada Lovelace" });
        shop.order("ada", "rejected");
      },
      before: async ({ qb: db }) => {
        const { id } = await causeByCode(db, "ORD-REJECTED");
        await updateCause(db, id, { knownSolution: "Pay again" });
      },
    });
    await choose("Options of the case of Ada Lovelace", "Resolve…");
    type("Tell it in one sentence", "They called the bank");
    expect(screen.queryByText("Add it to the known solution of this cause")).toBeNull();
    await press("button", /^Resolve/);
    await waitFor(async () => {
      expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });
    });
    expect(await causeByCode(qb, "ORD-REJECTED")).toMatchObject({ knownSolution: "Pay again" });
  });
});
