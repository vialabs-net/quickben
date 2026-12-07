"use client";

import { cn } from "../ui/cn";

import { DownloadButton, Surface } from "./surface";
import { useViewerFile } from "./use-viewer-file";

import type { ViewerFile, ViewerLoader, ViewerMark } from "./types";
import type { CSSProperties, ReactNode } from "react";

/** Props of {@link DocumentView}. */
export interface DocumentViewProps {
  file: ViewerFile;
  /** Loads `file.src` when it is a URL. Default: `fetch` with same-origin credentials. */
  load?: ViewerLoader;
  /** Highlighted areas of the pages. */
  marks?: readonly ViewerMark[];
  /** Id of the selected mark. The view scrolls to it. */
  selectedMark?: string | null;
  /** Makes the marks buttons. */
  onSelectMark?: (id: string) => void;
  /** Controls at the end of the toolbar, before the download. */
  actions?: ReactNode;
  /** Most PDF pages drawn. Default 50. */
  maxPages?: number;
  className?: string;
  /** `--qb-viewer-height` sets the height of the document area. */
  style?: CSSProperties;
}

/**
 * One file in the page: a PDF (drawn with pdf.js from the optional peer `unpdf`, with
 * selectable text) or an image with zoom, page navigation and marks; a text file as text;
 * any other format as a download.
 */
export function DocumentView({
  file,
  load,
  marks = [],
  selectedMark = null,
  onSelectMark,
  actions,
  maxPages = 50,
  className,
  style,
}: Readonly<DocumentViewProps>) {
  const state = useViewerFile(file, load);
  return (
    <div className={cn("qb-viewer", className)} style={style}>
      <Surface
        state={state}
        name={file.name}
        marks={marks}
        selectedMark={selectedMark}
        onSelectMark={onSelectMark}
        maxPages={maxPages}
        actions={
          <>
            {actions}
            <DownloadButton state={state} name={file.name} />
          </>
        }
      />
    </div>
  );
}
