"use client";

import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDashed,
  CloudOff,
  Flag,
  History,
  Search,
  Timer,
  UserRound,
  X,
} from "lucide-react";
import { Fragment, useEffect, useId, useRef } from "react";

import { useAction } from "./action";
import { ALL } from "./board";
import { calling, Go, useOptions, useText } from "./context";
import { dueOf, initials, placeOf } from "./format";
import { line, PlaceIcon } from "./icons";

import type { Card } from "../schemas";
import type { LucideIcon } from "lucide-react";
import type { ChangeEvent, ReactNode, SyntheticEvent } from "react";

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
}: Readonly<{
  card: Pick<Card, "process" | "severity" | "status" | "resolvedAt" | "deadline">;
  now: Date;
}>) {
  const { i18n } = useText();
  const { text, short, tone, title } = dueOf(i18n, useOptions(), card, now);
  const isDone = card.status === "resolved";
  const isHigh = !isDone && card.severity === "high";
  const Clock = card.deadline?.kind === "review" ? History : Timer;
  return (
    <span className="qbs-due" data-tone={tone} title={title}>
      {isDone && <Check {...line(13)} />}
      {isHigh && <Flag {...line(12)} fill="currentColor" />}
      {short === text ? (
        text
      ) : (
        <>
          <span className="qbs-long">{text}</span>
          <span className="qbs-short" aria-hidden="true">
            {!isHigh && <Clock {...line(12)} />}
            {short}
          </span>
        </>
      )}
    </span>
  );
}

export function CardPlace({ card }: Readonly<{ card: Card }>) {
  const { i18n } = useText();
  const { icons, texts, title } = placeOf(i18n, useOptions(), card);
  return (
    <span className="qbs-from" title={title}>
      {icons.map((name) => (
        <PlaceIcon key={name} name={name} />
      ))}
      {texts.map((text, index) => (
        <span key={text} className={index > 0 ? "qbs-more" : undefined}>
          {text}
        </span>
      ))}
    </span>
  );
}

export interface TabOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly icon?: LucideIcon;
}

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
      {options.map(({ id, label: name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === value}
          onClick={calling(onChange, id)}
        >
          {Icon && <Icon {...line(15)} />}
          {name}
        </button>
      ))}
    </div>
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

