// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminI18nProvider } from "../src/i18n/context";
import { DocumentView, MediaViewer } from "../src/viewer";
import { viewerKind } from "../src/viewer/use-viewer-file";

import type { MediaViewerItem, ViewerLoader, ViewerMark } from "../src/viewer";

const pdfjs = vi.hoisted(() => {
  const textLayers: { render: () => Promise<void>; update: () => void; cancel: () => void }[] = [];
  return {
    pages: 3,
    fail: false,
    destroy: vi.fn(() => Promise.resolve()),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    textLayers,
  };
});

vi.mock("unpdf", () => {
  class TextLayer {
    render = vi.fn(() => Promise.resolve());
    update = vi.fn();
    cancel = vi.fn();
    constructor() {
      pdfjs.textLayers.push(this);
    }
  }
  return {
    getDocumentProxy: () =>
      pdfjs.fail
        ? Promise.reject(new Error("broken"))
        : Promise.resolve({
            numPages: pdfjs.pages,
            loadingTask: { destroy: pdfjs.destroy },
            getPage: () =>
              Promise.resolve({
                getViewport: ({ scale }: { scale: number }) => ({
                  width: 600 * scale,
                  height: 800 * scale,
                  scale,
                }),
                render: pdfjs.render,
                streamTextContent: () => ({}),
              }),
          }),
    getResolvedPDFJS: () => Promise.resolve({ TextLayer }),
  };
});

const pdf = () => new Blob(["%PDF-1.7"], { type: "application/pdf" });
const size = { width: 832, height: 600 };
let objectUrls = 0;
const scrollTo = vi.fn();
const revokeObjectURL = vi.fn();

beforeEach(() => {
  pdfjs.pages = 3;
  pdfjs.fail = false;
  pdfjs.textLayers.length = 0;
  pdfjs.render.mockClear();
  pdfjs.destroy.mockClear();
  objectUrls = 0;
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("ResizeObserver", undefined);
  URL.createObjectURL = vi.fn(() => {
    objectUrls += 1;
    return `blob:file-${String(objectUrls)}`;
  });
  revokeObjectURL.mockClear();
  URL.revokeObjectURL = revokeObjectURL;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => size.width,
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => size.height,
  });
  scrollTo.mockClear();
  HTMLElement.prototype.scrollTo = scrollTo;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function pagesOf(count: number) {
  await waitFor(() => {
    expect(screen.getAllByRole("img")).toHaveLength(count);
  });
}

function loadImage(naturalWidth = 1200, naturalHeight = 800) {
  const img = screen.getByRole("img");
  Object.defineProperty(img, "naturalWidth", { value: naturalWidth });
  Object.defineProperty(img, "naturalHeight", { value: naturalHeight });
  fireEvent.load(img);
  return img;
}

describe("viewerKind", () => {
  it("sorts media types by how they are shown", () => {
    expect(viewerKind("application/pdf")).toBe("pdf");
    expect(viewerKind("image/png")).toBe("image");
    expect(viewerKind("image/svg+xml")).toBe("image");
    expect(viewerKind("text/plain")).toBe("text");
    expect(viewerKind("application/json")).toBe("text");
    expect(viewerKind("application/atom+xml")).toBe("text");
    expect(viewerKind("application/zip")).toBe("other");
    expect(viewerKind("")).toBe("other");
  });
});

