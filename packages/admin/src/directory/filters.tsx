"use client";

import Form from "next/form";
import Link from "next/link";
import { useRef } from "react";

import { useAdminI18n } from "../i18n/context";
import { Button } from "../ui/button";
import { Th } from "../ui/table";

import { directoryHref, startDirection } from "./address";
import { FilterMenu } from "./menu";

import type {
  DirectoryColumn,
  DirectoryFilter,
  DirectoryOrderOption,
  DirectoryQuery,
  DirectorySelect,
} from "./types";
import type { ReactNode } from "react";

export interface DirectoryFiltersProps {
  /** Path of the page: the filters are its query parameters. */
  action: string;
  /** Accessible name of the filters, e.g. "Filter customers". */
  label: string;
  query: DirectoryQuery;
  columns: readonly DirectoryColumn[];
  search?: { name: string; label: string; placeholder?: string };
  /** For the `sort` and `dir` parameters. The first one is the default order. */
  order?: readonly DirectoryOrderOption[];
}

const isSelect = (filter: DirectoryFilter): filter is DirectorySelect => "options" in filter;

/** Whether the list has another order than the default one. */
const reordered = ({ order, query }: DirectoryFiltersProps) =>
  order !== undefined &&
  (query.sort !== order[0]?.value || query.dir !== startDirection(order, query.sort));

const isActive = (filter: DirectoryFilter | undefined, query: DirectoryQuery) =>
  filter !== undefined && Boolean(isSelect(filter) ? query[filter.name] : filter.chosen);

const activeFilters = (props: DirectoryFiltersProps) =>
  props.columns.filter(({ filter }) => isActive(filter, props.query)).length +
  (reordered(props) ? 1 : 0);

function SearchBox({
  query,
  search,
}: Readonly<{ query: DirectoryQuery; search: NonNullable<DirectoryFiltersProps["search"]> }>) {
  const { t } = useAdminI18n();
  const value = query[search.name] ?? "";
  return (
    <div className="qb-directory-search">
      <input
        key={value}
        type="search"
        name={search.name}
        aria-label={search.label}
        placeholder={search.placeholder ?? search.label}
        defaultValue={value}
      />
      <button type="submit" aria-label={t("directory.search")}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
          <circle cx="10" cy="10" r="6.5" />
          <path d="m15 15 5 5" />
        </svg>
      </button>
    </div>
  );
}

