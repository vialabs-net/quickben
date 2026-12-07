"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useAdminI18n } from "../i18n/context";
import { Button, buttonClass } from "../ui/button";
import { cn } from "../ui/cn";

import { Icon } from "./icons";
import { Marks } from "./marks";
import { PdfPage, usePdf } from "./pdf";

import type { IconName } from "./icons";
import type { PageSize, PdfState } from "./pdf";
import type { ViewerMark } from "./types";
import type { ReadyFile, ViewerFileState } from "./use-viewer-file";
import type { KeyboardEvent, ReactNode, RefObject } from "react";

/** Zoom levels, as a share of the fitted size. */
const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
/** Space around the pages, in CSS pixels. The stylesheet uses the same value. */
const GUTTER = 16;
/** CSS pixels per PDF unit at real size. */
const CSS_UNITS = 96 / 72;
/** A fitted PDF is at most this share of its real size, as in pdf.js. */
const FIT_LIMIT = 1.25;

const iconButtonClass = cn(buttonClass("ghost", "sm"), "qb:w-8 qb:px-0");

/** A square button with an icon. `label` is its accessible name and tooltip. */
export function IconButton({
  icon,
  label,
  ...props
}: Readonly<
  { icon: IconName; label: string } & Omit<React.ComponentProps<"button">, "children" | "className">
>) {
  return (
    <button type="button" className={iconButtonClass} aria-label={label} title={label} {...props}>
      <Icon name={icon} />
    </button>
  );
}

/** Downloads the loaded file. Disabled until there is one. */
export function DownloadButton({
  state,
  name,
}: Readonly<{ state: ViewerFileState; name: string }>) {
  const label = useAdminI18n().t("viewer.download");
  if (state.status !== "ready") return <IconButton icon="download" label={label} disabled />;
  return (
    <a
      className={iconButtonClass}
      href={state.url}
      download={name}
      aria-label={label}
      title={label}
    >
      <Icon name="download" />
    </a>
  );
}

function Notice({
  role,
  action,
  children,
}: Readonly<{ role?: "status" | "alert"; action?: ReactNode; children: ReactNode }>) {
  return (
    <div className="qb-viewer-notice" role={role}>
      <p>{children}</p>
      {action}
    </div>
  );
}

/** The inner size of an element, kept up to date. */
function useBox(ref: RefObject<HTMLElement | null>): PageSize {
  const [box, setBox] = useState<PageSize>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setBox((old) => (old.width === width && old.height === height ? old : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return box;
}

/**
 * CSS pixels per unit of the pages at zoom 1. A PDF fits the width, up to {@link FIT_LIMIT}
 * of its real size. An image fits the width and the height and is never enlarged.
 */
function fitScale(kind: "pdf" | "image", sizes: readonly PageSize[], box: PageSize): number {
  const widest = Math.max(...sizes.map((size) => size.width));
  const room = Math.max(box.width - 2 * GUTTER, 0) / widest;
  if (kind === "pdf") return Math.min(room, CSS_UNITS * FIT_LIMIT);
  const tallest = Math.max(...sizes.map((size) => size.height));
  return Math.min(room, Math.max(box.height - 2 * GUTTER, 0) / tallest, 1);
}

/** The zoom of the document area. A change keeps the middle of the view where it was. */
function useZoom(scroller: RefObject<HTMLElement | null>) {
  const [zoom, setZoom] = useState(1);
  /** Share of the scroll height at the middle of the view, kept across a change. */
  const anchor = useRef<number | null>(null);
  const change = (next: number) => {
    const element = scroller.current;
    if (element && element.scrollHeight > 0) {
      anchor.current = (element.scrollTop + element.clientHeight / 2) / element.scrollHeight;
    }
    setZoom(next);
  };
  const step = (direction: 1 | -1) => {
    const at = ZOOM_STEPS.findIndex((level) => level >= zoom - 0.001);
    const next = Math.min(Math.max(at + direction, 0), ZOOM_STEPS.length - 1);
    change(ZOOM_STEPS[next] ?? 1);
  };
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || anchor.current === null) return;
    element.scrollTop = anchor.current * element.scrollHeight - element.clientHeight / 2;
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
    anchor.current = null;
  }, [scroller, zoom]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") step(1);
    else if (event.key === "-") step(-1);
    else if (event.key === "0") change(1);
    else return;
    event.preventDefault();
  };
  return { zoom, change, step, onKeyDown };
}

