// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Directory,
  directoryHref,
  DirectoryIdentity,
  directoryOrder,
  DirectoryResults,
  DirectoryStatus,
  useDirectoryMenuOpen,
} from "../src/directory";

import type { DirectoryColumn, DirectoryQuery, DirectoryResultsProps } from "../src/directory";

vi.mock("next/form", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: Record<string, unknown>) =>
      createElement("form", { ...props, scroll: undefined }),
  };
});

interface Page {
  items: { id: string; name: string }[];
  page: number;
  more: boolean;
}

const order = [
  { value: "updated", label: "Last update", direction: "desc" },
  { value: "name", label: "Name" },
] as const;

const page = (number: number, ids: string[], more = false): Page => ({
  items: ids.map((id) => ({ id, name: `Customer ${id}` })),
  page: number,
  more,
});

const nothing: () => void = vi.fn();
const near = { reach: nothing };
/** Whether the list waits for its end to come near. */
const observing = () => near.reach !== nothing;

beforeEach(() => {
  history.pushState(null, "");
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        near.reach = () => {
          callback([{ isIntersecting: true }]);
        };
      }
      observe = vi.fn();
      disconnect() {
        near.reach = nothing;
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function PlaceFilter() {
  return (
    <label>
      City
      <input name="city" defaultValue={useDirectoryMenuOpen() ? "open" : "closed"} />
    </label>
  );
}

const columns: DirectoryColumn[] = [
  {
    label: "Customer",
    filter: {
      name: "kind",
      label: "Kind",
      options: [
        { value: "person", label: "Person" },
        { value: "company", label: "Company" },
      ],
    },
  },
  { label: "Name", order: "name", width: "120px" },
  { label: "Place", filter: { label: "Place", children: <PlaceFilter /> } },
  { label: "Phone" },
  { label: "Activity", wide: true },
];

function results(query: DirectoryQuery | null, changes: Partial<DirectoryResultsProps<Page>> = {}) {
  return (
    <DirectoryResults<Page>
      columns={columns}
      filters={
        query
          ? {
              action: "/customers",
              label: "Filter customers",
              query,
              search: { name: "q", label: "Name or phone" },
              order,
            }
          : undefined
      }
      initial={page(1, ["a", "b"], true)}
      next={(last) => (last && !last.more ? null : `/api?page=${String((last?.page ?? 0) + 1)}`)}
      load={() => Promise.resolve(page(2, ["b", "c"]))}
      getItemId={({ id }) => id}
      row={({ id, name }, previous) => ({
        href: `/customers/${id}?page=${String((previous?.page ?? 0) + 1)}`,
        openLabel: `Open ${name}`,
        cells: [name, id, "Lima", "555", "Today"],
      })}
      count={(shown) => `${String(shown)} customers`}
      empty="No customers."
      {...changes}
    />
  );
}

const byDate = { sort: "updated", dir: "desc" };
const wideForm = () => screen.getAllByRole<HTMLFormElement>("search")[1]!;
const narrowForm = () => screen.getAllByRole<HTMLFormElement>("search")[0]!;
const opened = () => screen.getAllByRole("link", { name: /^Open/ });

function sentBy(form: HTMLFormElement) {
  const sent: Record<string, FormDataEntryValue>[] = [];
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    sent.push(Object.fromEntries(new FormData(form)));
  });
  return sent;
}

function choose(form: HTMLFormElement, name: string, value: string) {
  fireEvent.change(form.querySelector(`select[name="${name}"]`)!, { target: { value } });
}

describe("address", () => {
  it("leaves empty values out", () => {
    const query = { q: "ana", kind: "", sort: "name" };
    expect(directoryHref("/customers", query)).toBe("/customers?q=ana&sort=name");
    expect(directoryHref("/customers", query, { q: undefined, sort: "" })).toBe("/customers");
  });

  it("starts with the first order and the direction of each one", () => {
    expect(directoryOrder(order, {})).toEqual(byDate);
    expect(directoryOrder(order, { sort: "name" })).toEqual({ sort: "name", dir: "asc" });
    expect(directoryOrder(order, { sort: "name", dir: "desc" })).toEqual({
      sort: "name",
      dir: "desc",
    });
    expect(directoryOrder(order, { sort: "size", dir: "up" })).toEqual(byDate);
  });
});

