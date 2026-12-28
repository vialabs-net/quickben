import type { ReactNode } from "react";

/** A filter with a list of options. */
export interface DirectorySelect {
  /** Query parameter. */
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
}

/** A filter with controls of your own. In the header they open in a menu. */
export interface DirectoryMenu {
  label: string;
  /** What is chosen, for the closed menu. */
  chosen?: string;
  /** Form controls. Their names are the query parameters. */
  children: ReactNode;
}

export type DirectoryFilter = DirectorySelect | DirectoryMenu;

export interface DirectoryColumn {
  label: string;
  /** Any CSS width. The columns without one share the rest. */
  width?: string;
  /** On a phone, where each row is a card, takes a whole line. */
  wide?: boolean;
  /** Takes the place of the label in the header. */
  filter?: DirectoryFilter;
  /** The value of {@link DirectoryOrderOption} that orders by this column. */
  order?: string;
}

export type DirectoryDirection = "asc" | "desc";

export interface DirectoryOrderOption<Value extends string = string> {
  value: Value;
  label: string;
  /** Direction to start with. Default `asc`. */
  direction?: DirectoryDirection;
}

/** A row of a directory. */
export interface DirectoryRow {
  /** The page of the record. */
  href: string;
  /** Accessible name of the link at the end of the row. */
  openLabel: string;
  /** One for each column. */
  cells: readonly ReactNode[];
}

/** Current query parameters of a directory, without the page. */
export type DirectoryQuery = Readonly<Record<string, string | undefined>>;
