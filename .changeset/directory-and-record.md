---
"@quickben/admin": patch
---

`@quickben/admin/directory` builds a list page: a search box, filters and order in the header of the table, and rows that load as the reader scrolls. In a narrow space each row is a card. It needs `swr`.

`@quickben/admin/record` builds the page of a record that has relations with a start and an end: the relations at a date with a line to each one, a timeline, the detail of the selected one and tabs. It needs `d3-time`.

`--qb-viewer-panel-width` also works from an element around the viewer.
