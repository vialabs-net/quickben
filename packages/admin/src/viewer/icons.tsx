import { cn } from "../ui/cn";

const paths = {
  previous: "M10 3.5 5.5 8l4.5 4.5",
  next: "M6 3.5 10.5 8 6 12.5",
  up: "M3.5 10 8 5.5l4.5 4.5",
  down: "M3.5 6 8 10.5 12.5 6",
  plus: "M8 3.5v9M3.5 8h9",
  minus: "M3.5 8h9",
  download: "M8 2.5V10m0 0L5 7m3 3 3-3M3 13h10",
  panel: "M2.5 3.5h11v9h-11zM10 3.5v9",
  close: "m4 4 8 8m0-8-8 8",
} as const;

/** Name of a viewer icon. */
export type IconName = keyof typeof paths;

/** A 16 px line icon. `previous` and `next` point the other way in right-to-left text. */
export function Icon({ name }: Readonly<{ name: IconName }>) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn(
        "qb:shrink-0",
        (name === "previous" || name === "next") && "qb:rtl:-scale-x-100",
      )}
    >
      <path d={paths[name]} />
    </svg>
  );
}
