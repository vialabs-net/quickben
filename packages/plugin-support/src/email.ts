import { documentToText, fillInline, fillLine } from "./message";

import type { Block, Inline, List, Mark, MessageDocument } from "./document";
import type { VariableValues } from "./message";

/** Look of the emails. */
export interface EmailBrand {
  /** Shown at the top when there is no logo. */
  readonly name: string;
  /** `https://` address of the logo. */
  readonly logoUrl?: string;
  /** Color of buttons and links, `#rrggbb`. Default `#1f2937`. */
  readonly color?: string;
  /** Last line, e.g. `The Acme support team`. Default: the name. */
  readonly footer?: string;
  /** Language of the email, for `<html lang>`. Default `en`. */
  readonly lang?: string;
}

/** An email ready to send. */
export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

const ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (value: string): string =>
  value.replaceAll(/[&<>"']/g, (character) => ENTITIES[character] ?? "");

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#1f2937";
const MUTED = "#6b7280";
const HEADINGS = {
  1: "font-size:24px;line-height:32px",
  2: "font-size:20px;line-height:28px",
  3: "font-size:17px;line-height:24px",
} as const;

interface Writer {
  readonly color: string;
  readonly inline: (content: readonly Inline[] | undefined) => string;
}

function withMark(html: string, entry: Mark, color: string): string {
  switch (entry.type) {
    case "bold":
      return `<strong>${html}</strong>`;
    case "italic":
      return `<em>${html}</em>`;
    case "underline":
      return `<u>${html}</u>`;
    case "strike":
      return `<s>${html}</s>`;
    case "link":
      return `<a href="${escapeHtml(entry.attrs.href)}" style="color:${color};text-decoration:underline">${html}</a>`;
  }
}

function inlineHtml(content: readonly Inline[], color: string): string {
  return content
    .map((node) => {
      if (node.type === "hardBreak") return "<br>";
      if (node.type === "variable") return "";
      const text = escapeHtml(node.text).replaceAll("\n", "<br>");
      return (node.marks ?? []).reduce((html, entry) => withMark(html, entry, color), text);
    })
    .join("");
}

function listHtml({ type, content }: List, writer: Writer, nested: boolean): string {
  const tag = type === "orderedList" ? "ol" : "ul";
  const items = content.map((item) => {
    const parts = item.content.map((child) =>
      child.type === "paragraph"
        ? `<div>${writer.inline(child.content)}</div>`
        : listHtml(child, writer, true),
    );
    return `<li style="margin:0 0 6px">${parts.join("")}</li>`;
  });
  const margin = nested ? "6px 0 0" : "0 0 16px";
  return `<${tag} style="margin:${margin};padding:0 0 0 24px">${items.join("")}</${tag}>`;
}

function buttonHtml(label: string, href: string, color: string): string {
  // A table cell with bgcolor is the one button Outlook draws with its color and padding.
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td bgcolor="${color}" style="border-radius:6px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

function blockHtml(node: Block, writer: Writer): string {
  switch (node.type) {
    case "paragraph":
      return `<p style="margin:0 0 16px">${writer.inline(node.content) || "&nbsp;"}</p>`;
    case "heading": {
      const tag = `h${String(node.attrs.level)}`;
      const style = `margin:0 0 12px;font-weight:600;${HEADINGS[node.attrs.level]}`;
      return `<${tag} style="${style}">${writer.inline(node.content)}</${tag}>`;
    }
    case "blockquote": {
      const lines = node.content.map(
        (child) => `<p style="margin:0 0 8px">${writer.inline(child.content)}</p>`,
      );
      return `<blockquote style="margin:0 0 16px;padding:0 0 0 14px;border-left:3px solid #d1d5db;color:#4b5563">${lines.join("")}</blockquote>`;
    }
    case "callout":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td bgcolor="#f3f4f6" style="padding:12px 16px;border-radius:8px">${writer.inline(node.content) || "&nbsp;"}</td></tr></table>`;
    case "horizontalRule":
      return `<hr style="margin:8px 0 24px;border:0;border-top:1px solid #e5e7eb">`;
    case "image":
      return `<img src="${escapeHtml(node.attrs.src)}" alt="${escapeHtml(node.attrs.alt ?? "")}" style="display:block;max-width:100%;height:auto;margin:0 0 16px;border:0;border-radius:6px">`;
    case "button":
      return buttonHtml(node.attrs.label, node.attrs.href, writer.color);
    default:
      return listHtml(node, writer, false);
  }
}

const colorPattern = /^#[\da-f]{6}$/i;

/** Color of the links and buttons of the emails. */
export const emailColor = ({ color }: EmailBrand): string =>
  color && colorPattern.test(color) ? color : INK;

/** The email of a message: HTML with inline styles and tables, and its plain text. */
export function renderEmail(
  { subject, body }: { readonly subject: string; readonly body: MessageDocument },
  values: VariableValues,
  brand: EmailBrand,
): RenderedEmail {
  const color = emailColor(brand);
  const writer: Writer = {
    color,
    inline: (content) => inlineHtml(fillInline(content, values), color),
  };
  const line = fillLine(subject, values);
  const footer = brand.footer ?? brand.name;
  const name = escapeHtml(brand.name);
  const header = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${name}" height="28" style="display:block;height:28px;border:0">`
    : `<span style="font-size:16px;font-weight:700">${name}</span>`;
  const content = body.content.map((node) => blockHtml(node, writer)).join("");
  return {
    subject: line,
    text: `${documentToText(body, values)}\n\n${footer}`,
    html: `<!doctype html><html lang="${escapeHtml(brand.lang ?? "en")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(line)}</title></head><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4f6"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:580px;border:1px solid #e5e7eb;border-radius:12px;font-family:${FONT};color:${INK}">
<tr><td style="padding:28px 32px 0">${header}</td></tr>
<tr><td style="padding:24px 32px 8px;font-size:15px;line-height:24px">${content}</td></tr>
<tr><td style="padding:0 32px 28px;font-size:13px;line-height:20px;color:${MUTED}">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`,
  };
}
