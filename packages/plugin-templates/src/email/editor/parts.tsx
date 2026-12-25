"use client";

import type { AdminI18n } from "@quickben/admin/i18n";
import type { LucideIcon, LucideProps } from "lucide-react";
import type { ReactNode } from "react";

export const line = (size: number): LucideProps => ({
  size,
  strokeWidth: 1.7,
  "aria-hidden": true,
});

export const classes = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(" ");

type ButtonLook = "primary" | "secondary" | "ghost" | "danger" | "link";

export const buttonLook = (look: ButtonLook, isSmall = false): string =>
  look === "link" ? "qbs-link" : classes("qbs-btn", `qbs-${look}`, isSmall && "qbs-small");

export interface ActionButtonProps {
  readonly look?: ButtonLook;
  readonly small?: boolean;
  readonly icon?: LucideIcon;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick?: () => void;
  /** Sends the form it is in. */
  readonly submit?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

export function ActionButton({
  look = "secondary",
  small = false,
  icon: Icon,
  disabled = false,
  title,
  onClick,
  submit = false,
  className,
  children,
}: ActionButtonProps) {
  return (
    <button
      type={submit ? "submit" : "button"}
      className={classes(buttonLook(look, small), className)}
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      {Icon && <Icon {...line(15)} />}
      <span>{children}</span>
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  pressed,
  size = 16,
}: Readonly<{
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  size?: number;
}>) {
  return (
    <button
      type="button"
      className="qbs-icon-btn"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon {...line(size)} />
    </button>
  );
}

export function Pair<T extends string>({
  label,
  options,
  value,
  onChange,
}: Readonly<{
  label: string;
  options: readonly { readonly id: T; readonly name: string; readonly icon: LucideIcon }[];
  value: T;
  onChange: (value: T) => void;
}>) {
  return (
    <div className="qbs-pair" role="group" aria-label={label}>
      {options.map(({ id, name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          aria-label={name}
          title={name}
          onClick={calling(onChange, id)}
        >
          <Icon {...line(15)} />
        </button>
      ))}
    </div>
  );
}

/** A handler that calls `work` with `value`. */
export const calling =
  <T,>(work: (value: T) => unknown, value: T) =>
  () =>
    void work(value);

/** Lower case and without accents, to compare what people type. */
export const plainText = (text: string): string =>
  text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .trim();

export const initials = (name: string | null): string =>
  (name ?? "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();

export const clock = (i18n: AdminI18n, at: string | Date): string =>
  i18n.dateTime(at, { hour: "numeric", minute: "2-digit" });

/** The first sentence of a message, without the greeting. */
export function excerptOf(body: string): string {
  const [first = "", second] = body.split(/\n+/).filter(Boolean);
  return /^.{0,40}[,:]$/.test(first) && second !== undefined ? second : first;
}
