// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminI18nProvider } from "../src/i18n/context";
import { Kanban } from "../src/kanban";

import type { KanbanProps } from "../src/kanban";

type Item = { key: string; name: string };
type Stage = "pending" | "review" | "done";

const item = { key: "ticket-1", name: "Invoice" };
const props: KanbanProps<Item, Stage> = {
  label: "Work",
  columns: [
    { id: "pending", title: "Pending", items: [item], total: 81 },
    { id: "review", title: "Review", items: [] },
  ],
  getItemId: (entry) => entry.key,
  getItemLabel: (entry) => entry.name,
};

describe("Kanban", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders cards by default and leaves read-only items static", () => {
    render(<Kanban {...props} />);
    expect(screen.getByRole("region", { name: "Work" }).getAttribute("data-variant")).toBe("cards");
    expect(screen.getByText("81")).toBeDefined();
    expect(screen.getByText("No items")).toBeDefined();
    expect(screen.getByText("Invoice")).toBeDefined();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets the host render card details, actions and footers", () => {
    const open = vi.fn();
    render(
      <Kanban
        {...props}
        variant="dividers"
        onOpen={open}
        empty="None"
        renderColumnAction={(column) => <button type="button">Add to {column.title}</button>}
        renderColumnIcon={(column) => <span>{column.id}</span>}
        renderColumnFooter={(column) => column.total && <a href="/work">View all</a>}
        renderCard={(entry) => <strong>{entry.key}</strong>}
      />,
    );
    expect(screen.getByText("None")).toBeDefined();
    expect(screen.getByText("Add to Review")).toBeDefined();
    expect(screen.getByText("pending")).toBeDefined();
    expect(screen.getByText("View all")).toBeDefined();
    fireEvent.click(screen.getByText("ticket-1"));
    expect(open).toHaveBeenCalledWith(item);
  });

  it("only offers allowed destinations and waits for the host to apply a move", () => {
    const onMove = vi.fn();
    render(
      <Kanban
        {...props}
        onMove={onMove}
        destinations={[...props.columns, { id: "done", title: "Done" }]}
        canMove={(move) => move.to !== "review"}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Move Invoice to" });
    expect(within(select).queryByText("Review")).toBeNull();
    expect(within(select).queryByText("Pending")).toBeNull();
    fireEvent.change(select, { target: { value: "done" } });
    expect(onMove).toHaveBeenCalledExactlyOnceWith({ item, from: "pending", to: "done" });
    expect(
      within(screen.getByRole("region", { name: "Pending" })).getByText("Invoice"),
    ).toBeDefined();
  });

  it.each(["review", "done"] as const)("restores menu focus after a move to %s", (to) => {
    const onMove = vi.fn();
    const destinations = [...props.columns, { id: "done" as const, title: "Done" }];
    const { rerender } = render(<Kanban {...props} onMove={onMove} destinations={destinations} />);
    const select = screen.getByRole("combobox", { name: "Move Invoice to" });
    select.focus();
    fireEvent.change(select, { target: { value: to } });
    expect(document.activeElement).toBe(select);

    rerender(
      <Kanban
        {...props}
        columns={props.columns.map((column) => ({
          ...column,
          items: column.id === to ? [item] : [],
        }))}
        destinations={destinations}
        onMove={onMove}
      />,
    );
    expect(document.activeElement).toBe(
      to === "review"
        ? within(screen.getByRole("region", { name: "Review" })).getByRole("combobox")
        : screen.getByRole("region", { name: "Work" }),
    );
  });

  it("accepts only visible and allowed drops and announces their labels", () => {
    const onMove = vi.fn();
    render(
      <AdminI18nProvider value={{ locale: "es-CL", timeZone: "America/Santiago", overrides: {} }}>
        <Kanban
          {...props}
          columns={[...props.columns, { id: "done", title: "Done", items: [] }]}
          canMove={({ to }) => to !== "done"}
          onMove={onMove}
          onOpen={vi.fn()}
        />
      </AdminI18nProvider>,
    );
    const target = screen.getByRole("region", { name: "Review" });
    const blocked = screen.getByRole("region", { name: "Done" });
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 0, 100, 250));
    vi.spyOn(blocked, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 0, 100, 250));
    vi.spyOn(document, "elementFromPoint").mockImplementation((x) => {
      if (x >= 160) return null;
      return x >= 120 ? target : blocked;
    });
    const card = screen.getByRole("button", { name: "Abrir Invoice" });
    function drag(x: number) {
      fireEvent.mouseDown(card, { button: 0, clientX: 10, clientY: 10 });
      fireEvent.mouseMove(document, { clientX: 20, clientY: 10 });
      fireEvent.mouseMove(document, { clientX: x, clientY: 30 });
      fireEvent.mouseUp(document, { clientX: x, clientY: 30 });
    }
    drag(180);
    drag(60);
    expect(onMove).not.toHaveBeenCalled();
    drag(140);
    expect(onMove).toHaveBeenCalledExactlyOnceWith({ item, from: "pending", to: "review" });
    expect(screen.getByText("Soltaste Invoice en Review.")).toBeDefined();
  });

  it("disables dragging when all moves are blocked", () => {
    render(<Kanban {...props} onMove={vi.fn()} canMove={() => false} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("article").getAttribute("data-movable")).toBe("false");
  });

  it("uses the admin locale for actions and empty columns", () => {
    render(
      <AdminI18nProvider value={{ locale: "es-CL", timeZone: "America/Santiago", overrides: {} }}>
        <Kanban {...props} onMove={vi.fn()} onOpen={vi.fn()} />
      </AdminI18nProvider>,
    );
    expect(screen.getByText("Sin elementos")).toBeDefined();
    expect(screen.getByRole("button", { name: "Abrir Invoice" })).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Mover Invoice a" })).toBeDefined();
  });

  it("puts a control on each card, outside the button that opens it", () => {
    const onOpen = vi.fn();
    render(
      <Kanban
        {...props}
        columns={[
          ...props.columns,
          { id: "done", title: "Done", description: "Closes on its own", items: [] },
        ]}
        onOpen={onOpen}
        empty={({ title }) => `No cards in ${title}`}
        renderCardAction={({ key }, column) => (
          <button type="button">{`Options of ${key} in ${column.title}`}</button>
        )}
      />,
    );
    const [column] = props.columns;
    const name = `Options of ${item.key} in ${column?.title ?? ""}`;
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByText("No cards in Done")).toBeDefined();
    expect(screen.getByText("Closes on its own")).toBeDefined();
  });

  it("has a tab for each column when they do not fit, and marks the one in view", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly notify: () => void) {}
        observe(grid: Element) {
          Object.defineProperties(grid, {
            scrollWidth: { value: 640 },
            clientWidth: { value: 320 },
          });
          this.notify();
        }
        disconnect() {
          // Nothing to stop.
        }
      },
    );
    render(<Kanban {...props} />);
    const tabs = within(screen.getByRole("navigation")).getAllByRole("button");
    const current = () => tabs.map((tab) => tab.getAttribute("aria-current"));
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Pending81", "Review0"]);
    expect(current()).toEqual(["true", "false"]);
    const grid = screen.getByRole("region", { name: "Review" }).parentElement;
    if (!grid) throw new Error("No grid");
    grid.scrollLeft = 320;
    fireEvent.scroll(grid);
    expect(current()).toEqual(["false", "true"]);
    vi.unstubAllGlobals();
  });
});
