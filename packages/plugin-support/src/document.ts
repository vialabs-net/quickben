import { z } from "zod";

/**
 * The messages staff write, as ProseMirror JSON. Only the nodes below are accepted and HTML is
 * never read, so a message can hold nothing that this module does not know how to write.
 */

const variableName = z.string().regex(/^[a-z][\w-]{0,39}$/i);
const linkUrl = z
  .string()
  .max(2000)
  .regex(/^(?:https?:\/\/|mailto:|tel:)\S+$/i, "Use a link that starts with https://");
const imageUrl = z
  .string()
  .max(2000)
  .regex(/^https:\/\/\S+$/i, "Use an image address that starts with https://");

const mark = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bold") }),
  z.object({ type: z.literal("italic") }),
  z.object({ type: z.literal("underline") }),
  z.object({ type: z.literal("strike") }),
  z.object({ type: z.literal("link"), attrs: z.object({ href: linkUrl }) }),
]);
const marks = z.array(mark).max(5).optional();

const inline = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().min(1).max(20_000), marks }),
  z.object({ type: z.literal("variable"), attrs: z.object({ name: variableName }), marks }),
  z.object({ type: z.literal("hardBreak") }),
]);
const inlines = z.array(inline).max(1000).optional();

const paragraph = z.object({ type: z.literal("paragraph"), content: inlines });

export type Mark = z.infer<typeof mark>;
export type Inline = z.infer<typeof inline>;
export interface Paragraph {
  type: "paragraph";
  content?: Inline[];
}
export interface ListItem {
  type: "listItem";
  content: (Paragraph | List)[];
}
export interface List {
  type: "bulletList" | "orderedList";
  content: ListItem[];
}

const list: z.ZodType<List> = z.lazy(() =>
  z.object({
    type: z.enum(["bulletList", "orderedList"]),
    content: z
      .array(
        z.object({
          type: z.literal("listItem"),
          content: z
            .array(z.union([paragraph, list]))
            .min(1)
            .max(100),
        }),
      )
      .min(1)
      .max(200),
  }),
);

const block = z.union([
  paragraph,
  z.object({
    type: z.literal("heading"),
    attrs: z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
    content: inlines,
  }),
  list,
  z.object({ type: z.literal("blockquote"), content: z.array(paragraph).min(1).max(100) }),
  z.object({ type: z.literal("callout"), content: inlines }),
  z.object({ type: z.literal("horizontalRule") }),
  z.object({
    type: z.literal("image"),
    attrs: z.object({ src: imageUrl, alt: z.string().max(300).nullish() }),
  }),
  z.object({
    type: z.literal("button"),
    attrs: z.object({ label: z.string().trim().min(1).max(80), href: linkUrl }),
  }),
]);
export type Block = z.infer<typeof block>;

const MAX_DEPTH = 24;

/** Whether `value` nests more than {@link MAX_DEPTH} levels. Checked before the recursive schema. */
function tooDeep(value: unknown): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; depth <= MAX_DEPTH; depth += 1) {
    level = level.flatMap((entry): unknown[] =>
      typeof entry === "object" && entry !== null ? Object.values(entry) : [],
    );
    if (level.length === 0) return false;
  }
  return true;
}

export const messageDocument = z
  .unknown()
  .refine((value) => !tooDeep(value), "The message has too many levels")
  .pipe(z.object({ type: z.literal("doc"), content: z.array(block).min(1).max(500) }));

export type MessageDocument = z.infer<typeof messageDocument>;

/** Values of the variables of a message, by name. */
export type VariableValues = Readonly<Record<string, string>>;

const TOKEN = /\{\{\s*([a-z][\w-]{0,39})\s*\}\}/i;

/** `text` cut at its variables. */
function inlineOf(text: string): Inline[] {
  // split() with a capture group alternates text and variable names.
  return text.split(TOKEN).flatMap((part, index): Inline[] => {
    if (index % 2 === 1) return [{ type: "variable", attrs: { name: part } }];
    return part === "" ? [] : [{ type: "text", text: part }];
  });
}

/** Plain text as a message: a blank line starts a paragraph and `{{name}}` is a variable. */
export function textToDocument(text: string): MessageDocument {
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
    const value = values[node.attrs.name];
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

/** The variables of one line of text, such as a subject, with their values. */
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

/** Whether there is nothing to send. */
export const isEmptyDocument = (document: MessageDocument): boolean =>
  document.content.every(
    (node) =>
      node.type === "horizontalRule" ||
      (node.type !== "image" && documentToText({ type: "doc", content: [node] }) === ""),
  );
