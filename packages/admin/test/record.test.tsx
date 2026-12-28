// @vitest-environment happy-dom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminI18nProvider } from "../src/i18n/context";
import {
  addDays,
  dayEnd,
  dayOf,
  daysBetween,
  isDay,
  phaseAt,
  RecordBoard,
  RecordCanvas,
  RecordCard,
  RecordColumns,
  RecordEvidence,
  RecordFacts,
  RecordGroup,
  RecordHeader,
  RecordInspector,
  RecordList,
  RecordMenu,
  RecordNote,
  RecordPage,
  RecordSection,
  RecordStatuses,
  RecordSubject,
  RecordTabs,
  RecordTiles,
  RecordTimeline,
  useAddress,
} from "../src/record";

import type { RecordTimelineProps, TimelineLane } from "../src/record";

const zone = "America/Santiago";
const today = "2026-12-06";

const resize = {
  run: vi.fn<() => void>(),
  stop: vi.fn<() => void>(),
  observe: vi.fn<(target: Element) => void>(),
};

beforeEach(() => {
  const callbacks: (() => void)[] = [];
  resize.run = vi.fn(() => {
    for (const callback of callbacks) callback();
  });
  resize.stop = vi.fn();
  resize.observe = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        callbacks.push(callback);
      }
      observe = resize.observe;
      disconnect = resize.stop;
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
const queryAll = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

describe("days", () => {
  it("reads a moment as its calendar day in a time zone", () => {
    expect(dayOf("2026-07-24T02:30:00Z", zone)).toBe("2026-07-23");
    expect(dayOf("2026-07-24", zone)).toBe("2026-07-24");
    expect(isDay("2026-07-23")).toBe(true);
    expect(isDay("2026-13-40")).toBe(false);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay(null)).toBe(false);
  });

  it("counts calendar days across months and clock changes", () => {
    expect(addDays("2026-02-27", 2)).toBe("2026-03-01");
    expect(addDays("2026-04-05", -1)).toBe("2026-04-04");
    expect(daysBetween("2026-02-27", "2026-03-01")).toBe(2);
    expect(daysBetween("2026-04-05", "2026-04-04")).toBe(-1);
    expect(dayEnd("2026-12-06", zone)).toBe(Date.parse("2026-12-06T23:59:59-03:00"));
    expect(dayEnd("2026-07-06", zone)).toBe(Date.parse("2026-07-06T23:59:59-04:00"));
    // At midnight the clocks go back to 23:00 in April, and to 01:00 in September.
    expect(dayEnd("2026-04-04", zone)).toBe(Date.parse("2026-04-04T23:59:59-04:00"));
    expect(dayEnd("2026-09-05", zone)).toBe(Date.parse("2026-09-05T23:59:59-04:00"));
    expect(dayEnd("2026-10-31", "America/New_York")).toBe(Date.parse("2026-10-31T23:59:59-04:00"));
  });

  it("ends a period on the day the next one starts", () => {
    const first = { from: "2023-11-02T15:00:00Z", to: "2024-03-15T15:00:00Z" };
    const second = { from: "2024-03-15T15:00:00Z", to: null };
    expect(phaseAt(first, "2024-03-14", zone)).toBe("current");
    expect(phaseAt(second, "2024-03-14", zone)).toBe("later");
    expect(phaseAt(first, "2024-03-15", zone)).toBe("ended");
    expect(phaseAt(second, "2024-03-15", zone)).toBe("current");
    expect(phaseAt({ from: null, to: null }, "1990-01-01", zone)).toBe("current");
  });
});

