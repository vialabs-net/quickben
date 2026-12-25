"use client";

import { Check } from "lucide-react";
import { createContext, use, useEffect, useRef, useState } from "react";

import { line } from "./icons";
import { classes } from "./parts";

import type { KeyboardEvent, ReactNode } from "react";

const GAP = 6;
const EDGE = 8;
const ROOM = 250;

/** Put a panel next to what opened it, where there is room. */
export function place(panel: HTMLElement, box: DOMRect, align: "start" | "end" = "start") {
  const { innerWidth, innerHeight } = globalThis;
  const below = innerHeight - box.bottom - GAP - EDGE;
  const above = box.top - GAP - EDGE;
  const isAbove = below < ROOM && above > below;
  const left = align === "end" ? box.right - panel.offsetWidth : box.left;
  const { style } = panel;
  style.left = `${String(Math.max(EDGE, Math.min(left, innerWidth - panel.offsetWidth - EDGE)))}px`;
  style.top = isAbove ? "auto" : `${String(box.bottom + GAP)}px`;
  style.bottom = isAbove ? `${String(innerHeight - box.top + GAP)}px` : "auto";
  style.maxHeight = `${String(Math.min(520, isAbove ? above : below))}px`;
}

const FIRST = "[aria-checked=true], input, .qbs-item";

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step === undefined) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(".qbs-item:not(:disabled)")];
  const index = items.findIndex((item) => item === event.currentTarget.ownerDocument.activeElement);
  event.preventDefault();
  items.at((index + step + items.length) % items.length)?.focus();
}

export interface MenuProps {
  /** Name of the menu, and of the button when it has only an icon. */
  readonly label: string;
  readonly button: ReactNode;
  readonly className: string;
  readonly align?: "start" | "end";
  /** `dialog` when it holds more than options, e.g. a search. */
  readonly kind?: "menu" | "dialog";
  readonly panelClassName?: string;
  readonly named?: boolean;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

/** Closes the menu it is used in. */
export const CloseContext = createContext<() => void>(() => undefined);

/** A button that opens a panel over the page. */
export function Menu({
  label,
  button,
  className,
  align = "start",
  kind = "menu",
  panelClassName,
  named = false,
  title,
  disabled = false,
  children,
}: MenuProps) {
  const [isOpen, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // A press on the button closes the open panel before the click arrives.
  const wasOpen = useRef(false);
  useEffect(() => {
    const [element, opener] = [panel.current, trigger.current];
    if (!isOpen || !element || !opener) return;
    element.showPopover();
    place(element, opener.getBoundingClientRect(), align);
    element.querySelector<HTMLElement>(FIRST)?.focus({ preventScroll: true });
  }, [isOpen, align]);
  const close = () => panel.current?.hidePopover();
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-haspopup={kind}
        aria-expanded={isOpen}
        aria-label={named ? undefined : label}
        title={title}
        disabled={disabled}
        onPointerDown={() => {
          wasOpen.current = isOpen;
        }}
        onClick={() => {
          if (!wasOpen.current) setOpen(true);
          wasOpen.current = false;
        }}
      >
        {button}
      </button>
      {isOpen && (
        <div
          ref={panel}
          popover="auto"
          role={kind}
          aria-label={label}
          className={classes("qbs-menu", panelClassName)}
          tabIndex={-1}
          onKeyDown={moveFocus}
          onToggle={(event) => {
            if (event.newState === "closed") setOpen(false);
          }}
        >
          <CloseContext value={close}>{children}</CloseContext>
        </div>
      )}
    </>
  );
}

export interface MenuItemProps {
  readonly icon?: ReactNode;
  /** For options: whether it is the chosen one. */
  readonly checked?: boolean;
  /** Several can be chosen at once. */
  readonly many?: boolean;
  /** The menu stays open. */
  readonly stays?: boolean;
  /** Second line. */
  readonly sub?: string | null;
  readonly note?: ReactNode;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}

function roleOf(checked: boolean | undefined, many: boolean) {
  if (checked === undefined) return "menuitem";
  return many ? "menuitemcheckbox" : "menuitemradio";
}

export function MenuItem({
  icon,
  checked,
  many = false,
  stays = many,
  sub,
  note,
  disabled = false,
  danger = false,
  onSelect,
  children,
}: MenuItemProps) {
  const close = use(CloseContext);
  return (
    <button
      type="button"
      className={classes("qbs-item", danger && "qbs-bad", sub !== undefined && "qbs-two")}
      role={roleOf(checked, many)}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!stays) close();
        onSelect();
      }}
    >
      {many && <span className="qbs-box">{checked && <Check {...line(12)} />}</span>}
      {icon !== undefined && (
        <span className="qbs-plain" aria-hidden="true">
          {icon}
        </span>
      )}
      {sub === undefined ? (
        <span className="qbs-cut">{children}</span>
      ) : (
        <span>
          <b>{children}</b>
          {sub && <i>{sub}</i>}
        </span>
      )}
      {note !== undefined && <span className="qbs-end qbs-num">{note}</span>}
      {!many && checked && <Check {...line(15)} className="qbs-end" />}
    </button>
  );
}

/** A title and one choice among several. */
export function MenuOptions<T extends string>({
  title,
  options,
  value,
  stays = false,
  nameOf,
  onChange,
}: Readonly<{
  title: string;
  options: readonly T[];
  value: T;
  stays?: boolean;
  nameOf: (option: T) => string;
  onChange: (option: T) => void;
}>) {
  return (
    <>
      <h3>{title}</h3>
      {options.map((option) => (
        <MenuItem
          key={option}
          checked={option === value}
          stays={stays}
          onSelect={() => {
            onChange(option);
          }}
        >
          {nameOf(option)}
        </MenuItem>
      ))}
    </>
  );
}

export function MenuSwitch({
  checked,
  onChange,
  children,
}: Readonly<{ checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }>) {
  return (
    <button
      type="button"
      className="qbs-item"
      role="menuitemcheckbox"
      aria-checked={checked}
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span>{children}</span>
      <span className="qbs-switch qbs-end" />
    </button>
  );
}
