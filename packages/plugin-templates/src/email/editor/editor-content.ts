/**
 * Messages and the content of the editor. They differ in what the editor needs while someone
 * writes: the text of a button is content, and an image can still be uploading.
 */
import { imagePattern, linkPattern } from "../message";

import type { Block, Inline, List, ListItem, Mark, MessageDocument, Paragraph } from "../document";
import type { JSONContent } from "@tiptap/core";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function fromMessage({ content }: MessageDocument): JSONContent {
  return {
    type: "doc",
    content: content.map((node): JSONContent => {
      if (node.type === "button") {
        const { label, href } = node.attrs;
        return { type: "button", attrs: { href }, content: [{ type: "text", text: label }] };
      }
      if (node.type === "heading") {
        const { content: inline = [], attrs } = node;
        return { type: "heading", attrs: { level: Math.max(2, attrs.level) }, content: inline };
      }
      return node;
    }),
  };
}

const simpleMarks = new Set(["bold", "italic", "underline", "strike"]);

function markOf({ type, attrs }: NonNullable<JSONContent["marks"]>[number]): Mark[] {
  if (type === "link") {
    const href = text(attrs?.href);
    return linkPattern.test(href) ? [{ type, attrs: { href } }] : [];
  }
  return simpleMarks.has(type) ? [{ type } as Mark] : [];
}

function inlineOf(node: JSONContent): Inline[] {
  if (node.type === "hardBreak") return [{ type: "hardBreak" }];
  const marks = (node.marks ?? []).flatMap(markOf);
  const extra = marks.length > 0 ? { marks } : {};
  if (node.type === "variable") {
    return [{ type: "variable", attrs: { name: text(node.attrs?.name) }, ...extra }];
  }
  return node.text ? [{ type: "text", text: node.text, ...extra }] : [];
}

const inlinesOf = (node: JSONContent): Inline[] => (node.content ?? []).flatMap(inlineOf);

const isList = ({ type }: JSONContent) => type === "bulletList" || type === "orderedList";
const isText = ({ type }: JSONContent) => type === "text" || type === "variable";

/** The paragraphs inside a node: a quote or an item of a list holds nothing else. */
function paragraphsOf(node: JSONContent): Paragraph[] {
  const children = node.content ?? [];
  if (children.length === 0 || children.some(isText)) {
    return [{ type: "paragraph", content: inlinesOf(node) }];
  }
  return children.flatMap(paragraphsOf);
}

const listOf = (node: JSONContent): List => ({
  type: node.type === "orderedList" ? "orderedList" : "bulletList",
  content: (node.content ?? []).map((item): ListItem => ({
    type: "listItem",
    content: (item.content ?? []).flatMap((child): ListItem["content"] =>
      isList(child) ? [listOf(child)] : paragraphsOf(child),
    ),
  })),
});

function blockOf(node: JSONContent): Block[] {
  const { type, attrs = {} } = node;
  if (isList(node)) return [listOf(node)];
  switch (type) {
    case "heading":
      return [{ type, attrs: { level: attrs.level === 3 ? 3 : 2 }, content: inlinesOf(node) }];
    case "blockquote":
      return [{ type, content: paragraphsOf(node) }];
    case "callout":
      return [{ type, content: inlinesOf(node) }];
    case "horizontalRule":
      return [{ type }];
    case "image": {
      const src = text(attrs.src);
      return imagePattern.test(src) ? [{ type, attrs: { src, alt: text(attrs.alt) } }] : [];
    }
    case "button": {
      const label = (node.content ?? [])
        .map((child) => child.text ?? "")
        .join("")
        .trim();
      const href = text(attrs.href);
      return label && linkPattern.test(href)
        ? [{ type, attrs: { label: label.slice(0, 80), href } }]
        : [];
    }
    default:
      return paragraphsOf(node);
  }
}

/** What will be sent: without the images and buttons that are not ready. */
export function toMessage({ content = [] }: JSONContent): MessageDocument {
  const blocks = content.flatMap(blockOf);
  return { type: "doc", content: blocks.length > 0 ? blocks : [{ type: "paragraph" }] };
}

/** Whether something in the editor would be left out, e.g. a button that opens nothing. */
export const isUnfinished = ({ content = [] }: JSONContent): boolean =>
  content.some((node) => blockOf(node).length === 0);
