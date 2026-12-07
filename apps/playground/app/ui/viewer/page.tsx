import "@quickben/admin/styles.css";
import "./viewer.css";

import { ViewerDemo } from "./demo";

export const metadata = { title: "Viewer · Quickben Playground" };

/** `MediaViewer` and `DocumentView` from `@quickben/admin/viewer`, with one file of each kind. */
export default function ViewerPage() {
  return (
    <main className="viewer-page">
      <h1>Viewer</h1>
      <p>
        A PDF with selectable text and marks, an image, a text file, a format without preview, a
        file that fails to load and an entry without a file.
      </p>
      <ViewerDemo />
    </main>
  );
}