/** Brings the selected mark into view, scrolling the document area only. */
function useRevealMark(
  scroller: RefObject<HTMLElement | null>,
  selected: string | null,
  drawn: boolean,
) {
  useEffect(() => {
    const element = scroller.current;
    if (!element || !selected || !drawn) return;
    const mark = [...element.querySelectorAll<HTMLElement>("[data-mark]")].find(
      (node) => node.dataset.mark === selected,
    );
    if (!mark) return;
    const view = element.getBoundingClientRect();
    const rect = mark.getBoundingClientRect();
    const inside =
      rect.top >= view.top &&
      rect.bottom <= view.bottom &&
      rect.left >= view.left &&
      rect.right <= view.right;
    if (inside) return;
    const still = globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({
      top: element.scrollTop + rect.top - view.top - (element.clientHeight - rect.height) / 2,
      left: element.scrollLeft + rect.left - view.left - (element.clientWidth - rect.width) / 2,
      behavior: still ? "auto" : "smooth",
    });
  }, [scroller, selected, drawn]);
}

/** The page at the top third of the view, and a move to another page. */
function usePagePosition(scroller: RefObject<HTMLElement | null>) {
  const [page, setPage] = useState(1);
  const nodes = () => [...(scroller.current?.querySelectorAll<HTMLElement>("[data-page]") ?? [])];
  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    let current = 1;
    for (const node of nodes()) {
      if (node.offsetTop - element.scrollTop <= element.clientHeight / 3) {
        current = Number(node.dataset.page);
      }
    }
    setPage(current);
  };
  const goTo = (target: number) => {
    const node = nodes().find((candidate) => Number(candidate.dataset.page) === target);
    if (node) scroller.current?.scrollTo({ top: node.offsetTop - GUTTER });
  };
  return { page, onScroll, goTo };
}

function ZoomControls({
  zoom,
  change,
  step,
}: Readonly<{ zoom: number; change: (next: number) => void; step: (direction: 1 | -1) => void }>) {
  const i18n = useAdminI18n();
  return (
    <>
      <IconButton
        icon="minus"
        label={i18n.t("viewer.zoomOut")}
        disabled={zoom <= (ZOOM_STEPS[0] ?? 1)}
        onClick={() => {
          step(-1);
        }}
      />
      <button
        type="button"
        className={cn(buttonClass("ghost", "sm"), "qb-viewer-zoom")}
        title={i18n.t("viewer.fitHint")}
        onClick={() => {
          change(1);
        }}
      >
        {zoom === 1 ? i18n.t("viewer.fit") : i18n.number(zoom, { style: "percent" })}
      </button>
      <IconButton
        icon="plus"
        label={i18n.t("viewer.zoomIn")}
        disabled={zoom >= (ZOOM_STEPS.at(-1) ?? 1)}
        onClick={() => {
          step(1);
        }}
      />
    </>
  );
}

function PageControls({
  page,
  pages,
  goTo,
}: Readonly<{ page: number; pages: number; goTo: (page: number) => void }>) {
  const i18n = useAdminI18n();
  return (
    <span className="qb-viewer-bar-pages">
      <IconButton
        icon="up"
        label={i18n.t("viewer.previousPage")}
        disabled={page <= 1}
        onClick={() => {
          goTo(page - 1);
        }}
      />
      <span aria-live="polite">{i18n.t("viewer.page", { page, pages })}</span>
      <IconButton
        icon="down"
        label={i18n.t("viewer.nextPage")}
        disabled={page >= pages}
        onClick={() => {
          goTo(page + 1);
        }}
      />
    </span>
  );
}

type PagedFile = ReadyFile & { kind: "pdf" | "image" };

/** Sizes of the pages to lay out: those of the PDF, or the image once it loads. */
function pageSizes(pdf: PdfState | null, image: PageSize | null): readonly PageSize[] {
  if (pdf?.status === "ready") return pdf.sizes;
  return image ? [image] : [];
}

interface PagesProps {
  file: PagedFile;
  name: string;
  marks: readonly ViewerMark[];
  selectedMark: string | null;
  onSelectMark: ((id: string) => void) | undefined;
}

/** An image as one page. Its size is known once it loads. */
function ImagePage({
  file,
  name,
  size,
  children,
  onSize,
}: Readonly<{
  file: PagedFile;
  name: string;
  /** Size in CSS pixels, once known. */
  size: PageSize | null;
  children: ReactNode;
  onSize: (natural: PageSize) => void;
}>) {
  return (
    <div className="qb-viewer-page" data-page={1} style={size ?? undefined}>
      {/* An object URL: next/image cannot optimize it. */}
      <img
        src={file.url}
        alt={name}
        onLoad={(event) => {
          const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
          if (width > 0 && height > 0) onSize({ width, height });
        }}
      />
      {size ? children : null}
    </div>
  );
}