export function Choices<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: Readonly<{
  label: string;
  hint?: string;
  options: readonly TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
}>) {
  const name = useId();
  return (
    <Field label={label} hint={hint} group>
      <div className="qbs-choices" role="radiogroup" aria-label={label}>
        {options.map(({ id, label: text }) => (
          <label key={id}>
            <input
              type="radio"
              name={name}
              className="qbs-hidden"
              checked={id === value}
              onChange={calling(onChange, id)}
            />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </Field>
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

export function Failed({
  title,
  text,
  onRetry,
}: Readonly<{ title: string; text?: string; onRetry: () => Promise<unknown> }>) {
  const { t } = useText();
  return (
    <Empty icon={CloudOff} title={title} text={text ?? t("board.failedHint")}>
      <ActionButton onClick={() => void onRetry()}>{t("action.retry")}</ActionButton>
    </Empty>
  );
}

/** Something that is not there, with the way back. `to` is the page above. */
export function Missing({
  title,
  text,
  to = "",
  back,
}: Readonly<{ title: string; text: string; to?: string; back: string }>) {
  const { t } = useText();
  return (
    <Empty icon={CloudOff} title={title} text={text}>
      <Go to={to} className={buttonLook("secondary")}>
        {t("action.back", { name: back })}
      </Go>
    </Empty>
  );
}

/** Under a message: how it is, and its buttons. */
export function BoxFooter({
  icon: Icon,
  text,
  tone,
  children,
}: Readonly<{ icon: LucideIcon; text: string; tone?: "bad"; children: ReactNode }>) {
  return (
    <footer>
      <span className="qbs-state" data-tone={tone} title={text}>
        <Icon {...line(14)} />
        <span>{text}</span>
      </span>
      <span className="qbs-end" />
      {children}
    </footer>
  );
}

export const Loading = ({ label }: Readonly<{ label: string }>) => (
  <div className="qbs-loading" aria-busy="true" aria-label={label} />
);

export interface CrumbsProps {
  /** Address of each page above this one, with its name. The arrow goes to the last one. */
  readonly path: readonly (readonly [to: string, name: string])[];
  readonly here?: ReactNode;
  readonly children?: ReactNode;
}

export function Crumbs({ path, here, children }: CrumbsProps) {
  const { t } = useText();
  const [back, name] = path.at(-1) ?? ["", ""];
  return (
    <div className="qbs-crumbs">
      <Go to={back} className="qbs-icon-btn" aria-label={t("action.back", { name })}>
        <ArrowLeft {...line(17)} />
      </Go>
      {path.map(([to, text], index) => (
        <Fragment key={to}>
          {index > 0 && <ChevronRight {...line(13)} />}
          <Go to={to} className="qbs-crumb-link qbs-cut">
            {text}
          </Go>
        </Fragment>
      ))}
      {here !== undefined && (
        <>
          <ChevronRight {...line(13)} />
          <span className="qbs-crumb qbs-num">{here}</span>
        </>
      )}
      {children}
    </div>
  );
}

export function Steps({
  place,
  count,
  previous,
  next,
}: Readonly<{
  place: number;
  count: number;
  previous: (() => void) | null;
  next: (() => void) | null;
}>) {
  const { t } = useText();
  if (place === 0 || count < 2) return null;
  return (
    <>
      <span className="qbs-num qbs-queue">{t("case.place", { place, count })}</span>
      <IconButton
        icon={ChevronUp}
        size={17}
        label={t("case.previous")}
        disabled={previous === null}
        onClick={() => previous?.()}
      />
      <IconButton
        icon={ChevronDown}
        size={17}
        label={t("case.next")}
        disabled={next === null}
        onClick={() => next?.()}
      />
    </>
  );
}

export function SearchBox({
  value,
  label,
  placeholder = label,
  onChange,
  onEnter,
}: Readonly<{
  value: string;
  label: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
}>) {
  return (
    <label className="qbs-search">
      <Search {...line(15)} />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !onEnter) return;
          event.preventDefault();
          onEnter();
        }}
      />
    </label>
  );
}

export function ProcessTabs({
  all,
  value,
  count,
  onChange,
}: Readonly<{
  all: string;
  value: string;
  count: ((process: string) => number) | null;
  onChange: (process: string) => void;
}>) {
  const { i18n, t } = useText();
  const { processes } = useOptions();
  return (
    <div className="qbs-tabs" role="group" aria-label={t("board.process")}>
      {[{ id: ALL, label: all }, ...processes].map(({ id, label }) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={calling(onChange, id)}>
          {i18n.text(label)}
          {count && <span className="qbs-num">{count(id)}</span>}
        </button>
      ))}
    </div>
  );
}

export interface DialogProps {
  readonly title: string;
  readonly sub?: ReactNode;
  readonly wide?: boolean;
  readonly action: string;
  readonly disabled?: boolean;
  readonly note?: ReactNode;
  /** The form closes when it is done, and stays when it fails. */
  readonly onSubmit: () => unknown;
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
  const { run, isBusy } = useAction();
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => dialog.current?.close();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    void run(async () => {
      await onSubmit();
      onClose();
    });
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
          {sub && <p>{sub}</p>}
        </header>
        <div className="qbs-dialog-body">{children}</div>
        <footer>
          {note}
          <ActionButton look="ghost" onClick={close} className="qbs-end">
            {t("action.cancel")}
          </ActionButton>
          <ActionButton look="primary" submit disabled={disabled || isBusy}>
            {action}
          </ActionButton>
        </footer>
      </form>
    </dialog>
  );
}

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
        {label} {hint && <i>{hint}</i>}
      </span>
      {children}
    </Tag>
  );
}

export interface TextInputProps {
  readonly label: string;
  readonly hint?: string;
  /** Without the label to the eye. */
  readonly bare?: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly type?: "text" | "email";
  readonly rows?: number;
}

export function TextInput({
  label,
  hint,
  bare = false,
  onChange,
  type = "text",
  rows,
  maxLength = rows === undefined ? 500 : 5000,
  ...props
}: TextInputProps) {
  const shared = {
    ...props,
    maxLength,
    className: "qbs-input",
    "aria-label": bare ? label : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(event.currentTarget.value);
    },
  };
  const input =
    rows === undefined ? <input type={type} {...shared} /> : <textarea rows={rows} {...shared} />;
  return bare ? (
    input
  ) : (
    <Field label={label} hint={hint}>
      {input}
    </Field>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
}: Readonly<{ checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }>) {
  return (
    <label className="qbs-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.currentTarget.checked);
        }}
      />
      <span>{children}</span>
    </label>
  );
}
