"use client";

import { createContext, use, useEffect, useRef, useState } from "react";

import type { ReactNode } from "react";

const MenuOpen = createContext(false);

/** Whether the filter menu around the component is open, e.g. to load its options only then. */
export const useDirectoryMenuOpen = () => use(MenuOpen);

/** Filters under a button. It closes on Escape, on a click outside and when its form is sent. */
export function FilterMenu({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = menu.current;
    if (!details) return;
    const close = () => {
      if (!details.open) return;
      details.open = false;
      details.querySelector("summary")?.focus();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.contains(event.target)) details.open = false;
    };
    const form = details.closest("form");
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    form?.addEventListener("submit", close);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      form?.removeEventListener("submit", close);
    };
  }, []);
  return (
    <details
      ref={menu}
      className="qb-directory-menu"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary title={title}>{title}</summary>
      <div>
        <MenuOpen value={open}>{children}</MenuOpen>
      </div>
    </details>
  );
}