describe("filters in the header of the table", () => {
  it("applies a change at once and leaves the old direction out until the new order applies", () => {
    render(results(byDate));
    const sent = sentBy(wideForm());
    choose(wideForm(), "kind", "person");
    choose(wideForm(), "sort", "name");
    choose(wideForm(), "kind", "company");
    choose(wideForm(), "sort", "updated");
    expect(sent.map(({ kind, sort, dir }) => [kind, sort, dir])).toEqual([
      ["person", "updated", "desc"],
      ["person", "name", undefined],
      ["company", "name", undefined],
      ["company", "updated", "desc"],
    ]);
  });

  it("links to the other direction and, on a column, to its order", () => {
    const { rerender } = render(results({ q: "ana", ...byDate }));
    const header = () => document.querySelector<HTMLElement>(".qb-directory-tools")!;
    const link = (name: string) =>
      within(header()).getByRole("link", { name }).getAttribute("href");
    expect(link("Change to ascending")).toBe("/customers?q=ana&sort=updated&dir=asc");
    expect(link("Name")).toBe("/customers?q=ana&sort=name&dir=asc");
    expect(link("Clear filters and order")).toBe("/customers");
    rerender(results({ sort: "name", dir: "asc" }));
    expect(link("Name")).toBe("/customers?sort=name&dir=desc");
    expect(link("Change to descending")).toBe("/customers?sort=name&dir=desc");
    expect(header().querySelector('[aria-sort="ascending"]')!.textContent).toContain("Name");
    rerender(results(byDate));
    expect(within(header()).queryByRole("link", { name: "Clear filters and order" })).toBeNull();
    expect(within(header()).getByText("Phone").className).toBe("qb-directory-label");
  });

  it("closes a menu on Escape, on a click outside and when it is applied", () => {
    render(results(byDate));
    const menu = wideForm().querySelector("details")!;
    const input = () => within(menu).getByLabelText<HTMLInputElement>("City").defaultValue;
    const open = () => {
      menu.open = true;
      fireEvent(menu, new Event("toggle"));
    };
    expect(input()).toBe("closed");
    open();
    expect(input()).toBe("open");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(menu.querySelector("summary"));
    open();
    fireEvent.pointerDown(within(menu).getByLabelText("City"));
    expect(menu.open).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(menu.open).toBe(false);
    open();
    fireEvent.submit(wideForm());
    expect(menu.open).toBe(false);
  });
});

describe("filters of a narrow page", () => {
  it("starts each order with its own direction until the person chooses one", () => {
    render(results(byDate));
    const form = narrowForm();
    const sent = sentBy(form);
    const apply = () => fireEvent.click(within(form).getByText("Apply filters"));
    choose(form, "sort", "name");
    apply();
    choose(form, "dir", "desc");
    apply();
    choose(form, "dir", "asc");
    choose(form, "sort", "updated");
    apply();
    choose(form, "sort", "name");
    choose(form, "sort", "updated");
    apply();
    expect(sent.map(({ sort, dir }) => [sort, dir])).toEqual([
      ["name", "asc"],
      ["name", "desc"],
      ["updated", "asc"],
      ["updated", "desc"],
    ]);
  });

  it("counts the active filters", () => {
    const { rerender } = render(results(byDate));
    const title = () => narrowForm().querySelector("summary")!.textContent;
    expect(title()).toBe("Filters");
    rerender(results({ kind: "person", sort: "name", dir: "asc" }));
    expect(title()).toBe("Filters (2)");
    expect(within(narrowForm()).getByText("Clear").getAttribute("href")).toBe("/customers");
  });
});

