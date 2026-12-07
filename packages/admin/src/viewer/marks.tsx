"use client";

import { useAdminI18n } from "../i18n/context";

import type { ViewerMark } from "./types";

const percent = (n: number) => `${String(Math.round(n * 10_000) / 100)}%`;

/** The marks of one page, over it. With `onSelect` they are buttons. */
export function Marks({
  marks,
  page,
  selected,
  onSelect,
}: Readonly<{
  marks: readonly ViewerMark[];
  page: number;
  selected: string | null;
  onSelect: ((id: string) => void) | undefined;
}>) {
  const i18n = useAdminI18n();
  return marks
    .filter((mark) => mark.page === page)
    .map((mark) => {
      const label = mark.approximate
        ? i18n.t("viewer.approximate", { label: mark.label })
        : mark.label;
      const shared = {
        className: "qb-viewer-mark",
        "data-mark": mark.id,
        "data-tone": mark.tone ?? "info",
        "data-approximate": mark.approximate ? "" : undefined,
        "data-selected": mark.id === selected ? "" : undefined,
        style: {
          left: percent(mark.x0),
          top: percent(mark.y0),
          width: percent(mark.x1 - mark.x0),
          height: percent(mark.y1 - mark.y0),
        },
      };
      const tag = (
        <span className="qb-viewer-mark-label" aria-hidden="true">
          {mark.label}
        </span>
      );
      return onSelect ? (
        <button
          key={mark.id}
          type="button"
          aria-label={label}
          aria-pressed={mark.id === selected}
          onClick={() => {
            onSelect(mark.id);
          }}
          {...shared}
        >
          {tag}
        </button>
      ) : (
        <span key={mark.id} role="img" aria-label={label} {...shared}>
          {tag}
        </span>
      );
    });
}