function FilterSelect({
  filter,
  query,
  any,
}: Readonly<{ filter: DirectorySelect; query: DirectoryQuery; any: string }>) {
  const value = query[filter.name] ?? "";
  return (
    <select key={value} name={filter.name} aria-label={filter.label} defaultValue={value}>
      <option value="">{any}</option>
      {filter.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function OrderSelect({
  order,
  query,
}: Readonly<{ order: readonly DirectoryOrderOption[]; query: DirectoryQuery }>) {
  const { t } = useAdminI18n();
  return (
    <select
      key={query.sort}
      name="sort"
      aria-label={t("directory.orderBy")}
      defaultValue={query.sort}
    >
      {order.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** For a narrow page: the search box and one menu with the other filters. */
export function FilterBar(props: Readonly<DirectoryFiltersProps>) {
  const { action, label, query, columns, search, order } = props;
  const { t } = useAdminI18n();
  const directionChosen = useRef(false);
  const count = activeFilters(props);
  return (
    <Form
      action={action}
      role="search"
      aria-label={label}
      scroll={false}
      className="qb-directory-bar"
      onChange={({ target, currentTarget: form }) => {
        if (!(target instanceof HTMLSelectElement) || !order) return;
        if (target.name === "dir") directionChosen.current = true;
        if (target.name !== "sort" || directionChosen.current) return;
        const direction = form.querySelector<HTMLSelectElement>('select[name="dir"]');
        if (direction) direction.value = startDirection(order, target.value);
      }}
      onSubmit={() => {
        directionChosen.current = false;
      }}
    >
      {search ? <SearchBox query={query} search={search} /> : null}
      <FilterMenu
        title={
          count > 0
            ? t("directory.filtersActive", { count: String(count) })
            : t("directory.filters")
        }
      >
        {columns.map(({ filter }) => {
          if (!filter) return null;
          if (!isSelect(filter)) return <div key={filter.label}>{filter.children}</div>;
          return (
            <label key={filter.name}>
              {filter.label}
              <FilterSelect filter={filter} query={query} any={t("directory.any")} />
            </label>
          );
        })}
        {order ? (
          <>
            <label>
              {t("directory.orderBy")}
              <OrderSelect order={order} query={query} />
            </label>
            <label>
              {t("directory.direction")}
              <select key={query.dir} name="dir" defaultValue={query.dir}>
                <option value="asc">{t("directory.ascending")}</option>
                <option value="desc">{t("directory.descending")}</option>
              </select>
            </label>
          </>
        ) : null}
        <div className="qb-directory-menu-actions">
          <Link href={action}>{t("directory.clear")}</Link>
          <Button type="submit" size="sm">
            {t("directory.apply")}
          </Button>
        </div>
      </FilterMenu>
    </Form>
  );
}

/** For a wide page: the filters are in the header of the table, and a change applies at once. */
export function FilterForm({
  action,
  label,
  children,
}: Readonly<{ action: string; label: string; children: ReactNode }>) {
  return (
    <Form
      action={action}
      role="search"
      aria-label={label}
      scroll={false}
      onChange={({ target, currentTarget: form }) => {
        if (!(target instanceof HTMLSelectElement)) return;
        const sort = form.querySelector<HTMLSelectElement>('select[name="sort"]');
        const direction = form.querySelector<HTMLInputElement>('input[name="dir"]');
        // Another order starts with its own direction.
        if (sort && direction) direction.disabled = sort.value !== direction.dataset.sort;
        form.requestSubmit();
      }}
    >
      {children}
    </Form>
  );
}

const arrow = (direction: string | undefined) => (direction === "asc" ? "↑" : "↓");
const opposite = (direction: string | undefined) => (direction === "asc" ? "desc" : "asc");

function HeaderFilter({
  filter,
  query,
}: Readonly<{ filter: DirectoryFilter; query: DirectoryQuery }>) {
  const { t } = useAdminI18n();
  if (isSelect(filter)) return <FilterSelect filter={filter} query={query} any={filter.label} />;
  const title = filter.chosen ?? filter.label;
  return (
    <FilterMenu key={title} title={title}>
      {filter.children}
      <div className="qb-directory-menu-actions">
        <Button type="submit" size="sm">
          {t("directory.apply")}
        </Button>
      </div>
    </FilterMenu>
  );
}

function OrderTools({
  action,
  order,
  query,
}: Readonly<{ action: string; order: readonly DirectoryOrderOption[]; query: DirectoryQuery }>) {
  const { t } = useAdminI18n();
  return (
    <>
      <OrderSelect order={order} query={query} />
      <input
        key={`${query.sort ?? ""}-${query.dir ?? ""}`}
        type="hidden"
        name="dir"
        defaultValue={query.dir}
        data-sort={query.sort}
      />
      <Link
        prefetch={false}
        className="qb-directory-direction"
        aria-label={t(query.dir === "asc" ? "directory.toDescending" : "directory.toAscending")}
        href={directoryHref(action, query, { dir: opposite(query.dir) })}
      >
        {arrow(query.dir)}
      </Link>
    </>
  );
}

/** The header of the table: the search box over the first column and the order over the last one. */
export function FilterHeader(props: Readonly<DirectoryFiltersProps>) {
  const { action, query, columns, search, order } = props;
  const { t } = useAdminI18n();
  const some = activeFilters(props) > 0 || (search && query[search.name]);
  const orderLink = (column: DirectoryColumn) => {
    const current = query.sort === column.order;
    const start = startDirection(order ?? [], column.order);
    return (
      <Link
        prefetch={false}
        className="qb-directory-order"
        href={directoryHref(action, query, {
          sort: column.order ?? "",
          dir: current ? opposite(query.dir) : start,
        })}
      >
        <span aria-hidden>{current ? arrow(query.dir) : "↕"}</span> {column.label}
      </Link>
    );
  };
  return (
    <tr className="qb-directory-tools">
      {columns.map((column, index) => {
        const tools = [
          index === 0 && search ? <SearchBox key="search" query={query} search={search} /> : null,
          column.filter ? <HeaderFilter key="filter" filter={column.filter} query={query} /> : null,
          index === columns.length - 1 && order ? (
            <OrderTools key="order" action={action} order={order} query={query} />
          ) : null,
        ].filter(Boolean);
        const sorted = column.order !== undefined && column.order === query.sort;
        const direction = query.dir === "asc" ? "ascending" : "descending";
        return (
          <Th
            key={column.label}
            scope="col"
            aria-label={tools.length > 0 ? column.label : undefined}
            aria-sort={sorted ? direction : undefined}
          >
            {tools.length > 0 ? <div>{tools}</div> : null}
            {tools.length === 0 && column.order ? orderLink(column) : null}
            {tools.length === 0 && !column.order ? (
              <span className="qb-directory-label">{column.label}</span>
            ) : null}
          </Th>
        );
      })}
      <Th scope="col" aria-label={t("directory.actions")}>
        {some ? (
          <Link
            className="qb-directory-clear"
            aria-label={t("directory.clearAll")}
            title={t("directory.clearAll")}
            href={action}
          >
            ×
          </Link>
        ) : null}
      </Th>
    </tr>
  );
}