describe("DirectoryResults", () => {
  it("loads the next page near the end, tries again after an error and shows each record once", async () => {
    const load = vi
      .fn<(request: string) => Promise<Page>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page(2, ["b", "c"]));
    const count = vi.fn((shown: number) => `${String(shown)} customers`);
    render(results(null, { load, count }));
    expect(count).toHaveBeenLastCalledWith(2, page(1, ["a", "b"], true));
    expect(load).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(observing()).toBe(true);
    });
    act(() => {
      near.reach();
    });
    expect(await screen.findByText("The rest could not be loaded.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("3 customers")).toBeDefined();
    expect(count).toHaveBeenLastCalledWith(3, page(2, ["b", "c"]));
    expect(load.mock.calls).toEqual([["/api?page=2"], ["/api?page=2"]]);
    expect(opened().map((link) => link.getAttribute("href"))).toEqual([
      "/customers/a?page=1",
      "/customers/b?page=1",
      "/customers/c?page=2",
    ]);
    expect(observing()).toBe(false);
  });

  it("finds the pages it had when the person goes back, and starts again in a new entry", async () => {
    const load = vi.fn(() => Promise.resolve(page(2, ["c"])));
    history.replaceState({ router: "state" }, "");
    const { unmount } = render(results(null, { load }));
    await waitFor(() => {
      expect(observing()).toBe(true);
    });
    act(() => {
      near.reach();
    });
    expect(await screen.findByText("3 customers")).toBeDefined();
    const entry = history.state as object;
    expect(entry).toHaveProperty("router", "state");
    unmount();

    history.pushState(null, "");
    const other = render(results(null, { load }));
    expect(screen.getByText("2 customers")).toBeDefined();
    other.unmount();

    history.replaceState(entry, "");
    render(results(null, { load }));
    expect(await screen.findByText("3 customers")).toBeDefined();
    expect(load).toHaveBeenCalledOnce();
  });

  it("loads the first page too when the server gave none", async () => {
    const load = vi.fn(() => Promise.resolve(page(1, ["a"])));
    render(results(null, { initial: null, load }));
    expect(screen.queryByText("No customers.")).toBeNull();
    expect(await screen.findByRole("link", { name: "Open Customer a" })).toBeDefined();
    expect(load).toHaveBeenCalledExactlyOnceWith("/api?page=1");
    expect(document.querySelector("form")).toBeNull();
  });

  it("names the cells for the cards of a phone", () => {
    render(results(null, { initial: page(1, ["a"]) }));
    const cells = [...document.querySelectorAll<HTMLElement>("tbody td")];
    expect(cells.map((cell) => cell.dataset.label)).toEqual([
      undefined,
      "Name",
      "Place",
      "Phone",
      "Activity",
      undefined,
    ]);
    expect(cells.map((cell) => cell.dataset.wide)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "true",
      undefined,
    ]);
  });

  it("says that nothing matches", () => {
    render(results(null, { initial: page(1, []) }));
    expect(screen.getByText("No customers.")).toBeDefined();
    expect(screen.getByText("0 customers")).toBeDefined();
  });
});

describe("page and cells", () => {
  it("shows where the list is, the name of a record and its state", () => {
    render(
      <Directory path="Sales" title="Customers" aside={<a href="/new">New</a>} className="mine">
        <DirectoryIdentity
          media={<i>A</i>}
          href="/customers/a"
          title="Ana"
          hint="ANA"
          details={["ana@example.com", null, "555"]}
        />
        <DirectoryIdentity href="/customers/b" title="Berta" />
        <DirectoryStatus tone="success">Active</DirectoryStatus>
        <DirectoryStatus>New</DirectoryStatus>
      </Directory>,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Customers");
    expect(screen.getByRole("region", { name: "Customers" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Ana" }).getAttribute("title")).toBe("ANA");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "ana@example.com",
      "555",
    ]);
    expect(screen.getByText("Active").dataset.tone).toBe("success");
    expect(screen.getByText("New", { selector: "span" }).dataset.tone).toBe("neutral");
  });
});
