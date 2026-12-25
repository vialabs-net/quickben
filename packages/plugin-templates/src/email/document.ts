import { z } from "zod";

import { imagePattern, linkPattern } from "./message";

/**
 * The messages staff write, as ProseMirror JSON. Only the nodes below are accepted and HTML is
 * never read, so a message can hold nothing that this module does not know how to write.
 */

const variableName = z.string().regex(/^[a-z][\w-]{0,39}$/i);
const linkUrl = z.string().max(2000).regex(linkPattern, "Use a link that starts with https://");
const imageUrl = z
  .string()
  .max(2000)
  .regex(imagePattern, "Use an image address that starts with https://");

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

export interface MessageDocument {
  type: "doc";
  content: Block[];
}

export const messageDocument: z.ZodType<MessageDocument> = z
  .unknown()
  .refine((value) => !tooDeep(value), "The message has too many levels")
  .pipe(z.object({ type: z.literal("doc"), content: z.array(block).min(1).max(500) }));
