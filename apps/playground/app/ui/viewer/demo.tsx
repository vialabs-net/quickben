"use client";

import { Badge } from "@quickben/admin/ui";
import { DocumentView, MediaViewer } from "@quickben/admin/viewer";
import { useState } from "react";

import type { MediaViewerItem, ViewerMark } from "@quickben/admin/viewer";

const fields: (ViewerMark & { value: string })[] = [
  {
    id: "plate",
    page: 1,
    label: "Plate",
    value: "QB-2048",
    x0: 0.0866,
    y0: 0.1768,
    x1: 0.176,
    y1: 0.197,
    tone: "success",
  },
  {
    id: "model",
    page: 1,
    label: "Make and model",
    value: "Northwind Courier 2.0",
    x0: 0.3546,
    y0: 0.1768,
    x1: 0.5696,
    y1: 0.197,
    tone: "success",
  },
  {
    id: "year",
    page: 1,
    label: "Year",
    value: "2026",
    x0: 0.7467,
    y0: 0.1768,
    x1: 0.8001,
    y1: 0.197,
  },
  {
    id: "owner",
    page: 1,
    label: "Owner",
    value: "Ada Lovelace",
    x0: 0.0866,
    y0: 0.2399,
    x1: 0.2224,
    y1: 0.2601,
    tone: "success",
  },
  {
    id: "vin",
    page: 1,
    label: "Identification number",
    value: "WQB1A2B3C4D567890",
    x0: 0.3546,
    y0: 0.2399,
    x1: 0.5779,
    y1: 0.2601,
    tone: "danger",
  },
  {
    id: "expiry",
    page: 1,
    label: "Valid until",
    value: "31 March 2027",
    x0: 0.34,
    y0: 0.298,
    x1: 0.52,
    y1: 0.33,
    tone: "warning",
    approximate: true,
  },
];

/** One viewer with a file of each kind, then `DocumentView` alone in a narrow column. */
export function ViewerDemo() {
  const [mark, setMark] = useState<string | null>(null);
  const items: MediaViewerItem[] = [
    {
      id: "certificate",
      title: "Registration certificate",
      meta: <Badge tone="green">Valid</Badge>,
      file: { src: "/viewer/certificate.pdf", name: "certificate.pdf" },
      marks: fields,
      properties: [
        { label: "File", value: "certificate.pdf" },
        { label: "Issued", value: "15 January 2026" },
        { label: "Valid until", value: "31 March 2027" },
      ],
      panel: (
        <>
          <h4 className="qb-heading">Fields read</h4>
          <div className="viewer-fields">
            {fields.map((field) => (
              <button
                key={field.id}
                type="button"
                aria-pressed={field.id === mark}
                onClick={() => {
                  setMark(field.id);
                }}
              >
                <span>{field.label}</span>
                <span>{field.value}</span>
              </button>
            ))}
          </div>
        </>
      ),
    },
    {
      id: "odometer",
      title: "Odometer photo",
      meta: <Badge>Photo</Badge>,
      file: { src: "/viewer/odometer.svg", name: "odometer.svg" },
      properties: [
        { label: "File", value: "odometer.svg" },
        { label: "Reading", value: "48,215 km" },
      ],
    },
    {
      id: "inspection",
      title: "Inspection result",
      file: { src: "/viewer/inspection.xml", name: "inspection.xml" },
      properties: [{ label: "File", value: "inspection.xml" }],
    },
    {
      id: "archive",
      title: "Photos of the delivery",
      file: { src: "/viewer/photos.zip", name: "photos.zip" },
      properties: [{ label: "File", value: "photos.zip" }],
    },
    {
      id: "missing",
      title: "Insurance policy",
      meta: <Badge tone="red">Expired</Badge>,
      file: { src: "/viewer/not-there.pdf", name: "policy.pdf" },
      properties: [{ label: "File", value: "policy.pdf" }],
    },
    {
      id: "none",
      title: "Emissions certificate",
      properties: [{ label: "Source", value: "Recorded without a file" }],
    },
  ];
  return (
    <div className="qb-root">
      <MediaViewer items={items} selectedMark={mark} onSelectMark={setMark} />
      <h2>DocumentView in a narrow column</h2>
      <div className="viewer-narrow">
        <DocumentView
          file={{ src: "/viewer/certificate.pdf", name: "certificate.pdf" }}
          style={{ "--qb-viewer-height": "28rem" } as React.CSSProperties}
        />
      </div>
    </div>
  );
}
