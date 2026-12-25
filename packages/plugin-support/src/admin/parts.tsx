"use client";

import { Check, CircleDashed, UserRound, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { useOptions, useText } from "./context";
import { dueOf, initials, placeOf } from "./format";
import { line, PlaceIcon } from "./icons";

import type { Card } from "../schemas";
import type { Place } from "./format";
import type { LucideIcon } from "lucide-react";
import type { ReactNode, SyntheticEvent } from "react";

export const classes = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(" ");

type ButtonLook = "primary" | "secondary" | "ghost" | "danger";

export const buttonLook = (look: ButtonLook, isSmall = false): string =>
  classes("qbs-btn", `qbs-${look}`, isSmall && "qbs-small");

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

/** Initials of a person of support, or an empty circle when nobody has the case. */
export function Avatar({
  name,
  small = false,
}: Readonly<{ name: string | null; small?: boolean }>) {
  const { t } = useText();
  const size = small && "qbs-avatar-s";
  if (name === null) {
    return (
      <span className={classes("qbs-avatar qbs-nobody", size)} title={t("assignee.none")}>
        <UserRound {...line(small ? 11 : 13)} />
      </span>
    );
  }
  return (
    <span className={classes("qbs-avatar", size)} title={name}>
      {initials(name)}
    </span>
  );
}

export function DueText({
  card,
  now,
}: Readonly<{ card: Pick<Card, "status" | "resolvedAt" | "deadline">; now: Date }>) {
  const { i18n } = useText();
  const { text, tone, title, done } = dueOf(i18n, card, now);
  return (
    <span className="qbs-due" data-tone={tone} title={title}>
      {done && <Check {...line(13)} />}
      {text}
    </span>
  );
}

export function PlaceText({ place }: Readonly<{ place: Place }>) {
  return (
    <span className="qbs-from" title={place.title}>
      {place.icons.map((name) => (
        <PlaceIcon key={name} name={name} />
      ))}
      {place.texts.map((text, index) => (
        <span key={text} className={index > 0 ? "qbs-more" : undefined}>
          {text}
        </span>
      ))}
    </span>
  );
}

export function CardPlace({ card }: Readonly<{ card: Card }>) {
  const { i18n } = useText();
  return <PlaceText place={placeOf(i18n, useOptions(), card)} />;
}

export interface TabOption<T extends string> {
  readonly id: T;
  readonly label: ReactNode;
}

/** Tabs that change a part of the page. */
export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: Readonly<{
  label: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className: string;
}>) {
  return (
    <div className={className} role="tablist" aria-label={label}>
      {options.map(({ id, label: name }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === value}
          onClick={() => {
            onChange(id);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

/** Two or three choices side by side. */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: Readonly<{
  label: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
}>) {
  const name = useId();
  return (
    <div className="qbs-choices" role="radiogroup" aria-label={label}>
      {options.map(({ id, label: text }) => (
        <label key={id}>
          <input
            type="radio"
            name={name}
            className="qbs-hidden"
            checked={id === value}
            onChange={() => {
              onChange(id);
            }}
          />
          <span>{text}</span>
        </label>
      ))}
    </div>
  );
}

export function Empty({
  icon: Icon = CircleDashed,
  title,
  text,
  children,
}: Readonly<{ icon?: LucideIcon; title: string; text?: string; children?: ReactNode }>) {
  return (
    <div className="qbs-empty">
      <Icon {...line(26)} />
      <strong>{title}</strong>
      {text && <span>{text}</span>}
      {children}
    </div>
  );
}

/** A step of the path at the top of a page. */
export const Crumb = ({ children }: Readonly<{ children: ReactNode }>) => (
  <span className="qbs-crumb">{children}</span>
);

export interface DialogProps {
  readonly title: string;
  readonly sub?: ReactNode;
  readonly wide?: boolean;
  /** Text of the button that does it. */
  readonly action: string;
  readonly disabled?: boolean;
  /** Left side of the footer. */
  readonly note?: ReactNode;
  readonly onSubmit: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** A modal form. It opens when it is rendered. */
export function Dialog({
  title,
  sub,
  wide = false,
  action,
  disabled = false,
  note,
  onSubmit,
  onClose,
  children,
}: DialogProps) {
  const { t } = useText();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => dialog.current?.close();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!disabled) onSubmit();
  };
  return (
    <dialog
      ref={dialog}
      className={classes("qbs-dialog", wide && "qbs-wide")}
      aria-labelledby={heading}
      onClose={onClose}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <h2 id={heading}>{title}</h2>
          <IconButton icon={X} label={t("action.close")} onClick={close} />
        </header>
        {sub && <p className="qbs-dialog-sub">{sub}</p>}
        <div className="qbs-dialog-body">{children}</div>
        <footer>
          {note}
          <ActionButton look="ghost" onClick={close} className="qbs-end">
            {t("action.cancel")}
          </ActionButton>
          <ActionButton look="primary" submit disabled={disabled}>
            {action}
          </ActionButton>
        </footer>
      </form>
    </dialog>
  );
}

/** A label with its input. `as="group"` for the ones with several controls. */
export function Field({
  label,
  hint,
  group = false,
  children,
}: Readonly<{ label: string; hint?: string; group?: boolean; children: ReactNode }>) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="qbs-field">
      <span>
        {label}
        {hint && <i>{hint}</i>}
      </span>
      {children}
    </Tag>
  );
}
