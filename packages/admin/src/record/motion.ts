import { useEffect, useLayoutEffect, useRef } from "react";

import type { PointerEvent, RefObject } from "react";

/** Scrolls to an element, without the movement for people who ask for less of it. */
export function bringIntoView(element: Element | null, block: ScrollLogicalPosition = "start") {
  const still = globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element?.scrollIntoView({ block, behavior: still ? "auto" : "smooth" });
}

/** Keeps the element at the top while what is over it loads, until the person does something. */
export function useStartAt(target: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const element = target.current;
    if (!active || !element?.parentElement) return;
    const observer = new ResizeObserver(() => {
      element.scrollIntoView({ block: "start" });
    });
    const events = new AbortController();
    const stop = () => {
      observer.disconnect();
      events.abort();
    };
    observer.observe(element.parentElement);
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
      addEventListener(type, stop, { passive: true, signal: events.signal });
    const timer = setTimeout(stop, 5000);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [target, active]);
}

function scrollerOf(element: Element): HTMLElement {
  let node = element.parentElement;
  while (node && node !== document.body) {
    const scrolls = /auto|scroll/.test(getComputedStyle(node).overflowY);
    if (scrolls && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return document.documentElement;
}

interface Drag {
  scroller: HTMLElement;
  page: HTMLElement | null;
  /** From the start of what scrolls to the timeline. */
  offset: number;
  /** Height of the page without `offset`. */
  rest: number;
}

/** A page that gets shorter than what is scrolled would move. */
function holdHeight({ page, offset, rest }: Drag) {
  page?.style.setProperty("min-height", `${String(offset + rest)}px`);
}

/**
 * While the person drags the date, what is over the timeline changes its height. The canvas
 * makes up for what it loses and the page scrolls with what it gains, so the timeline stays
 * under the pointer.
 */
export function useSteadyTimeline() {
  const board = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const offsetIn = (scroller: HTMLElement) => {
    const timeline = board.current?.querySelector(".qb-record-timeline");
    return (timeline?.getBoundingClientRect().top ?? 0) + scroller.scrollTop;
  };
  const setHeight = (height: string) => canvas.current?.style.setProperty("min-height", height);

  useLayoutEffect(() => {
    if (!drag.current || !canvas.current) return;
    setHeight("");
    const moved = offsetIn(drag.current.scroller) - drag.current.offset;
    // A page scrolls by whole pixels.
    const grown = Math.max(0, Math.ceil(moved));
    const { height } = canvas.current.getBoundingClientRect();
    if (grown !== moved) setHeight(`${String(height + grown - moved)}px`);
    drag.current.offset += grown;
    holdHeight(drag.current);
    drag.current.scroller.scrollTop += grown;
  });

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== "range") return;
    const scroller = scrollerOf(event.currentTarget);
    // The browser would move the page with the first card on the screen. For the window, it
    // reads the property from the body.
    const anchored = scroller === document.documentElement ? document.body : scroller;
    anchored.style.setProperty("overflow-anchor", "none");
    const page = event.currentTarget.closest<HTMLElement>(".qb-record");
    const start = offsetIn(scroller);
    drag.current = { scroller, page, offset: start, rest: (page?.offsetHeight ?? 0) - start };
    holdHeight(drag.current);
    const events = new AbortController();
    const release = () => {
      events.abort();
      drag.current = null;
      const before = offsetIn(scroller);
      setHeight("");
      page?.style.removeProperty("min-height");
      scroller.scrollTop += offsetIn(scroller) - before;
      anchored.style.removeProperty("overflow-anchor");
    };
    for (const type of ["pointerup", "pointercancel"])
      addEventListener(type, release, { signal: events.signal });
  };
  return { board, canvas, onPointerDown };
}
