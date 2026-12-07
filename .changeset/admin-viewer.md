---
"@quickben/admin": patch
---

New entry `@quickben/admin/viewer` with `MediaViewer` and `DocumentView`: files shown in the page. A PDF is drawn by pdf.js with selectable text, zoom, page navigation and marks over its pages; images, text files and formats without preview are covered too. `MediaViewer` adds a header (title, download, previous and next entry) and a side panel with the properties of the entry. `--qb-viewer-height` and `--qb-viewer-panel-width` size the document area and the panel. The entry needs `unpdf` installed; it is an optional peer dependency because only the viewer uses it. Labels are in English and Spanish.
