import type { DirectoryDirection, DirectoryOrderOption, DirectoryQuery } from "./types";

/** The address of a directory with `changes` over its query. Empty values are left out. */
export function directoryHref(
  action: string,
  query: DirectoryQuery,
  changes: DirectoryQuery = {},
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...query, ...changes })) {
    if (value) params.set(name, value);
  }
  return params.size > 0 ? `${action}?${params.toString()}` : action;
}

/** The direction an order starts with. */
export function startDirection(
  options: readonly DirectoryOrderOption[],
  sort: string | undefined,
): DirectoryDirection {
  return options.find((option) => option.value === sort)?.direction ?? "asc";
}

/** The order in the `sort` and `dir` parameters. Without a valid one, the first option. */
export function directoryOrder<Value extends string>(
  options: readonly [DirectoryOrderOption<Value>, ...DirectoryOrderOption<Value>[]],
  { sort, dir }: Readonly<Partial<Record<"sort" | "dir", string>>>,
): { sort: Value; dir: DirectoryDirection } {
  const { value } = options.find((option) => option.value === sort) ?? options[0];
  return {
    sort: value,
    dir: dir === "asc" || dir === "desc" ? dir : startDirection(options, value),
  };
}