describe("RecordTimeline", () => {
  const owners: TimelineLane = {
    id: "owner",
    label: "Owner",
    color: "navy",
    rows: [
      {
        id: "first",
        label: "Mill Works",
        from: "2023-11-02T15:00:00Z",
        to: "2024-03-15T15:00:00Z",
      },
      { id: "second", label: "North Rentals", from: "2024-03-15T15:00:00Z", to: null },
      { id: "undated", label: "Ana", from: null, to: null },
    ],
  };
  const timeline = (props: Partial<RecordTimelineProps> = {}, locale = "en") => (
    <AdminI18nProvider value={{ locale, timeZone: zone, overrides: {} }}>
      <RecordTimeline
        title="History"
        lanes={[owners]}
        cut={today}
        today={today}
        onCut={vi.fn()}
        {...props}
      />
    </AdminI18nProvider>
  );
  const extent = (bar: HTMLElement) => ({
    left: Number.parseFloat(bar.style.left),
    right: Number.parseFloat(bar.style.left) + Number.parseFloat(bar.style.width),
  });
  const labels = () => queryAll(".qb-record-tick").map((tick) => tick.textContent);

  it("goes from the first date to today and draws an open period to the edge", () => {
    render(timeline());
    const [first, second, undated] = queryAll(".qb-record-bar").map(extent);
    expect(first!.left).toBeCloseTo(3.85, 1);
    expect(second!.left).toBeCloseTo(first!.right, 5);
    expect(second!.right).toBe(100);
    expect(undated).toEqual({ left: 0, right: 100 });
    expect(queryAll(".qb-record-row").map((row) => row.dataset.phase)).toEqual([
      "ended",
      "current",
      "current",
    ]);
  });

  it("labels years by number, months by name and a short scale by day", () => {
    const { rerender } = render(timeline());
    expect(labels()).toEqual(["2024", "2025", "2026"]);
    const since = (from: string) => ({
      lanes: [{ ...owners, rows: [{ id: "a", label: "Ana", from, to: null }] }],
    });
    rerender(timeline(since("2026-05-20T12:00:00Z"), "es-CL"));
    expect(labels()).toEqual(["jun 2026", "jul", "ago", "sept", "oct", "nov", "dic"]);
    rerender(timeline(since("2026-12-01T12:00:00Z")));
    expect(labels()).toContain("Nov 15");
    // It is already Sunday the 6th in UTC when Saturday ends here.
    rerender(timeline({ ...since("2026-11-20"), today: "2026-12-05", cut: "2026-12-05" }));
    expect(labels()).toEqual(["Nov 8", "Nov 15", "Nov 22", "Nov 29"]);
  });

  it("draws a day from its first moment in the time zone", () => {
    const markers = ["2026-11-20", "2026-11-20T03:00:00Z"].map((at) => ({
      id: at,
      kind: "file",
      at,
      label: at,
    }));
    render(timeline({ lanes: [], markers }));
    const [day, moment] = queryAll(".qb-record-marker").map((marker) => marker.style.left);
    expect(day).toBe(moment);
  });

  it("covers the last year when nothing has a date", () => {
    const onCut = vi.fn();
    render(timeline({ lanes: [{ ...owners, rows: [owners.rows![2]!] }], onCut }));
    const slider = screen.getByRole("slider", { name: "Cut-off date" });
    expect(slider.getAttribute("max")).toBe("379");
    fireEvent.change(slider, { target: { value: "0" } });
    expect(onCut).toHaveBeenCalledWith("2025-11-22");
  });

  it("shows the cut date on the scale", () => {
    const { rerender } = render(timeline());
    const shown = () => query("output")!;
    expect(shown().textContent).toBe("Today");
    expect(shown().dataset.align).toBe("end");
    rerender(timeline({ cut: "2025-01-15" }));
    expect(shown().textContent).toBe("Jan 15, 2025");
    expect(shown().dataset.align).toBe("center");
    rerender(timeline({ cut: "2023-11-03" }));
    expect(shown().dataset.align).toBe("start");
  });

  it("selects a period by its name or its bar", () => {
    const onSelect = vi.fn();
    render(timeline({ onSelect, selectedId: "second" }));
    expect(screen.getByRole("button", { name: "North Rentals", pressed: true })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Mill Works", pressed: false }));
    fireEvent.click(queryAll(".qb-record-bar")[2]!);
    expect(onSelect.mock.calls).toEqual([["first"], ["undated"]]);
  });

  it("draws totals as steps and leaves out the days after today", () => {
    const fleet: TimelineLane = {
      id: "owner",
      label: "Owner",
      totals: [
        { day: "2025-01-01", total: 10 },
        { day: "2026-01-01", total: 40 },
        { day: "2027-01-01", total: 0 },
      ],
      totalLabel: (total) => `${String(total)} machines`,
    };
    const { rerender } = render(timeline({ lanes: [fleet] }));
    expect(screen.getByText("40 machines")).toBeDefined();
    const line = query(".qb-record-totals path + path")!.getAttribute("d")!;
    expect(line.match(/V[\d.]+/g)).toEqual(["V75", "V0"]);
    rerender(timeline({ lanes: [fleet], cut: "2025-06-01" }));
    expect(screen.getByText("10 machines")).toBeDefined();
    rerender(timeline({ lanes: [{ ...fleet, totalLabel: undefined }], cut: "2024-06-01" }));
    expect(query(".qb-record-totals strong")!.textContent).toBe("0");
  });

  it("puts what happened on the scale, with a legend of the kinds it uses", () => {
    const onOpen = vi.fn();
    render(
      timeline({
        markers: [
          { id: "sale", kind: "sale", at: "2024-03-15T15:00:00Z", label: "Sale 12", href: "/s/12" },
          { id: "file", kind: "file", at: "2025-01-10T15:00:00Z", label: "Invoice", onOpen },
          { id: "other", kind: "other", at: "2025-02-10T15:00:00Z", label: "Visit" },
        ],
        markerKinds: {
          sale: { label: "Sale", color: "blue" },
          file: { label: "File", shape: "bar" },
          unused: { label: "Unused" },
        },
      }),
    );
    expect(screen.getByRole("link", { name: "Sale 12" }).getAttribute("href")).toBe("/s/12");
    fireEvent.click(screen.getByRole("button", { name: "Invoice" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(queryAll(".qb-record-legend li").map((item) => item.textContent)).toEqual([
      "Sale",
      "File",
    ]);
    expect(screen.getByText("Events")).toBeDefined();
  });

  it("puts one marker over the other when they would cover each other", () => {
    const days = ["2025-06-01", "2024-03-15", "2024-03-16", "2024-03-17"];
    render(
      timeline({ markers: days.map((at) => ({ id: at, kind: "file", at, label: `File ${at}` })) }),
    );
    const markers = queryAll(".qb-record-marker");
    expect(markers.map((marker) => marker.getAttribute("aria-label"))).toEqual([
      "File 2024-03-15",
      "File 2024-03-16",
      "File 2024-03-17",
      "File 2025-06-01",
    ]);
    const tops = markers.map((marker) => Math.round(Number.parseFloat(marker.style.top)));
    expect(tops).toEqual([17, 50, 83, 17]);
    expect(query(".qb-record-markers")!.style.getPropertyValue("--_qb-levels")).toBe("3");
  });

  it("leaves the width of a marker between them on a narrow scale", () => {
    const markers = ["2024-03-15", "2024-04-20"].map((at) => ({
      id: at,
      kind: "file",
      at,
      label: at,
    }));
    render(timeline({ markers }));
    const levels = () => query(".qb-record-markers")!.style.getPropertyValue("--_qb-levels");
    act(resize.run);
    expect(levels()).toBe("1");
    Object.defineProperty(query(".qb-record-markers .qb-record-track")!, "clientWidth", {
      value: 300,
    });
    act(resize.run);
    expect(levels()).toBe("2");
  });

  it("explains how each status is drawn only when there is more than one", () => {
    const [first, second] = owners.rows!;
    const lanes = [{ ...owners, rows: [{ ...first!, status: "proposed" as const }] }];
    const { rerender } = render(timeline({ lanes }));
    expect(query(".qb-record-legend")).toBeNull();
    rerender(timeline({ lanes: [{ ...owners, rows: [...lanes[0]!.rows, second!] }] }));
    expect(within(query(".qb-record-legend")!).getByText("Proposed")).toBeDefined();
  });
});

describe("RecordCanvas", () => {
  const place = (element: Element, top: number, height: number, left = 0) => {
    element.getBoundingClientRect = () => new DOMRect(left, top, 100, height);
  };

  it("draws a line to each wired element, again when their size changes", () => {
    render(
      <RecordCanvas
        stage="Lathe"
        wires={[{ id: "owner", selected: true }, { id: "gone" }]}
        caption="Pictures of the model"
        className="mine"
      >
        <RecordGroup label="Owner" detail="2 of them" color="navy" wire="owner">
          Mill Works
        </RecordGroup>
      </RecordCanvas>,
    );
    const lines = () => queryAll(".qb-record-gutter path").map((path) => path.getAttribute("d"));
    expect(lines()).toHaveLength(2);
    place(query(".qb-record-canvas")!, 0, 200);
    place(query(".qb-record-relations")!, 0, 200, 472);
    place(query('[data-wire="owner"]')!, 100, 60);
    act(() => {
      resize.run();
    });
    expect(lines()).toEqual(["M-200 100H0", "M0 100C36 100 36 130 72 130"]);
    expect(resize.observe).toHaveBeenCalledWith(query('[data-wire="owner"]'));
    expect(query("[data-selected]")).not.toBeNull();
    expect(screen.getByText("Pictures of the model")).toBeDefined();
    expect(screen.getByRole("region", { name: "Owner" }).textContent).toContain("2 of them");
  });

  it("shows a message in place of the relations", () => {
    render(
      <RecordCanvas
        emphasis="relations"
        stage={
          <RecordSubject title="Ana" mark={<i>A</i>}>
            No machines
          </RecordSubject>
        }
        wires={[]}
        message="Nothing to show."
      >
        <p>Relations</p>
      </RecordCanvas>,
    );
    expect(screen.getByText("Nothing to show.")).toBeDefined();
    expect(screen.queryByText("Relations")).toBeNull();
    expect(screen.getByText("No machines")).toBeDefined();
    expect(query(".qb-record-canvas")!.dataset.emphasis).toBe("relations");
    expect(queryAll(".qb-record-gutter path")).toHaveLength(0);
  });

  it("says that a relation is not confirmed in place of its note", () => {
    const onSelect = vi.fn();
    const card = { title: "Mill Works", kicker: "Owner", note: "since 2024", onSelect };
    render(
      <RecordTiles size="row">
        <RecordCard {...card} media={<img alt="" />} footer="2 files" selected />
        <RecordCard {...card} status="disputed" color="navy" />
        <RecordCard title="Ana" onSelect={onSelect} />
      </RecordTiles>,
    );
    const [confirmed, disputed, plain] = screen.getAllByRole("button");
    expect(confirmed!.textContent).toBe("Ownersince 2024Mill Works2 files");
    expect(confirmed!.getAttribute("aria-pressed")).toBe("true");
    expect(disputed!.textContent).toBe("OwnerDisputedMill Works");
    expect(plain!.textContent).toBe("Ana");
    fireEvent.click(plain!);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(query(".qb-record-tiles")!.dataset.size).toBe("row");
  });
});

describe("RecordBoard", () => {
  const board = (day: string, onChange = vi.fn()) => (
    <RecordBoard
      title="Relations"
      description="Who has each role."
      cut={{ day, today, onChange }}
      inspector={
        <RecordInspector label="Detail" kicker="Owner" title="Mill Works" standing="In force" />
      }
      timeline="Timeline"
    >
      Canvas
    </RecordBoard>
  );

  it("takes a past date, or today as no date", () => {
    const onChange = vi.fn();
    const { rerender } = render(board("2025-03-01", onChange));
    const date = screen.getByLabelText("Cut-off date");
    fireEvent.change(date, { target: { value: "2024-01-01" } });
    fireEvent.change(date, { target: { value: today } });
    fireEvent.change(date, { target: { value: "2027-01-01" } });
    fireEvent.change(date, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(onChange.mock.calls).toEqual([["2024-01-01"], [null], [null]]);
    rerender(board(today, onChange));
    expect(screen.getByRole("button", { name: "Today" })).toHaveProperty("disabled", true);
    expect(query(".qb-record-columns")!.textContent).toBe("CanvasOwnerIn forceMill WorksTimeline");
  });

  it("has no date without `cut`", () => {
    render(<RecordBoard title="Relations">Canvas</RecordBoard>);
    expect(screen.queryByLabelText("Cut-off date")).toBeNull();
    expect(query(".qb-record-columns")!.dataset.inspector).toBe("false");
  });

  it("keeps the timeline under the pointer while the date is dragged", () => {
    /** In pixels: the header, the canvas and, under them, the timeline. */
    let header = 0;
    let canvas = 300;
    const minimum = () => query(".qb-record-main")!.style.minHeight;
    const height = () => Math.max(canvas, Number.parseFloat(minimum()) || 0);
    const layout = (content: string) => (
      <div style={{ overflowY: "auto" }} data-testid="page">
        <RecordPage>
          <RecordBoard
            title="Relations"
            timeline={
              <div className="qb-record-timeline">
                <input type="range" aria-label="Date" />
              </div>
            }
          >
            {content}
          </RecordBoard>
        </RecordPage>
      </div>
    );
    const { rerender } = render(layout("two"));
    const page = screen.getByTestId("page");
    Object.defineProperty(page, "scrollHeight", { value: 2000 });
    Object.defineProperty(page, "clientHeight", { value: 500 });
    page.scrollTop = 100;
    const whole = query(".qb-record")!;
    Object.defineProperty(whole, "offsetHeight", { value: 1200 });
    const place = (selector: string, rect: () => DOMRect) => {
      query(selector)!.getBoundingClientRect = rect;
    };
    const top = () => header - page.scrollTop;
    place(".qb-record-columns", () => new DOMRect(0, top(), 900, 1000));
    place(".qb-record-main", () => new DOMRect(0, top(), 900, height()));
    place(".qb-record-timeline", () => new DOMRect(0, top() + height(), 900, 200));
    const seen = () => query(".qb-record-timeline")!.getBoundingClientRect().top;
    const drag = (size: number) => {
      canvas = size;
      rerender(layout(`canvas of ${String(size)}`));
    };

    drag(320);
    expect(seen()).toBe(220);
    fireEvent.pointerDown(query(".qb-record-columns")!);
    drag(300);
    expect(seen()).toBe(200);

    fireEvent.pointerDown(screen.getByLabelText("Date"));
    expect(whole.style.minHeight).toBe("1200px");
    drag(220);
    expect([seen(), minimum(), page.scrollTop]).toEqual([200, "300px", 100]);
    expect(page.style.getPropertyValue("overflow-anchor")).toBe("none");
    drag(340.4);
    expect([seen(), minimum(), page.scrollTop]).toEqual([200, "341px", 141]);
    expect(whole.style.minHeight).toBe("1241px");
    // The date takes a second line in the header.
    header = 20;
    drag(340.4);
    expect([seen(), minimum(), page.scrollTop]).toEqual([200, "341px", 161]);
    drag(250);
    fireEvent.pointerUp(document.body);
    expect([seen(), minimum(), page.scrollTop]).toEqual([200, "", 70]);
    expect(whole.style.minHeight).toBe("");
    expect(page.style.getPropertyValue("overflow-anchor")).toBe("");
    drag(260);
    expect(seen()).toBe(210);
  });

  it("keeps the window still when nothing else scrolls", () => {
    const anchor = () => document.body.style.getPropertyValue("overflow-anchor");
    render(
      <RecordBoard title="Relations" timeline={<input type="range" aria-label="Date" />}>
        Canvas
      </RecordBoard>,
    );
    fireEvent.pointerDown(screen.getByLabelText("Date"));
    expect(anchor()).toBe("none");
    fireEvent.pointerCancel(document.body);
    expect(anchor()).toBe("");
  });
});

describe("RecordTabs", () => {
  const scroll = vi.fn();
  beforeEach(() => {
    scroll.mockReset();
    Element.prototype.scrollIntoView = scroll;
  });

  const tabs = (current: string, start?: boolean) => (
    <RecordTabs
      label="Sections"
      tabs={[
        { id: "files", label: "Files" },
        { id: "sales", label: "Sales" },
      ]}
      current={current}
      onChange={vi.fn()}
      start={start}
    >
      Content
    </RecordTabs>
  );

  it("shows the panel that the person chose, and leaves the page still for other changes", () => {
    const { rerender } = render(tabs("files"));
    rerender(tabs("sales"));
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    rerender(tabs("files"));
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "nearest", behavior: "smooth" });
    vi.spyOn(globalThis, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    fireEvent.click(screen.getByRole("tab", { name: "Sales" }));
    rerender(tabs("sales"));
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", behavior: "auto" });
  });

  it("starts the page at the tabs until the person moves it", () => {
    vi.useFakeTimers();
    const { unmount } = render(tabs("files"));
    resize.run();
    expect(scroll).not.toHaveBeenCalled();
    unmount();
    render(tabs("files", true));
    resize.run();
    resize.run();
    expect(scroll.mock.calls).toEqual([[{ block: "start" }], [{ block: "start" }]]);
    fireEvent.wheel(document.body);
    expect(resize.stop).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(5000);
    expect(resize.stop).toHaveBeenCalledTimes(2);
  });

  it("moves between the tabs with the keyboard", () => {
    const onChange = vi.fn();
    render(
      <RecordTabs
        label="Sections"
        tabs={[
          { id: "files", label: "Files", count: 1200 },
          { id: "sales", label: "Sales" },
          { id: 'notes "2026"', label: "Notes" },
        ]}
        current="files"
        onChange={onChange}
        actions={<button type="button">Refresh</button>}
      >
        Content
      </RecordTabs>,
    );
    const [files, sales, notes] = screen.getAllByRole("tab");
    expect(files!.textContent).toBe("Files1,200");
    expect([files, sales, notes].map((tab) => tab!.tabIndex)).toEqual([0, -1, -1]);
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(files!.id);
    const reached = ["ArrowRight", "ArrowLeft", "End", "Home", "a"].map((key) => {
      fireEvent.keyDown(files!, { key });
      return document.activeElement;
    });
    expect(reached).toEqual([sales, notes, notes, files, files]);
    expect(onChange.mock.calls.flat()).toEqual(["sales", 'notes "2026"', 'notes "2026"', "files"]);
    fireEvent.click(sales!);
    expect(onChange).toHaveBeenLastCalledWith("sales");
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDefined();
  });
});

describe("header and detail", () => {
  it("leaves out what the record does not have", () => {
    render(
      <RecordPage className="mine">
        <RecordHeader
          back={{ href: "/machines", label: "Machines" }}
          mark={<b>L-20</b>}
          title="Lathe"
          hint="LATHE 20"
          meta={["2020", null, "", undefined, "Grey"]}
        />
        <RecordFacts
          layout="columns"
          facts={[
            ["Year", 2020],
            ["Color", ""],
            ["Weight", null],
            ["Hours", 0],
          ]}
        />
      </RecordPage>,
    );
    expect(screen.getByRole("link", { name: "Machines" }).getAttribute("href")).toBe("/machines");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "2020",
      "Grey",
    ]);
    expect(queryAll("dt").map((term) => term.textContent)).toEqual(["Year", "Hours"]);
  });

  it("opens what each state speaks of", () => {
    const onSelect = vi.fn();
    render(
      <RecordStatuses
        label="Papers"
        items={[
          { id: "a", label: "Permit", tone: "green", href: "/permit" },
          { id: "b", label: "Insurance", tone: "red", onSelect },
          { id: "c", label: "Review", absent: true, hint: "Not there" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Papers" });
    expect(within(list).getByRole("link", { name: "Permit" }).getAttribute("href")).toBe("/permit");
    fireEvent.click(within(list).getByRole("button", { name: "Insurance" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(within(list).getByTitle("Not there").textContent).toBe("Review");
  });

  it("lists sources and rows, with a link or an action when they have one", () => {
    const onSelect = vi.fn();
    render(
      <RecordColumns>
        <RecordSection title="Sources">
          <RecordEvidence
            items={[
              { id: "a", title: "Registry", action: { label: "Open", href: "/r/1" } },
              {
                id: "b",
                title: "Contract",
                detail: "Seen in May",
                disputes: true,
                action: { label: "Show", onSelect },
              },
              { id: "c", title: "User" },
            ]}
          />
        </RecordSection>
        <RecordSection title="Sales">
          <RecordList
            items={[
              { id: "1", title: "Sale 1", detail: "Lathe", end: "May 2024", href: "/s/1" },
              { id: "2", title: "Sale 2", mark: <b>2</b>, end: 0 },
            ]}
          />
        </RecordSection>
      </RecordColumns>,
    );
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/r/1");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(queryAll("[data-disputes]")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Sale 1 Lathe May 2024" })).toBeDefined();
    expect(query('[data-mark="true"]')!.textContent).toBe("2Sale 20");
  });

  it("opens a folded group only when the current entry is in it", () => {
    const onSelect = vi.fn();
    const menu = (current: string) => (
      <RecordMenu
        label="Files"
        current={current}
        onSelect={onSelect}
        groups={[
          { title: "Papers", items: [{ id: "permit", title: "Permit" }], note: "No insurance." },
          { title: "Empty", items: [] },
          {
            title: "Technical (1)",
            folded: true,
            items: [{ id: "log", title: "Log", badge: "x" }],
            note: "Kept for a year.",
          },
        ]}
      >
        <RecordNote>Updated today.</RecordNote>
      </RecordMenu>
    );
    const { rerender } = render(menu("permit"));
    const folded = () => query("details") as HTMLDetailsElement;
    expect(folded().open).toBe(false);
    expect(screen.getByRole("button", { name: "Permit", current: true })).toBeDefined();
    expect(screen.getByText("No insurance.")).toBeDefined();
    fireEvent.click(screen.getByText("Log"));
    expect(onSelect).toHaveBeenCalledWith("log");
    rerender(menu("log"));
    expect(folded().open).toBe(true);
    expect(folded().textContent).toContain("Kept for a year.");
    expect(screen.getByRole("navigation", { name: "Files" })).toBeDefined();
  });
});

describe("useAddress", () => {
  function Page({ tab, at }: Readonly<{ tab: string | null; at: string | null }>) {
    useAddress({ tab, at });
    return null;
  }

  it("keeps the view in the address, once for changes in a row", () => {
    vi.useFakeTimers();
    globalThis.history.replaceState(null, "", "/machines/1?from=list&at=2024-01-01");
    const replace = vi.spyOn(globalThis.history, "replaceState");
    const { rerender } = render(<Page tab="files" at="2024-01-01" />);
    rerender(<Page tab="files" at="2024-02-01" />);
    rerender(<Page tab="files" at="2024-03-01" />);
    vi.advanceTimersByTime(250);
    // With another state, Next does not read the address.
    expect(replace).toHaveBeenCalledExactlyOnceWith(null, "", expect.any(URL));
    expect(globalThis.location.search).toBe("?from=list&at=2024-03-01&tab=files");
    rerender(<Page tab="" at={null} />);
    vi.advanceTimersByTime(250);
    expect(globalThis.location.search).toBe("?from=list");
  });
});
