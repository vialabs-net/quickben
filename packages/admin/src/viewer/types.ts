/** A file to show. */
export interface ViewerFile {
  /** URL to load, or the bytes. */
  src: string | Blob;
  /** File name: the download name and the accessible name of the content. */
  name: string;
  /** Media type. Default: the type of the loaded bytes. */
  mime?: string;
}

/** Loads the bytes behind a URL. Default: `fetch` with same-origin credentials. */
export type ViewerLoader = (src: string, signal: AbortSignal) => Promise<Blob>;

/** Color of a {@link ViewerMark}. */
export type ViewerMarkTone = "info" | "success" | "warning" | "danger";

/** A highlighted area of a page. Corners are fractions of the page, from its top left. */
export interface ViewerMark {
  id: string;
  /** 1-based. An image is page 1. */
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Shown on the area when it is selected or hovered, and read by screen readers. */
  label: string;
  /** Default `info`. */
  tone?: ViewerMarkTone;
  /** The position is an estimate: drawn dashed and lighter. */
  approximate?: boolean;
}
