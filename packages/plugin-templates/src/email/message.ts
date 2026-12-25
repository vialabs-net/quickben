/** Reads and writes messages without validating them, so the screens can use it too. */
import type { Block, Inline, List, MessageDocument } from "./document";

/** An address, or the variable that has it: `{{name}}`. */
export const linkPattern = /^(?:(?:https?:\/\/|mailto:|tel:)\S+|\{\{[a-z][\w-]{0,39}\}\})$/i;
export const imagePattern = /^https:\/\/\S+$/i;

export type VariableValues = Readonly<Record<string, string>>;

const read = (values: VariableValues, name: string): string | undefined =>
  Object.hasOwn(values, name) ? values[name] : undefined;

const TOKEN = /\{\{\s*([a-z][\w-]{0,39})\s*\}\}/i;

/** `text` cut at its variables. */
function inlineOf(text: string): Inline[] {
  // split() with a capture group alternates text and variable names.
  return text.split(TOKEN).flatMap((part, index): Inline[] => {
    if (index % 2 === 1) return [{ type: "variable", attrs: { name: part } }];
    return part === "" ? [] : [{ type: "text", text: part }];
  });
}

/**
 * Text as a message: a blank line starts a paragraph and `{{name}}` is a variable. A list takes
 * other blocks between its texts.
 */
export function textToDocument(text: string | readonly (string | Block)[]): MessageDocument {
  if (typeof text !== "string") {
    const content = text.flatMap((part) =>
      typeof part === "string" ? textToDocument(part).content : [part],
    );
    return { type: "doc", content };
  }
  const paragraphs = text
    .replaceAll("\r\n", "\n")
    .trim()
    .split(/\n{2,}/);
  return {
    type: "doc",
    content: paragraphs.map((lines) => ({
      type: "paragraph",
      content: lines
        .split("\n")
        .flatMap((line, index): Inline[] => [
          ...(index > 0 ? [{ type: "hardBreak" } as const] : []),
          ...inlineOf(line),
        ]),
    })),
  };
}

/**
 * Put the values in place of the variables. One without a value takes the space before it with
 * it: "Hi {{name}}," becomes "Hi,".
 */
export function fillInline(
  content: readonly Inline[] | undefined,
  values: VariableValues,
): Inline[] {
  const filled: Inline[] = [];
  for (const node of content ?? []) {
    if (node.type !== "variable") {
      filled.push(node);
      continue;
    }
    const value = read(values, node.attrs.name);
    if (value) {
      filled.push({ type: "text", text: value, marks: node.marks });
      continue;
    }
    const last = filled.pop();
    if (last?.type !== "text") {
      if (last) filled.push(last);
      continue;
    }
    const text = last.text.trimEnd();
    if (text) filled.push({ ...last, text });
  }
  return filled;
}

/** The variables that have a value, in place. The others stay as `{{name}}`. */
export const fillKnown = (line: string, values: VariableValues): string =>
  inlineOf(line)
    .map((node) => {
      if (node.type === "text") return node.text;
      if (node.type !== "variable") return "";
      const value = read(values, node.attrs.name) ?? "";
      return value === "" ? `{{${node.attrs.name}}}` : value;
    })
    .join("");

export const fillLine = (line: string, values: VariableValues): string =>
  fillInline(inlineOf(line), values)
    .map((node) => (node.type === "text" ? node.text : ""))
    .join("")
    .replaceAll(/\s+/g, " ")
    .trim();

function inlineText(node: Inline): string {
  if (node.type === "hardBreak") return "\n";
  if (node.type === "variable") return `{{${node.attrs.name}}}`;
  const link = node.marks?.find((entry) => entry.type === "link")?.attrs.href;
  return link && link !== node.text && !link.endsWith(`:${node.text}`)
    ? `${node.text} (${link})`
    : node.text;
}

type Fill = (content: readonly Inline[] | undefined) => readonly Inline[];

function listText({ type, content }: List, fill: Fill, indent: string): string {
  return content
    .map((item, index) => {
      const bullet = type === "orderedList" ? `${String(index + 1)}.` : "-";
      const parts = item.content.map((child) =>
        child.type === "paragraph"
          ? fill(child.content).map(inlineText).join("")
          : ["\n", listText(child, fill, `${indent}  `)].join(""),
      );
      return `${indent}${bullet} ${parts.join("")}`;
    })
    .join("\n");
}

function blockText(node: Block, fill: Fill): string {
  switch (node.type) {
    case "bulletList":
    case "orderedList":
      return listText(node, fill, "");
    case "blockquote":
      return node.content
        .map((child) => `> ${fill(child.content).map(inlineText).join("")}`)
        .join("\n");
    case "horizontalRule":
      return "---";
    case "image":
      return node.attrs.alt ?? "";
    case "button":
      return `${node.attrs.label}: ${node.attrs.href}`;
    default:
      return fill(node.content).map(inlineText).join("");
  }
}

/** The message as plain text. Without `values`, variables stay as `{{name}}`. */
export function documentToText(document: MessageDocument, values?: VariableValues): string {
  const fill: Fill = (content) => (values ? fillInline(content, values) : (content ?? []));
  return document.content
    .map((node) => blockText(node, fill))
    .filter((text) => text.trim() !== "")
    .join("\n\n");
}

export const isEmptyDocument = (document: MessageDocument): boolean =>
  document.content.every(
    (node) =>
      node.type === "horizontalRule" ||
      (node.type !== "image" && documentToText({ type: "doc", content: [node] }) === ""),
  );

interface AnyNode {
  readonly type: string;
  readonly attrs?: object;
  readonly content?: readonly AnyNode[];
}

const namesIn = ({ type, attrs, content = [] }: AnyNode): string[] =>
  type === "variable" && attrs && "name" in attrs ? [String(attrs.name)] : content.flatMap(namesIn);

/** The variable that has the address of a link, or `undefined`. */
export const linkVariable = (href: string): string | undefined =>
  /^\{\{([\w-]+)\}\}$/.exec(href)?.[1];

/** The message with the values in place of the addresses that are a variable. */
export const fillLinks = (document: MessageDocument, values: VariableValues): MessageDocument =>
  JSON.parse(JSON.stringify(document), (key, value: unknown) =>
    key === "href" && typeof value === "string"
      ? (read(values, linkVariable(value) ?? "") ?? value)
      : value,
  ) as MessageDocument;

/** The variables that are the address of a link or a button. */
export function linkVariablesOf(document: MessageDocument): string[] {
  const names = new Set<string>();
  JSON.stringify(document, (key, value: unknown) => {
    const name = key === "href" && typeof value === "string" ? linkVariable(value) : undefined;
    if (name) names.add(name);
    return value;
  });
  return [...names];
}

/** Whether a variable is typed by hand or broken: it would arrive as `{{name}}`. */
export const hasLooseVariable = (subject: string, { content }: MessageDocument): boolean =>
  JSON.stringify([...inlineOf(subject), ...content]).includes("{{");

export const variablesOf = (subject: string, { content }: MessageDocument): string[] => [
  ...new Set([...inlineOf(subject), ...content].flatMap(namesIn)),
];
