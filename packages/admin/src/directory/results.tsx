"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWRInfinite from "swr/infinite";

import { useAdminI18n } from "../i18n/context";
import { Td, Th, Tr } from "../ui/table";

import { FilterBar, FilterForm, FilterHeader } from "./filters";

import type { DirectoryFiltersProps } from "./filters";
import type { DirectoryColumn, DirectoryRow } from "./types";
import type { ReactNode } from "react";

interface PageOfItems {
  items: readonly unknown[];
}

/** Props of {@link DirectoryResults}. */
export interface DirectoryResultsProps<Page extends PageOfItems> {
  columns: readonly DirectoryColumn[];
  /** Search, filters and order in the address of the page. Without it, only the rows. */
  filters?: Omit<DirectoryFiltersProps, "columns">;
  /** The page from the server, or null to load the first one too. */
  initial: Page | null;
  /** What `load` gets for the page after `last`. Null when there are no more. */
  next: (last: Page | null) => string | null;
  load: (request: string) => Promise<Page>;
  getItemId: (item: Page["items"][number]) => string;
  /** `previous` is the page before the one of the item, for a link that comes back to it. */
  row: (item: Page["items"][number], previous: Page | null) => DirectoryRow;
  /** Under the rows, e.g. "24 customers". `last` is the last page loaded, for a total. */
  count: (shown: number, last: Page | null) => string;
  empty: ReactNode;
}

/**
 * The name of this entry of the history. Pages load again in a new entry; going back to one
 * finds those it had.
 */
function useHistoryEntry() {
  const [entry, setEntry] = useState<string | null>(null);
  useLayoutEffect(() => {
    const state = globalThis.history.state as { qbDirectory?: string } | null;
    const known = state?.qbDirectory ?? crypto.randomUUID();
    if (!state?.qbDirectory) globalThis.history.replaceState({ ...state, qbDirectory: known }, "");
    setEntry(known);
  }, []);
  return entry;
}

function usePages<Page extends PageOfItems>({
  initial,
  next,
  load,
}: Pick<DirectoryResultsProps<Page>, "initial" | "next" | "load">) {
  const entry = useHistoryEntry();
  const { data, error, isValidating, setSize, mutate } = useSWRInfinite<Page, Error>(
    (_index: number, previous: Page | null) => {
      const request = entry && next(previous ?? initial);
      return request ? [request, entry] : null;
    },
    ([request]: [string, string]) => load(request),
    {
      initialSize: initial ? 0 : 1,
      revalidateFirstPage: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
    },
  );
  const loaded = data ?? [];
  const pages = initial ? [initial, ...loaded] : loaded;
  const last = pages.at(-1);
  return {
    pages,
    more: last !== undefined && next(last) !== null,
    loading: isValidating,
    failed: error !== undefined && !isValidating,
    loadMore: () => void setSize(loaded.length + 1),
    retry: () => void mutate(),
  };
}

/** Calls `onNear` when the element is about to be on screen. */
function useNear(active: boolean, onNear: () => void) {
  const end = useRef<HTMLElement>(null);
  const callback = useRef(onNear);
  useEffect(() => {
    callback.current = onNear;
  });
  useEffect(() => {
    if (!active || !end.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        callback.current();
      },
      { rootMargin: "160px" },
    );
    observer.observe(end.current);
    return () => {
      observer.disconnect();
    };
  }, [active]);
  return end;
}

/** One for each record: one that changed between two requests can come in both. */
function rowsOf<Page extends PageOfItems>(
  pages: readonly Page[],
  { getItemId, row }: Pick<DirectoryResultsProps<Page>, "getItemId" | "row">,
) {
  const rows = new Map<string, DirectoryRow>();
  for (const [index, page] of pages.entries()) {
    for (const item of page.items) {
      const id = getItemId(item);
      if (!rows.has(id)) rows.set(id, row(item, pages[index - 1] ?? null));
    }
  }
  return rows;
}

/**
 * The rows of a directory. The next page loads when the end of the list is near. Give it a
 * `key` that changes with the filters, to start again from `initial`.
 */
export function DirectoryResults<Page extends PageOfItems>(
  props: Readonly<DirectoryResultsProps<Page>>,
) {
  const { columns, filters, count, empty } = props;
  const { t } = useAdminI18n();
  const { pages, more, loading, failed, loadMore, retry } = usePages(props);
  const end = useNear(more && !loading && !failed, loadMore);
  const rows = rowsOf(pages, props);
  const table = (
    <table>
      <colgroup>
        {columns.map(({ label, width }) => (
          <col key={label} style={{ width }} />
        ))}
        <col />
      </colgroup>
      <thead>
        <tr className="qb-directory-labels">
          {columns.map(({ label }) => (
            <Th key={label} scope="col">
              {label}
            </Th>
          ))}
          <Th scope="col" aria-label={t("directory.actions")} />
        </tr>
        {filters ? <FilterHeader {...filters} columns={columns} /> : null}
      </thead>
      <tbody>
        {[...rows].map(([id, content]) => (
          <Row key={id} columns={columns} {...content} />
        ))}
        {pages.length > 0 && rows.size === 0 ? (
          <tr>
            <Td colSpan={columns.length + 1} className="qb-directory-empty">
              {empty}
            </Td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
  return (
    <div className="qb-directory-results" data-filters={filters ? true : undefined}>
      {filters ? <FilterBar {...filters} columns={columns} /> : null}
      {filters ? <FilterForm {...filters}>{table}</FilterForm> : table}
      <footer ref={end}>
        <output>
          {pages.length > 0 ? count(rows.size, pages.at(-1) ?? null) : null}
          {loading ? <span>{t("directory.loading")}</span> : null}
          {failed ? <span>{t("directory.failed")}</span> : null}
        </output>
        {failed ? (
          <button type="button" onClick={retry}>
            {t("directory.retry")}
          </button>
        ) : null}
      </footer>
    </div>
  );
}

function Row({
  columns,
  href,
  openLabel,
  cells,
}: Readonly<DirectoryRow & { columns: readonly DirectoryColumn[] }>) {
  return (
    <Tr>
      {columns.map(({ label, wide }, index) => (
        <Td key={label} data-label={index > 0 ? label : undefined} data-wide={wide}>
          {cells[index]}
        </Td>
      ))}
      <Td>
        <Link className="qb-directory-open" aria-label={openLabel} href={href} prefetch={false} />
      </Td>
    </Tr>
  );
}
