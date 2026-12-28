"use client";

import { useEffect } from "react";

/**
 * Keeps `values` in the query of the address, so a link opens the record as it was left.
 * `null` or an empty text removes a key; other keys stay. It replaces the entry of the history, at most four
 * times a second: browsers cap the writes, and dragging a date changes it far more often.
 */
export function useAddress(values: Readonly<Record<string, string | null>>): void {
  const text = JSON.stringify(values);
  useEffect(() => {
    const timer = setTimeout(() => {
      const url = new URL(globalThis.location.href);
      for (const [key, value] of Object.entries(JSON.parse(text) as typeof values)) {
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      }
      if (url.href === globalThis.location.href) return;
      // Next keeps its own state, and reads the new address only when it is not given that state.
      globalThis.history.replaceState(null, "", url);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);
}
