"use client";

import { useAdminI18n } from "@quickben/admin/i18n";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, use, useEffect, useState, useSyncExternalStore } from "react";

import { supportMessages } from "./messages";

import type { SupportOptionsData } from "../schemas";
import type { Api } from "./api";
import type { SupportMessageKey } from "./messages";
import type { Outbox } from "./outbox";
import type { AnchorHTMLAttributes, MouseEvent } from "react";

export interface Notice {
  readonly text: string;
  readonly tone?: "bad";
  /** Shown as a button, with what it does. */
  readonly undo?: () => void;
}

export interface SupportContextValue {
  readonly api: Api;
  readonly basePath: string;
  readonly notify: (notice: Notice) => void;
  readonly outbox: Outbox;
}

export const SupportContext = createContext<SupportContextValue | null>(null);
export const OptionsContext = createContext<SupportOptionsData | null>(null);

export function useSupport(): SupportContextValue {
  const value = use(SupportContext);
  if (!value) throw new Error("Render this inside <SupportConsole>");
  return value;
}

export function useOptions(): SupportOptionsData {
  const value = use(OptionsContext);
  if (!value) throw new Error("Render this inside <SupportConsole>");
  return value;
}

export const useIsLead = (): boolean => useOptions().user.level === "lead";

export function useText() {
  const i18n = useAdminI18n();
  return { i18n, t: i18n.scope(supportMessages).t };
}

export type SupportText = ReturnType<typeof useText>["t"];
export type { SupportMessageKey };

/** The part of the address inside the console, e.g. `["incidents", "42"]`, and its query. */
export function useRoute() {
  const { basePath } = useSupport();
  const pathname = usePathname();
  const params = useSearchParams();
  const segments = pathname
    .slice(basePath.length)
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  return { segments, params: new URLSearchParams(params) };
}

/** Change the address without asking the server for the page: the console draws it. */
export function useGo() {
  const { basePath } = useSupport();
  return (path: string, { replace = false }: { readonly replace?: boolean } = {}) => {
    const address = `${basePath}${path}`;
    if (replace) globalThis.history.replaceState(null, "", address);
    else globalThis.history.pushState(null, "", address);
  };
}

const opensElsewhere = (event: MouseEvent) =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

/** A link of the console. With `null` it goes nowhere. */
export function Go({
  to,
  children,
  ...props
}: Readonly<{ to: string | null } & AnchorHTMLAttributes<HTMLAnchorElement>>) {
  const { basePath } = useSupport();
  const go = useGo();
  if (to === null) return <a {...props}>{children}</a>;
  return (
    <a
      {...props}
      href={`${basePath}${to}`}
      onClick={(event) => {
        if (opensElsewhere(event)) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

/** A handler that calls `work` with `value`. */
export const calling =
  <T,>(work: (value: T) => unknown, value: T) =>
  () =>
    void work(value);

/** The current time, updated twice a minute: the deadlines are relative to it. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

const PREFERENCE = "quickben.support.";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePreference<T extends string>(
  name: string,
  values: readonly [T, ...T[]],
): readonly [T, (value: T) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => globalThis.localStorage.getItem(PREFERENCE + name),
    () => null,
  );
  const value = values.find((candidate) => candidate === stored) ?? values[0];
  return [
    value,
    (next) => {
      globalThis.localStorage.setItem(PREFERENCE + name, next);
      for (const listener of listeners) listener();
    },
  ];
}
