import { cleanup, configure } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, vi } from "vitest";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const useLocation = (read: () => string) => useSyncExternalStore(subscribe, read, read);

// As the router of Next does: it follows the changes of `history`.
vi.mock("next/navigation", () => ({
  usePathname: () => useLocation(() => globalThis.location.pathname),
  useSearchParams: () => new URLSearchParams(useLocation(() => globalThis.location.search)),
}));

if (typeof document !== "undefined") {
  configure({ asyncUtilTimeout: 10_000 });
  const { history } = globalThis;
  for (const name of ["pushState", "replaceState"] as const) {
    const change = history[name].bind(history);
    history[name] = (...entry) => {
      change(...entry);
      for (const listener of listeners) listener();
    };
  }
  // The popover API, which happy-dom does not have.
  const toggle = (element: HTMLElement, newState: string) => {
    element.dispatchEvent(Object.assign(new Event("toggle"), { newState }));
  };
  HTMLElement.prototype.showPopover = function showPopover() {
    toggle(this, "open");
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    toggle(this, "closed");
  };
}

afterEach(() => {
  if (typeof document !== "undefined") {
    cleanup();
    globalThis.localStorage.clear();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