function Pages({
  file,
  name,
  marks,
  selectedMark,
  onSelectMark,
  maxPages,
  actions,
}: Readonly<PagesProps & { maxPages: number; actions: ReactNode }>) {
  const i18n = useAdminI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const box = useBox(scroller);
  const { zoom, change, step, onKeyDown } = useZoom(scroller);
  const { page, onScroll, goTo } = usePagePosition(scroller);
  const [natural, setNatural] = useState<PageSize | null>(null);
  const pdf = usePdf(file.kind === "pdf" ? file.blob : null, maxPages);

  const sizes = pageSizes(pdf, natural);
  const laidOut = sizes.length > 0 && box.width > 0;
  const scale = laidOut ? fitScale(file.kind, sizes, box) * zoom : 0;
  useRevealMark(scroller, selectedMark, laidOut && marks.some((mark) => mark.id === selectedMark));

  const overlay = (number: number) => (
    <Marks marks={marks} page={number} selected={selectedMark} onSelect={onSelectMark} />
  );
  let content: ReactNode;
  if (file.kind === "image") {
    content = (
      <ImagePage
        file={file}
        name={name}
        size={
          natural && laidOut
            ? { width: natural.width * scale, height: natural.height * scale }
            : null
        }
        onSize={setNatural}
      >
        {overlay(1)}
      </ImagePage>
    );
  } else if (pdf?.status === "error") {
    content = <Notice role="alert">{i18n.t("viewer.pdfError")}</Notice>;
  } else if (pdf?.status === "ready" && laidOut) {
    content = pdf.sizes.map((size, index) => (
      <PdfPage
        key={index + 1}
        doc={pdf.doc}
        number={index + 1}
        size={size}
        width={Math.max(Math.floor(size.width * scale), 1)}
        root={scroller}
        label={i18n.t("viewer.pageAlt", { page: index + 1 })}
      >
        {overlay(index + 1)}
      </PdfPage>
    ));
  } else {
    content = <Notice role="status">{i18n.t("viewer.loading")}</Notice>;
  }
  const total = pdf?.status === "ready" ? pdf.total : sizes.length;

  return (
    <div className="qb-viewer-surface">
      <div className="qb-viewer-bar" role="toolbar" aria-label={i18n.t("viewer.controls")}>
        <ZoomControls zoom={zoom} change={change} step={step} />
        {sizes.length > 1 ? <PageControls page={page} pages={sizes.length} goTo={goTo} /> : null}
        <span className="qb-viewer-bar-space" />
        {actions}
      </div>
      {/* Focusable, so the keyboard scrolls it and the zoom keys work. */}
      <div
        ref={scroller}
        className="qb-viewer-scroll"
        role="group"
        aria-label={name}
        tabIndex={0} // NOSONAR: a scrolling area takes keyboard focus
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        <div className="qb-viewer-pages" data-kind={file.kind}>
          {content}
          {total > sizes.length ? (
            <p className="qb-viewer-note">
              {i18n.t("viewer.truncated", { shown: sizes.length, total })}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Props of the document area shared by {@link DocumentView} and {@link MediaViewer}. */
export interface SurfaceProps {
  state: ViewerFileState;
  /** Accessible name of the content. */
  name: string;
  marks: readonly ViewerMark[];
  selectedMark: string | null;
  onSelectMark: ((id: string) => void) | undefined;
  maxPages: number;
  /** Controls at the end of the toolbar. */
  actions?: ReactNode;
}

/**
 * The document area: a PDF or an image with zoom, page navigation and marks; a text file as
 * text; a notice while loading, on failure and for formats without preview.
 */
export function Surface({ state, actions, ...rest }: Readonly<SurfaceProps>) {
  const i18n = useAdminI18n();
  if (state.status === "ready" && (state.kind === "pdf" || state.kind === "image")) {
    return <Pages file={{ ...state, kind: state.kind }} actions={actions} {...rest} />;
  }
  let content: ReactNode;
  if (state.status === "empty") {
    content = <Notice>{i18n.t("viewer.noFile")}</Notice>;
  } else if (state.status === "loading") {
    content = <Notice role="status">{i18n.t("viewer.loading")}</Notice>;
  } else if (state.status === "error") {
    content = (
      <Notice
        role="alert"
        action={
          <Button variant="secondary" size="sm" onClick={state.retry}>
            {i18n.t("viewer.retry")}
          </Button>
        }
      >
        {i18n.t("viewer.error")}
      </Notice>
    );
  } else if (state.text === null) {
    content = <Notice>{i18n.t("viewer.noPreview")}</Notice>;
  } else {
    content = (
      // Focusable, so the keyboard scrolls it.
      <pre className="qb-viewer-text" tabIndex={0 /* NOSONAR */}>
        {state.text}
      </pre>
    );
  }
  return (
    <div className="qb-viewer-surface">
      {actions ? (
        <div className="qb-viewer-bar" role="toolbar" aria-label={i18n.t("viewer.controls")}>
          <span className="qb-viewer-bar-space" />
          {actions}
        </div>
      ) : null}
      {content}
    </div>
  );
}