describe("DocumentView", () => {
  it("draws the pages of a PDF with their text and a download", async () => {
    render(<DocumentView file={{ src: pdf(), name: "certificate.pdf" }} />);
    expect(screen.getByRole("status").textContent).toBe("Loading file…");
    await pagesOf(3);
    expect(screen.getByRole("img", { name: "Page 2" })).toBeTruthy();
    expect(screen.getByText("Page 1 of 3")).toBeTruthy();
    await waitFor(() => {
      expect(pdfjs.render).toHaveBeenCalledTimes(3);
      expect(pdfjs.textLayers).toHaveLength(3);
    });
    // 832 wide, 16 of gutter on each side, pages 600 wide: 800 px, 1000 at the 125 % cap.
    const page = screen.getByRole("img", { name: "Page 1" }).parentElement!;
    expect(page.style.width).toBe("800px");
    const download = screen.getByRole("link", { name: "Download" });
    expect(download.getAttribute("download")).toBe("certificate.pdf");
    expect(download.getAttribute("href")).toBe("blob:file-1");
  });

  it("zooms with the buttons and the keyboard and returns to the fitted size", async () => {
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    const page = () => screen.getByRole("img", { name: "Page 1" }).parentElement!;
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "110%" })).toBeTruthy();
    expect(page().style.width).toBe("880px");
    await waitFor(() => {
      expect(pdfjs.textLayers[0]!.update).toHaveBeenCalled();
    });
    const area = screen.getByRole("group", { name: "a.pdf" });
    fireEvent.keyDown(area, { key: "-" });
    fireEvent.keyDown(area, { key: "-" });
    expect(screen.getByRole("button", { name: "90%" })).toBeTruthy();
    fireEvent.keyDown(area, { key: "=" });
    fireEvent.keyDown(area, { key: "+" });
    fireEvent.keyDown(area, { key: "+", ctrlKey: true });
    fireEvent.keyDown(area, { key: "a" });
    expect(screen.getByRole("button", { name: "110%" })).toBeTruthy();
    fireEvent.keyDown(area, { key: "0" });
    expect(screen.getByRole("button", { name: "Fit" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "90%" }));
    expect(page().style.width).toBe("800px");
  });

  it("stops at the smallest and the largest zoom", async () => {
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    const zoomOut = screen.getByRole<HTMLButtonElement>("button", { name: "Zoom out" });
    for (let n = 0; n < 6; n += 1) fireEvent.click(zoomOut);
    expect(screen.getByRole("button", { name: "50%" })).toBeTruthy();
    expect(zoomOut.disabled).toBe(true);
    const zoomIn = screen.getByRole<HTMLButtonElement>("button", { name: "Zoom in" });
    for (let n = 0; n < 14; n += 1) fireEvent.click(zoomIn);
    expect(screen.getByRole("button", { name: "400%" })).toBeTruthy();
    expect(zoomIn.disabled).toBe(true);
  });

  it("follows the page in view and moves to another page", async () => {
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    const area = screen.getByRole("group", { name: "a.pdf" });
    const frames = screen.getAllByRole("img").map((canvas) => canvas.parentElement!);
    frames.forEach((frame, index) => {
      Object.defineProperty(frame, "offsetTop", { value: 16 + index * 1100 });
    });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Previous page" }).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 1100 });
    Object.defineProperty(area, "scrollTop", { value: 2100, configurable: true });
    fireEvent.scroll(area);
    expect(screen.getByText("Page 3 of 3")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Next page" }).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1100 });
  });

  it("draws at most maxPages pages and says how many are left out", async () => {
    pdfjs.pages = 9;
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} maxPages={2} />);
    await pagesOf(2);
    expect(screen.getByText(/Showing the first 2 of 9 pages/)).toBeTruthy();
  });

  it("opens the PDF again when the page limit changes", async () => {
    pdfjs.pages = 9;
    const file = { src: pdf(), name: "a.pdf" };
    const view = render(<DocumentView file={file} maxPages={2} />);
    await pagesOf(2);
    view.rerender(<DocumentView file={file} maxPages={3} />);
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    await pagesOf(3);
    expect(screen.getByText(/Showing the first 3 of 9 pages/)).toBeTruthy();
  });

  it("says when a PDF cannot be shown and keeps the download", async () => {
    pdfjs.fail = true;
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("This PDF could not be shown");
    });
    expect(screen.getByRole("link", { name: "Download" })).toBeTruthy();
  });

  it("closes the PDF when the file goes away", async () => {
    const view = render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    await waitFor(() => {
      expect(pdfjs.textLayers).toHaveLength(3);
    });
    view.unmount();
    expect(pdfjs.destroy).toHaveBeenCalled();
    expect(pdfjs.textLayers[0]!.cancel).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:file-1");
  });

  it("draws a page only when it comes near the view", async () => {
    const observers: { run: (near: boolean) => void; disconnect: () => void }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        disconnect = vi.fn();
        constructor(private readonly callback: (entries: unknown[]) => void) {
          observers.push({
            run: (near) => {
              this.callback([{ isIntersecting: near }]);
            },
            disconnect: this.disconnect,
          });
        }
        observe() {
          // Entries are sent by the test.
        }
      },
    );
    const view = render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    await waitFor(() => {
      expect(observers).toHaveLength(3);
    });
    expect(pdfjs.render).not.toHaveBeenCalled();
    act(() => {
      observers[1]!.run(true);
    });
    await waitFor(() => {
      expect(pdfjs.render).toHaveBeenCalledTimes(1);
      expect(pdfjs.textLayers).toHaveLength(1);
    });
    // Out of view and back at the same size: nothing is drawn again.
    act(() => {
      observers[1]!.run(false);
    });
    act(() => {
      observers[1]!.run(true);
    });
    await act(() => Promise.resolve());
    expect(pdfjs.render).toHaveBeenCalledTimes(1);
    expect(pdfjs.textLayers).toHaveLength(1);
    view.unmount();
    expect(observers[1]!.disconnect).toHaveBeenCalled();
  });

  it("follows the size of its space", async () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {
          // Sizes are sent by the test.
        }
        disconnect() {
          // Nothing to release.
        }
      },
    );
    render(<DocumentView file={{ src: pdf(), name: "a.pdf" }} />);
    await pagesOf(3);
    size.width = 432;
    act(() => {
      observers.forEach((notify) => {
        notify();
      });
    });
    expect(screen.getByRole("img", { name: "Page 1" }).parentElement!.style.width).toBe("400px");
    size.width = 832;
  });

  it("fits an image in the space without enlarging it, with its marks", async () => {
    const marks: ViewerMark[] = [
      { id: "plate", page: 1, label: "Plate", x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.25 },
      {
        id: "year",
        page: 1,
        label: "Year",
        x0: 0.5,
        y0: 0.2,
        x1: 0.6,
        y1: 0.25,
        tone: "danger",
        approximate: true,
      },
      { id: "other", page: 2, label: "Other page", x0: 0, y0: 0, x1: 1, y1: 1 },
    ];
    const select = vi.fn();
    render(
      <DocumentView
        file={{ src: new Blob(["png"], { type: "image/png" }), name: "photo.png" }}
        marks={marks}
        selectedMark="plate"
        onSelectMark={select}
        actions={<button type="button">Rotate</button>}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "photo.png" })).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Plate" })).toBeNull();
    const img = loadImage(600, 800);
    // 800 × 568 of room: the height limits, 568 / 800 = 0.71.
    expect(img.parentElement!.style.width).toBe("426px");
    expect(img.parentElement!.style.height).toBe("568px");
    const plate = screen.getByRole("button", { name: "Plate" });
    expect(plate.getAttribute("aria-pressed")).toBe("true");
    expect(plate.style.left).toBe("10%");
    expect(plate.style.width).toBe("20%");
    const year = screen.getByRole("button", { name: "Year (approximate position)" });
    expect(year.dataset.tone).toBe("danger");
    fireEvent.click(year);
    expect(select).toHaveBeenCalledWith("year");
    expect(screen.queryByRole("button", { name: "Other page" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rotate" })).toBeTruthy();
    expect(screen.queryByText(/Page 1 of/)).toBeNull();
  });

  it("keeps a small image at its real size and shows marks without a handler as images", async () => {
    render(
      <DocumentView
        file={{ src: new Blob(["png"], { type: "image/png" }), name: "icon.png" }}
        marks={[{ id: "a", page: 1, label: "Logo", x0: 0, y0: 0, x1: 1, y1: 1 }]}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "icon.png" })).toBeTruthy();
    });
    const img = loadImage(64, 48);
    expect(img.parentElement!.style.width).toBe("64px");
    expect(screen.getByRole("img", { name: "Logo" }).tagName).toBe("SPAN");
    expect(screen.queryByRole("button", { name: "Logo" })).toBeNull();
  });

  it("scrolls the document area to a selected mark that is out of view", async () => {
    const marks: ViewerMark[] = [
      { id: "top", page: 1, label: "Top", x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.2 },
      { id: "low", page: 1, label: "Low", x0: 0.1, y0: 0.8, x1: 0.2, y1: 0.9 },
    ];
    const rect = (top: number) => ({
      top,
      bottom: top + 40,
      left: 100,
      right: 200,
      width: 100,
      height: 40,
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.dataset.mark === "top") return rect(120) as DOMRect;
      if (this.dataset.mark === "low") return rect(900) as DOMRect;
      return { top: 0, bottom: 600, left: 0, right: 832, width: 832, height: 600 } as DOMRect;
    });
    const file = { src: new Blob(["png"], { type: "image/png" }), name: "p.png" };
    const view = render(<DocumentView file={file} marks={marks} selectedMark="top" />);
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "p.png" })).toBeTruthy();
    });
    loadImage();
    expect(scrollTo).not.toHaveBeenCalled();
    view.rerender(<DocumentView file={file} marks={marks} selectedMark="low" />);
    expect(scrollTo).toHaveBeenCalledWith({ top: 620, left: -266, behavior: "smooth" });
    view.rerender(<DocumentView file={file} marks={marks} selectedMark="gone" />);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // A mark selected before the marks arrive is shown once they do.
    view.rerender(<DocumentView file={file} marks={[]} selectedMark="low" />);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    view.rerender(<DocumentView file={file} marks={marks} selectedMark="low" />);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("shows a text file as text and a large one as a download", async () => {
    const view = render(
      <DocumentView
        file={{ src: new Blob(["<a>1</a>"], { type: "application/xml" }), name: "a.xml" }}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText("<a>1</a>").tagName).toBe("PRE");
    });
    view.rerender(
      <DocumentView
        file={{ src: new Blob(["x".repeat(200_001)], { type: "text/plain" }), name: "big.txt" }}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText(/This format has no preview/)).toBeTruthy();
    });
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("download")).toBe("big.txt");
  });

  it("loads a URL with fetch, uses the declared type and retries after a failure", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("no", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(new Blob(["hello"], { type: "application/octet-stream" })),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <DocumentView
        file={{ src: "/files/1", name: "notes.txt", mime: "text/plain; charset=utf-8" }}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("The file could not be loaded.");
    });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Download" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByText("hello").tagName).toBe("PRE");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]![0]).toBe("/files/1");
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ credentials: "same-origin" });
  });

  it("loads a file again after it was left, instead of using its revoked copy", async () => {
    const pending: ((blob: Blob) => void)[] = [];
    const load = vi.fn<ViewerLoader>(
      () =>
        new Promise<Blob>((resolve) => {
          pending.push(resolve);
        }),
    );
    const view = render(<DocumentView file={{ src: "/a", name: "a.txt" }} load={load} />);
    await act(async () => {
      pending[0]!(new Blob(["first"], { type: "text/plain" }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByText("first")).toBeTruthy();
    });
    view.rerender(<DocumentView file={{ src: "/b", name: "b.txt" }} load={load} />);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:file-1");
    view.rerender(<DocumentView file={{ src: "/a", name: "a.txt" }} load={load} />);
    expect(screen.queryByText("first")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading file…");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("loads a URL with the given loader and drops a load that was replaced", async () => {
    const pending: ((blob: Blob) => void)[] = [];
    const load = vi.fn<ViewerLoader>(
      () =>
        new Promise<Blob>((resolve) => {
          pending.push(resolve);
        }),
    );
    const view = render(<DocumentView file={{ src: "/a", name: "a.txt" }} load={load} />);
    view.rerender(<DocumentView file={{ src: "/b", name: "b.txt" }} load={load} />);
    expect(load.mock.calls.map((call) => call[0])).toEqual(["/a", "/b"]);
    expect(load.mock.calls[0]![1].aborted).toBe(true);
    await act(async () => {
      pending[0]!(new Blob(["first"], { type: "text/plain" }));
      pending[1]!(new Blob(["second"], { type: "text/plain" }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByText("second")).toBeTruthy();
    });
    expect(screen.queryByText("first")).toBeNull();
  });
});

describe("MediaViewer", () => {
  const items: MediaViewerItem[] = [
    {
      id: "a",
      title: "Registration",
      meta: <span>Valid</span>,
      file: { src: new Blob(["one"], { type: "text/plain" }), name: "registration.txt" },
      properties: [
        { label: "Issued", value: "15 January 2026" },
        { label: "Valid until", value: "31 March 2027" },
      ],
      panel: <p>History</p>,
      actions: <button type="button">Replace</button>,
    },
    {
      id: "b",
      title: "Photo",
      file: { src: new Blob(["png"], { type: "image/png" }), name: "photo.png" },
      marks: [{ id: "m", page: 1, label: "Odometer", x0: 0, y0: 0, x1: 0.5, y1: 0.5 }],
    },
    { id: "c", title: "Emissions", properties: [{ label: "Source", value: "No file" }] },
  ];

  it("shows one entry with its header, document and side panel", async () => {
    render(<MediaViewer items={items} />);
    const viewer = screen.getByRole("region", { name: "File viewer" });
    expect(viewer).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Registration" })).toBeTruthy();
    expect(screen.getByText("Valid")).toBeTruthy();
    expect(screen.getByRole("group", { name: "File 1 of 3" }).textContent).toBe("1 / 3");
    await waitFor(() => {
      expect(screen.getByText("one").tagName).toBe("PRE");
    });
    expect(screen.getByRole("heading", { name: "Properties" })).toBeTruthy();
    expect(screen.getByText("Valid until").tagName).toBe("DT");
    expect(screen.getByText("31 March 2027").tagName).toBe("DD");
    expect(screen.getByText("History")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("download")).toBe(
      "registration.txt",
    );
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("moves between entries and reports the move", async () => {
    const change = vi.fn();
    const select = vi.fn();
    render(<MediaViewer items={items} onCurrentChange={change} onSelectMark={select} />);
    const previous = screen.getByRole<HTMLButtonElement>("button", { name: "Previous file" });
    const next = screen.getByRole<HTMLButtonElement>("button", { name: "Next file" });
    expect(previous.disabled).toBe(true);
    fireEvent.click(next);
    expect(change).toHaveBeenLastCalledWith("b");
    expect(screen.getByRole("heading", { name: "Photo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hide details" })).toBeNull();
    await waitFor(() => {
      expect(screen.getByRole("img", { name: "photo.png" })).toBeTruthy();
    });
    loadImage();
    fireEvent.click(screen.getByRole("button", { name: "Odometer" }));
    expect(select).toHaveBeenCalledWith("m");
    fireEvent.click(next);
    expect(screen.getByText("This item has no file.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Download" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(next.disabled).toBe(true);
    fireEvent.click(previous);
    expect(change).toHaveBeenLastCalledWith("b");
  });

  it("shows the entry named by current and leaves the move to the caller", () => {
    const change = vi.fn();
    const view = render(<MediaViewer items={items} current="c" onCurrentChange={change} />);
    expect(screen.getByRole("heading", { name: "Emissions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous file" }));
    expect(change).toHaveBeenCalledWith("b");
    expect(screen.getByRole("heading", { name: "Emissions" })).toBeTruthy();
    view.rerender(<MediaViewer items={items} current="b" onCurrentChange={change} />);
    expect(screen.getByRole("heading", { name: "Photo" })).toBeTruthy();
    view.rerender(<MediaViewer items={items} current="missing" />);
    expect(screen.getByRole("heading", { name: "Registration" })).toBeTruthy();
  });

  it("starts at defaultCurrent, hides the side panel and closes", () => {
    const close = vi.fn();
    render(
      <MediaViewer
        items={items}
        defaultCurrent="c"
        defaultDetailsOpen={false}
        onClose={close}
        label="Vehicle documents"
        className="mine"
      />,
    );
    const viewer = screen.getByRole("region", { name: "Vehicle documents" });
    expect(viewer.className).toContain("mine");
    const panel = screen.getByText("Source").closest("aside")!;
    expect(panel.hidden).toBe(true);
    const toggle = screen.getByRole("button", { name: "Show details" });
    expect(toggle.getAttribute("aria-controls")).toBe(panel.id);
    fireEvent.click(toggle);
    expect(panel.hidden).toBe(false);
    expect(screen.getByRole("button", { name: "Hide details" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalled();
  });

  it("keeps the entry it opened with when another is added before it", () => {
    const view = render(<MediaViewer items={items.slice(1)} />);
    expect(screen.getByRole("heading", { name: "Photo" })).toBeTruthy();
    view.rerender(<MediaViewer items={items} />);
    expect(screen.getByRole("heading", { name: "Photo" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "File 2 of 3" })).toBeTruthy();
  });

  it("renders nothing without entries and no move controls with one", () => {
    const empty = render(<MediaViewer items={[]} />);
    expect(empty.container.innerHTML).toBe("");
    empty.unmount();
    render(<MediaViewer items={[items[2]!]} />);
    expect(screen.queryByRole("button", { name: "Next file" })).toBeNull();
  });

  it("speaks the admin locale", async () => {
    render(
      <AdminI18nProvider value={{ locale: "es", timeZone: "UTC", overrides: {} }}>
        <MediaViewer items={items} />
      </AdminI18nProvider>,
    );
    expect(screen.getByRole("region", { name: "Visor de archivos" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Archivo 1 de 3" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Propiedades" })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Descargar" })).toBeTruthy();
    });
  });
});
