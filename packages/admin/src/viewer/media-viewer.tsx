"use client";

import { useId, useState } from "react";

import { useAdminI18n } from "../i18n/context";
import { cn } from "../ui/cn";

import { DownloadButton, IconButton, Surface } from "./surface";
import { useViewerFile } from "./use-viewer-file";

import type { ViewerFile, ViewerLoader, ViewerMark } from "./types";
import type { CSSProperties, ReactNode } from "react";

/** A row of the side panel of {@link MediaViewer}. */
export interface MediaViewerProperty {
  /** Unique among the properties of its entry. */
  label: string;
  value: ReactNode;
}

/** An entry of {@link MediaViewer}. */
export interface MediaViewerItem {
  id: string;
  /** Shown in the header. */
  title: string;
  /** Next to the title: a status badge, a date. */
  meta?: ReactNode;
  /** Omit when the entry has no stored file: the viewer says so. */
  file?: ViewerFile;
  /** Rows of the side panel. */
  properties?: readonly MediaViewerProperty[];
  /** Content of the side panel, under the properties. */
  panel?: ReactNode;
  /** Controls of the header, before the download. */
  actions?: ReactNode;
  /** Highlighted areas of the pages. */
  marks?: readonly ViewerMark[];
}

/** Props of {@link MediaViewer}. */
export interface MediaViewerProps {
  items: readonly MediaViewerItem[];
  /** Id of the entry shown. Omit to let the viewer keep it. */
  current?: string;
  /** Entry shown first when `current` is omitted. Default: the first one. */
  defaultCurrent?: string;
  /** Called when the person moves to another entry. */
  onCurrentChange?: (id: string) => void;
  /** Loads a `file.src` that is a URL. Default: `fetch` with same-origin credentials. */
  load?: ViewerLoader;
  /** Id of the selected mark. The view scrolls to it. */
  selectedMark?: string | null;
  /** Makes the marks buttons. */
  onSelectMark?: (id: string) => void;
  /** Adds a close button to the header. */
  onClose?: () => void;
  /** The side panel starts open. Default true. */
  defaultDetailsOpen?: boolean;
  /** Most PDF pages drawn. Default 50. */
  maxPages?: number;
  /** Accessible name of the viewer. Default: "File viewer" in the admin locale. */
  label?: string;
  className?: string;
  /** `--qb-viewer-height` sets the height of the document area. */
  style?: CSSProperties;
}

/**
 * A set of files read one at a time in the page: a header with the title, the download and
 * the move to the previous and next entry; the document ({@link DocumentView}); and a side
 * panel with the properties of the entry, which goes under the document in a narrow space.
 */
export function MediaViewer({
  items,
  current,
  defaultCurrent,
  onCurrentChange,
  load,
  selectedMark = null,
  onSelectMark,
  onClose,
  defaultDetailsOpen = true,
  maxPages = 50,
  label,
  className,
  style,
}: Readonly<MediaViewerProps>) {
  const i18n = useAdminI18n();
  const panelId = useId();
  const [own, setOwn] = useState(defaultCurrent ?? items[0]?.id);
  const [details, setDetails] = useState(defaultDetailsOpen);
  const index = Math.max(
    items.findIndex((candidate) => candidate.id === (current ?? own)),
    0,
  );
  const item = items[index];
  const state = useViewerFile(item?.file ?? null, load);
  if (!item) return null;

  const go = (to: number) => {
    const next = items[to];
    if (!next) return;
    setOwn(next.id);
    onCurrentChange?.(next.id);
  };
  const properties = item.properties ?? [];
  const hasPanel = properties.length > 0 || Boolean(item.panel);
  const open = hasPanel && details;
  const name = item.file?.name ?? item.title;

  return (
    <section
      className={cn("qb-viewer", className)}
      style={style}
      aria-label={label ?? i18n.t("viewer.label")}
    >
      <header className="qb-viewer-header">
        <div className="qb-viewer-heading">
          <h3 className="qb-heading">{item.title}</h3>
          {item.meta}
        </div>
        <div className="qb-viewer-actions">
          {item.actions}
          {item.file ? <DownloadButton state={state} name={name} /> : null}
          {items.length > 1 ? (
            <div
              className="qb-viewer-nav"
              role="group"
              aria-label={i18n.t("viewer.position", {
                current: index + 1,
                total: items.length,
              })}
            >
              <IconButton
                icon="previous"
                label={i18n.t("viewer.previous")}
                disabled={index === 0}
                onClick={() => {
                  go(index - 1);
                }}
              />
              <span aria-hidden="true">
                {index + 1} / {items.length}
              </span>
              <IconButton
                icon="next"
                label={i18n.t("viewer.next")}
                disabled={index === items.length - 1}
                onClick={() => {
                  go(index + 1);
                }}
              />
            </div>
          ) : null}
          {hasPanel ? (
            <IconButton
              icon="panel"
              label={i18n.t(details ? "viewer.hideDetails" : "viewer.showDetails")}
              aria-expanded={details}
              aria-controls={panelId}
              onClick={() => {
                setDetails(!details);
              }}
            />
          ) : null}
          {onClose ? (
            <IconButton icon="close" label={i18n.t("viewer.close")} onClick={onClose} />
          ) : null}
        </div>
      </header>
      <div className="qb-viewer-body" data-details={open ? "open" : "closed"}>
        <Surface
          key={item.id}
          state={state}
          name={name}
          marks={item.marks ?? []}
          selectedMark={selectedMark}
          onSelectMark={onSelectMark}
          maxPages={maxPages}
        />
        {hasPanel ? (
          <aside id={panelId} className="qb-viewer-panel" hidden={!details}>
            {properties.length > 0 ? (
              <>
                <h4 className="qb-heading">{i18n.t("viewer.properties")}</h4>
                <dl className="qb-viewer-properties">
                  {properties.map((property) => (
                    <div key={property.label}>
                      <dt>{property.label}</dt>
                      <dd>{property.value}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : null}
            {item.panel}
          </aside>
        ) : null}
      </div>
    </section>
  );
}
