import { documentToText, fillInline, fillLine } from "./message";

import type { Block, Inline, List, Mark, MessageDocument } from "./document";
import type { VariableValues } from "./message";

/** A card with the logo, who writes and the site, at the end of the email. */
export interface EmailSignature {
  /**
   * Who signs, e.g. `Acme support`. When the last paragraph is a name with this in the next line,
   * the card has them and the text does not repeat them.
   */
  readonly team: string;
  /** `https://` address of the site. The card shows its domain. */
  readonly url?: string;
  /** A dark `#rrggbb`: the text over it is white. Default `#1f2937`. */
  readonly background?: string;
}

/** Look of the emails. */
export interface EmailBrand {
  /** The sender, in the preview. */
  readonly name: string;
  /** `https://` address of a logo for the top of the email or, with a signature, for its card. */
  readonly logoUrl?: string;
  /** Width of the logo in pixels. With it, the email does not move when the logo loads. */
  readonly logoWidth?: number;
  /** Height of the logo in pixels. Default 28. */
  readonly logoHeight?: number;
  /** Color of buttons and links, `#rrggbb`. Default `#1f2937`. */
  readonly color?: string;
  /** Last line, e.g. `The Acme support team`. Default: the name. */
  readonly footer?: string;
  /** Language of the email, for `<html lang>`. Default `en`. */
  readonly lang?: string;
  readonly signature?: EmailSignature;
}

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
/** Second line, over a dark color. */
const SOFT = "#c5ced4";
/** Widest signature, in pixels. A long name goes to the next line. */
const CARD = 400;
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
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td bgcolor="${color}" style="border-radius:8px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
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

const colorOf = (color: string | undefined): string =>
  color && colorPattern.test(color) ? color : INK;

export const emailColor = ({ color }: EmailBrand): string => colorOf(color);

/** `style` is for the name, which takes the place of a logo that the mail app does not load. */
function logoHtml({ logoUrl, logoWidth, logoHeight = 28, name }: EmailBrand, style = ""): string {
  if (!logoUrl) return "";
  const size = { ...(logoWidth && { width: logoWidth }), height: logoHeight };
  const attributes = Object.entries(size).map(([key, value]) => ` ${key}="${String(value)}"`);
  const rules = Object.entries(size).map(([key, value]) => `${key}:${String(value)}px;`);
  return `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(name)}"${attributes.join("")} style="display:block;${rules.join("")}border:0${style}">`;
}

/** The message without the paragraph that signs it, and the name in it. */
function unsigned(body: MessageDocument, values: VariableValues, team: string) {
  const linesOf = (block: Block) =>
    documentToText({ ...body, content: [block] }, values)
      .split("\n")
      .map((line) => line.trim());
  // The editor leaves empty paragraphs at the end.
  const end = body.content.findLastIndex(
    (block) => block.type !== "paragraph" || linesOf(block).join("") !== "",
  );
  const last = body.content[end];
  const [name = "", second, ...rest] = last?.type === "paragraph" ? linesOf(last) : [];
  const isSigned = second === team && rest.length === 0;
  const content = body.content.slice(0, isSigned ? end : end + 1);
  return { body: { ...body, content }, name: isSigned ? name : "" };
}

const domainOf = (url: string): string =>
  url.replace(/^https?:\/\/(?:www\.)?/i, "").split(/[/?#]/)[0] ?? "";

function signatureHtml(brand: EmailBrand, { team, url, background }: EmailSignature, name: string) {
  const table = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
  const strong = "font-size:15px;line-height:20px;font-weight:600;color:#ffffff";
  const logo = logoHtml(brand, `;${strong}`);
  // Its last two words stay together on a narrow screen.
  const [first = "", ...others] = [name, team.replace(/ (?=\S+$)/, "\u00a0")].filter(Boolean);
  const lines = [
    `<strong style="${strong}">${escapeHtml(first)}</strong>`,
    ...others.map(escapeHtml),
    ...(url
      ? [
          `<a href="${escapeHtml(url)}" style="color:#ffffff;text-decoration:none">${escapeHtml(domainOf(url))}</a>`,
        ]
      : []),
  ];
  const cells = [
    logo && `<td style="padding:0 14px 0 0">${logo}</td>`,
    `<td style="font-size:13px;line-height:18px;color:${SOFT}">${lines.join("<br>")}</td>`,
  ];
  // Two tables: Outlook takes the color and the padding of a cell, not of a block. Without a width,
  // it does not stretch the card, which is what it does with `max-width`.
  return `<tr><td style="padding:4px 20px 0"><table ${table} style="max-width:${CARD}px"><tr><td bgcolor="${colorOf(background)}" style="padding:16px;border-radius:16px"><table ${table}><tr>${cells.join("")}</tr></table></td></tr></table></td></tr>`;
}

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
  const { signature, footer = brand.name } = brand;
  const signed = signature ? unsigned(body, values, signature.team) : { body, name: "" };
  const content = signed.body.content.map((node) => blockHtml(node, writer)).join("");
  const logo = signature ? "" : logoHtml(brand);
  const top = logo && `<tr><td style="padding:16px 20px 0">${logo}</td></tr>`;
  const muted = `font-size:12px;line-height:17px;color:${MUTED}`;
  const end = signature
    ? `${signatureHtml(brand, signature, signed.name)}
<tr><td style="padding:12px 20px 24px;${muted}">${escapeHtml(footer)}</td></tr>`
    : `<tr><td style="padding:0 20px 24px"><div style="padding-top:14px;border-top:1px solid #e5e7eb;${muted}">${escapeHtml(footer)}</div></td></tr>`;
  return {
    subject: line,
    text: [
      documentToText(signed.body, values),
      signature && [signed.name, signature.team, signature.url].filter(Boolean).join("\n"),
      footer,
    ]
      .filter((part) => part !== undefined)
      .join("\n\n"),
    html: `<!doctype html><html lang="${escapeHtml(brand.lang ?? "en")}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="format-detection" content="date=no"><title>${escapeHtml(line)}</title></head><body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;font-family:${FONT};color:${INK}">${top}
<tr><td style="padding:${signature ? "20px" : "12px"} 20px 4px;font-size:15px;line-height:24px">${content}</td></tr>
${end}
</table></body></html>`,
  };
}
