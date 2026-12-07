"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ViewerFile, ViewerLoader } from "./types";

/** How a file is shown. */
export type ViewerKind = "pdf" | "image" | "text" | "other";

/** A loaded file. */
export interface ReadyFile {
  status: "ready";
  blob: Blob;
  /** Object URL of the bytes. Revoked when the file changes. */
  url: string;
  mime: string;
  kind: ViewerKind;
  /** The content of a text file. */
  text: string | null;
}

/** The file of a viewer: none, loading, failed or loaded. */
export type ViewerFileState =
  { status: "empty" } | { status: "loading" } | { status: "error"; retry: () => void } | ReadyFile;

/** Larger text files are offered as a download. */
const TEXT_LIMIT = 200_000;

/** How a media type is shown. */
export function viewerKind(mime: string): ViewerKind {
  if (mime === "application/pdf") return "pdf";
  if (/^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(mime)) return "image";
  if (mime.startsWith("text/") || /[/+](json|xml)$/.test(mime)) return "text";
  return "other";
}

const fetchBlob: ViewerLoader = async (src, signal) => {
  const response = await fetch(src, { credentials: "same-origin", signal });
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  return response.blob();
};

async function read(
  src: string | Blob,
  declared: string | undefined,
  load: ViewerLoader,
  signal: AbortSignal,
) {
  const blob = typeof src === "string" ? await load(src, signal) : src;
  const mime = (declared ?? blob.type).split(";")[0]?.trim().toLowerCase() ?? "";
  const kind = viewerKind(mime);
  if (kind !== "text") return { blob, mime, kind, text: null };
  if (blob.size > TEXT_LIMIT) return { blob, mime, kind: "other" as const, text: null };
  return { blob, mime, kind, text: await blob.text() };
}

interface Outcome {
  src: string | Blob;
  attempt: number;
  file: ReadyFile | null;
}

/** Loads a file and keeps an object URL of it while it is shown. */
export function useViewerFile(file: ViewerFile | null, load?: ViewerLoader): ViewerFileState {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  loader.current = load;
  const src = file?.src;
  const mime = file?.mime;

  useEffect(() => {
    if (src === undefined) return;
    const controller = new AbortController();
    let url: string | null = null;
    read(src, mime, loader.current ?? fetchBlob, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(loaded.blob);
        setOutcome({ src, attempt, file: { status: "ready", url, ...loaded } });
      })
      .catch(() => {
        if (!controller.signal.aborted) setOutcome({ src, attempt, file: null });
      });
    return () => {
      controller.abort();
      if (!url) return;
      const revoked = url;
      URL.revokeObjectURL(revoked);
      setOutcome((kept) => (kept?.file?.url === revoked ? null : kept));
    };
  }, [src, mime, attempt]);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  if (src === undefined) return { status: "empty" };
  if (outcome?.src !== src || outcome.attempt !== attempt) return { status: "loading" };
  return outcome.file ?? { status: "error", retry };
}
