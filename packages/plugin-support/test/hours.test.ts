import { describe, expect, it } from "vitest";

import { hours, runSupport } from "../src";
import { dueAfter, workdayMinutes } from "../src/hours";

import { onlyIncident } from "./read";
import { setup } from "./setup";

const week = { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00", holidays: ["2026-03-10"] };
const due = (start: string, count: number, timeZone = "UTC") =>
  dueAfter(new Date(start), hours(count), week, timeZone).toISOString();

describe("working hours", () => {
  it("only count while support is open", () => {
    // 2026-03-06 is a Friday.
    expect(due("2026-03-06T10:00:00Z", 2)).toBe("2026-03-06T12:00:00.000Z");
    expect(due("2026-03-06T17:00:00Z", 2)).toBe("2026-03-09T10:00:00.000Z");
    expect(due("2026-03-07T03:00:00Z", 1)).toBe("2026-03-09T10:00:00.000Z");
    expect(due("2026-03-06T06:00:00Z", 9)).toBe("2026-03-06T18:00:00.000Z");
  });

  it("skip holidays and follow the time zone through a clock change", () => {
    expect(due("2026-03-09T17:00:00Z", 2)).toBe("2026-03-11T10:00:00.000Z");
    // Clocks change in New York on 2026-03-08: 9:00 is 14:00 UTC before and 13:00 UTC after.
    expect(due("2026-03-06T22:30:00Z", 1, "America/New_York")).toBe("2026-03-09T13:30:00.000Z");
  });

  it("make a day as long as support works", () => {
    expect(workdayMinutes(week)).toBe(9 * 60);
    expect(workdayMinutes(undefined)).toBe(24 * 60);
  });

  it("set the deadlines of the incidents", async () => {
    const everyDay = { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "10:00" };
    const { qb, shop } = await setup({ support: { workingHours: everyDay } });
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { deadlines, openedAt } = await onlyIncident(qb);
    // One day of work each day: 24 hours take 24 days.
    const length = +new Date(deadlines.solution?.dueAt ?? 0) - +new Date(openedAt);
    expect(length).toBeGreaterThan(hours(22 * 24));
  });

  it("have to be valid", async () => {
    const wrong = { days: [1], from: "18:00", to: "09:00" };
    await expect(setup({ support: { workingHours: wrong } })).rejects.toThrow("workingHours");
    await expect(setup({ support: { workingHours: { ...week, days: [0] } } })).rejects.toThrow(
      "workingHours",
    );
  });
});
