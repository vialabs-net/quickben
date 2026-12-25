import { describe, expect, it } from "vitest";

import { days, defineProcess, hours, minutes, support, watch } from "../src";

import { options, setup, Shop } from "./setup";

import type { Watch } from "../src";

interface Row {
  readonly id: string;
  readonly user: string | null;
  readonly at: Date;
}

const now = new Date("2026-05-31T12:00:00Z");
const row = (id: string, user: string | null, ago: number): Row => ({
  id,
  user,
  at: new Date(now.getTime() - ago),
});
const rows = [row("old", "a", hours(3)), row("new", "a", minutes(5)), row("nobody", null, 0)];

async function observe(overrides: Partial<Watch<Row>> = {}, open: string[] = []) {
  const { qb } = await setup();
  const inputs: object[] = [];
  const detect = watch<Row>({
    key: "row",
    load: ({ since, open: owners }) => {
      inputs.push({ since: since.toISOString(), open: owners });
      return Promise.resolve([...rows, row("gone", "erased", 0)]);
    },
    owner: ({ user }) => user,
    at: ({ at }) => at,
    who: (ids) =>
      new Map(
        ids
          .filter((id) => id !== "erased")
          .map((id) => [id, { subject: { key: `user:${id}` }, facts: { plan: "free" } }]),
      ),
    signal: ({ id }, { rows: own }) => ({
      kind: "done",
      summary: `${id} of ${String(own.length)}`,
    }),
    ...overrides,
  });
  return { observed: await detect({ now, open, qb }), inputs };
}

describe("watch", () => {
  it("observes the newest row of each owner that still exists", async () => {
    const { observed, inputs } = await observe({}, ["row:b", "other:c"]);
    expect(observed).toEqual([
      {
        track: "row:a",
        subject: { key: "user:a" },
        facts: { plan: "free" },
        signal: { kind: "done", summary: "new of 2" },
      },
    ]);
    expect(inputs).toEqual([{ since: "2026-05-01T12:00:00.000Z", open: ["b"] }]);
  });

  it("takes another window, another row and the facts of the row", async () => {
    const { observed, inputs } = await observe({
      window: days(1),
      pick: (own) => own.at(-1),
      facts: ({ id }) => ({ plan: id }),
    });
    expect(observed).toMatchObject([{ facts: { plan: "old" }, signal: { summary: "old of 2" } }]);
    expect(inputs).toMatchObject([{ since: "2026-05-30T12:00:00.000Z" }]);
  });
});

describe("the definition of the app", () => {
  const cause = { title: "X", firstResponseMinutes: 1, solutionMinutes: 1 };
  it.each([
    ["an unknown step", { causes: [{ ...cause, code: "A-X", step: "x" }] }],
    [
      "a repeated code",
      {
        causes: [
          { ...cause, code: "A-X" },
          { ...cause, code: "A-X" },
        ],
      },
    ],
    ["an id that is not one", { id: "Not an id" }],
  ])("is refused with %s", (_name, overrides) => {
    expect(() => defineProcess({ id: "a", label: "A", steps: [], ...overrides })).toThrow(
      "support",
    );
  });

  it("is refused with two processes of one id", () => {
    const shop = new Shop();
    const returns = defineProcess({ id: "returns", label: "Returns", steps: [] });
    expect(() => support(options(shop, { processes: [returns, returns] }))).toThrow("same id");
  });
});
