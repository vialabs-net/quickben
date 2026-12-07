"use client";

import { useEffect, useRef, useState } from "react";

import type { CSSProperties, ReactNode, RefObject } from "react";
import type { PDFDocumentProxy, PDFPageProxy, TextLayer } from "unpdf/pdfjs";

/** Size of a page at scale 1, in PDF units (1/72 inch). */
export interface PageSize {
  width: number;
  height: number;
}

/** An open PDF: `sizes` has the pages that are drawn, `total` counts all of them. */
export type PdfState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; doc: PDFDocumentProxy; sizes: readonly PageSize[]; total: number };

/** A canvas larger than this fails on some phones. */
const MAX_CANVAS_PIXELS = 12_000_000;

async function open(blob: Blob): Promise<PDFDocumentProxy> {
  const { getDocumentProxy } = await import("unpdf");
  return getDocumentProxy(new Uint8Array(await blob.arrayBuffer()));
}

/** Opens a PDF with pdf.js (from the optional peer `unpdf`) and reads its page sizes. */
export function usePdf(blob: Blob | null, maxPages: number): PdfState | null {
  const [opened, setOpened] = useState<{
    blob: Blob;
    maxPages: number;
    state: PdfState;
  } | null>(null);

  useEffect(() => {
    if (!blob) return;
    let stopped = false;
    const live = () => !stopped;
    let doc: PDFDocumentProxy | null = null;
    const close = () => {
      void doc?.loadingTask.destroy().catch(() => undefined);
      doc = null;
    };
    void (async () => {
      try {
        doc = await open(blob);
        if (!live()) {
          close();
          return;
        }
        const sizes: PageSize[] = [];
        for (let n = 1; n <= Math.min(doc.numPages, maxPages); n += 1) {
          const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
          sizes.push({ width, height });
        }
        if (live()) {
          setOpened({
            blob,
            maxPages,
            state: { status: "ready", doc, sizes, total: doc.numPages },
          });
        }
      } catch {
        if (live()) setOpened({ blob, maxPages, state: { status: "error" } });
      }
    })();
    return () => {
      stopped = true;
      close();
    };
  }, [blob, maxPages]);

  if (!blob) return null;
  return opened?.blob === blob && opened.maxPages === maxPages
    ? opened.state
    : { status: "loading" };
}

/** Whether an element is inside its scroller's view or within one view of it. */
function useNear(
  element: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setNear(entry.isIntersecting);
      },
      { root: root.current, rootMargin: "100% 0px" },
    );
    observer.observe(element.current);
    return () => {
      observer.disconnect();
    };
  }, [element, root]);
  return near;
}

/**
 * One PDF page, `width` CSS pixels wide: a canvas, the text of the page over it (selectable
 * and found by the browser's search) and `children` on top. Drawn when it comes near the view.
 */
export function PdfPage({
  doc,
  number,
  size,
  width,
  root,
  label,
  children,
}: Readonly<{
  doc: PDFDocumentProxy;
  number: number;
  size: PageSize;
  width: number;
  /** The scrolling element. */
  root: RefObject<HTMLElement | null>;
  label: string;
  children?: ReactNode;
}>) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const drawn = useRef(0);
  const layer = useRef<{ page: PDFPageProxy; text: TextLayer } | null>(null);
  const near = useNear(frame, root);
  const [seen, setSeen] = useState(near);
  if (near && !seen) setSeen(true);

  const scale = width / size.width;
  const height = size.height * scale;
  const latestScale = useRef(scale);
  latestScale.current = scale;

  useEffect(() => {
    if (!near || drawn.current === width) return;
    let stopped = false;
    const live = () => !stopped;
    let task: { cancel: () => void } | null = null;
    void (async () => {
      const page = await doc.getPage(number);
      if (!live()) return;
      const density = Math.min(
        globalThis.devicePixelRatio || 1,
        Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
      );
      const viewport = page.getViewport({ scale: scale * density });
      // Drawn off screen and copied when done, so the page never goes blank while zooming.
      const buffer = document.createElement("canvas");
      buffer.width = Math.floor(viewport.width);
      buffer.height = Math.floor(viewport.height);
      const rendering = page.render({ canvas: buffer, viewport });
      task = rendering;
      await rendering.promise;
      const target = canvas.current;
      if (!live() || !target) return;
      target.width = buffer.width;
      target.height = buffer.height;
      target.getContext("2d")?.drawImage(buffer, 0, 0);
      drawn.current = width;
    })().catch(() => undefined);
    return () => {
      stopped = true;
      task?.cancel();
    };
  }, [doc, number, near, width, height, scale]);

  useEffect(() => {
    const container = text.current;
    if (!seen || !container) return;
    let stopped = false;
    const live = () => !stopped;
    let created: TextLayer | null = null;
    void (async () => {
      const [{ getResolvedPDFJS }, page] = await Promise.all([
        import("unpdf"),
        doc.getPage(number),
      ]);
      const pdfjs = await getResolvedPDFJS();
      if (!live()) return;
      created = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport: page.getViewport({ scale: latestScale.current }),
      });
      await created.render();
      if (!live()) return;
      layer.current = { page, text: created };
      created.update({ viewport: page.getViewport({ scale: latestScale.current }) });
    })().catch(() => undefined);
    return () => {
      stopped = true;
      created?.cancel();
      layer.current = null;
      container.replaceChildren();
    };
  }, [doc, number, seen]);

  useEffect(() => {
    const current = layer.current;
    current?.text.update({ viewport: current.page.getViewport({ scale }) });
  }, [scale]);

  return (
    <div
      ref={frame}
      className="qb-viewer-page"
      data-page={number}
      style={{ width, height, "--total-scale-factor": scale } as CSSProperties}
    >
      <canvas ref={canvas} role="img" aria-label={label} />
      <div ref={text} className="qb-viewer-text-layer" />
      {children}
    </div>
  );
}
