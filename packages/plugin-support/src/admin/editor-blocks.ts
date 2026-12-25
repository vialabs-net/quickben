/** What the menus of the editor insert, and what they do to a block. */
import { TextSelection } from "@tiptap/pm/state";
import {
  Bookmark,
  FileText,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListOrdered,
  Minus,
  MousePointerClick,
  Pilcrow,
  Quote,
  TextCursorInput,
  type LucideIcon,
} from "lucide-react";

import { plainText } from "./search";

import type { SavedReplyInfo } from "../schemas";
import type { SupportMessageKey } from "./messages";
import type { ChainedCommands, Editor, JSONContent, Range } from "@tiptap/core";

export interface BlockKind {
  readonly id: string;
  readonly label: SupportMessageKey;
  readonly icon: LucideIcon;
  /** What to type at the start of a line to get it. */
  readonly shortcut?: string;
  /** Other words people look for. */
  readonly words: SupportMessageKey;
  readonly isActive: (editor: Editor) => boolean;
  readonly apply: (chain: ChainedCommands) => ChainedCommands;
}

const isPlain = (editor: Editor) =>
  editor.isActive("paragraph") &&
  !["bulletList", "orderedList", "blockquote"].some((name) => editor.isActive(name));

const plain = (chain: ChainedCommands) => chain.clearNodes();

/** The kinds a block of text can be. */
export const textBlocks: readonly BlockKind[] = [
  {
    id: "text",
    label: "block.text",
    icon: Pilcrow,
    words: "block.text.words",
    isActive: isPlain,
    apply: plain,
  },
  {
    id: "heading",
    label: "block.heading",
    icon: Heading2,
    shortcut: "#",
    words: "block.heading.words",
    isActive: (editor) => editor.isActive("heading", { level: 2 }),
    apply: (chain) => plain(chain).setHeading({ level: 2 }),
  },
  {
    id: "subheading",
    label: "block.subheading",
    icon: Heading3,
    shortcut: "##",
    words: "block.subheading.words",
    isActive: (editor) => editor.isActive("heading", { level: 3 }),
    apply: (chain) => plain(chain).setHeading({ level: 3 }),
  },
  {
    id: "bullets",
    label: "block.bullets",
    icon: List,
    shortcut: "-",
    words: "block.bullets.words",
    isActive: (editor) => editor.isActive("bulletList"),
    apply: (chain) => plain(chain).toggleBulletList(),
  },
  {
    id: "numbers",
    label: "block.numbers",
    icon: ListOrdered,
    shortcut: "1.",
    words: "block.numbers.words",
    isActive: (editor) => editor.isActive("orderedList"),
    apply: (chain) => plain(chain).toggleOrderedList(),
  },
  {
    id: "quote",
    label: "block.quote",
    icon: Quote,
    shortcut: ">",
    words: "block.quote.words",
    isActive: (editor) => editor.isActive("blockquote"),
    apply: (chain) => plain(chain).setBlockquote(),
  },
  {
    id: "callout",
    label: "block.callout",
    icon: Bookmark,
    words: "block.callout.words",
    isActive: (editor) => editor.isActive("callout"),
    apply: (chain) => plain(chain).setNode("callout"),
  },
];

/** The parts of the menu, in order. */
export const insertionGroups = ["insert", "data", "text", "replies"] as const;

export interface Insertion {
  readonly id: string;
  readonly group: (typeof insertionGroups)[number];
  readonly label: string;
  readonly icon: LucideIcon;
  readonly shortcut?: string;
  /** Shown at the right, e.g. the value of a variable. */
  readonly note?: string;
  readonly words: string;
  readonly insert: (editor: Editor, range: Range) => void;
}

export interface InsertionOptions {
  readonly t: (key: SupportMessageKey) => string;
  readonly variables: readonly { readonly name: string; label: string; value: string }[];
  readonly images: boolean;
  /** Where a new button leads. */
  readonly href: string;
  readonly replies: readonly SavedReplyInfo[];
  readonly onReply: (reply: SavedReplyInfo) => void;
}

const at = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

const isEmptyBlock = (editor: Editor) => {
  const { $from } = editor.state.selection;
  return $from.depth === 1 && $from.parent.content.size === 0;
};

/** Put a block in the place of an empty paragraph, or after the block of the cursor. */
function insertBlock(editor: Editor, range: Range, content: JSONContent) {
  at(editor, range).run();
  const { $from } = editor.state.selection;
  const [from, to] = [$from.before(1), $from.after(1)];
  editor
    .chain()
    .insertContentAt(isEmptyBlock(editor) ? { from, to } : to, content)
    .run();
}

export function insertionsOf({
  t,
  variables,
  images,
  href,
  replies,
  onReply,
}: InsertionOptions): Insertion[] {
  const blocks = textBlocks.map(({ id, label, icon, shortcut, words, apply }): Insertion => ({
    id,
    group: id === "callout" ? "insert" : "text",
    label: t(label),
    icon,
    ...(shortcut === undefined ? {} : { shortcut }),
    words: t(words),
    insert: (editor, range) => {
      apply(at(editor, range)).run();
    },
  }));
  return [
    {
      id: "button",
      group: "insert",
      label: t("block.button"),
      icon: MousePointerClick,
      words: t("block.button.words"),
      insert: (editor, range) => {
        const text = t("block.button.example");
        insertBlock(editor, range, {
          type: "button",
          attrs: { href },
          content: [{ type: "text", text }],
        });
      },
    },
    ...(images
      ? [
          {
            id: "image",
            group: "insert",
            label: t("block.image"),
            icon: ImagePlus,
            words: t("block.image.words"),
            insert: (editor, range) => {
              insertBlock(editor, range, { type: "image" });
            },
          } satisfies Insertion,
        ]
      : []),
    ...blocks.filter(({ group }) => group === "insert"),
    {
      id: "divider",
      group: "insert",
      label: t("block.divider"),
      icon: Minus,
      shortcut: "---",
      words: t("block.divider.words"),
      insert: (editor, range) => {
        at(editor, range).setHorizontalRule().run();
      },
    },
    ...variables.map(({ name, label, value }): Insertion => ({
      id: `variable:${name}`,
      group: "data",
      label,
      icon: TextCursorInput,
      note: value,
      words: `${name} ${value}`,
      insert: (editor, range) => {
        at(editor, range).insertContent({ type: "variable", attrs: { name } }).run();
      },
    })),
    ...blocks.filter(({ group }) => group === "text"),
    ...replies.map((reply): Insertion => ({
      id: `reply:${reply.id}`,
      group: "replies",
      label: reply.name,
      icon: FileText,
      words: reply.subject,
      insert: () => {
        onReply(reply);
      },
    })),
  ];
}

/** By the start of any word. The ones that match by name go first. */
export function searchInsertions(insertions: readonly Insertion[], query: string): Insertion[] {
  const search = plainText(query);
  const matches = (text: string) => ` ${plainText(text)}`.includes(` ${search}`);
  const found = insertions.filter(({ label, words }) => matches(`${label} ${words}`));
  return found.toSorted((a, b) => Number(matches(b.label)) - Number(matches(a.label)));
}

/** A block at the first level of the message, by its position. */
export interface BlockRef {
  readonly pos: number;
}

const blockAt = (editor: Editor, { pos }: BlockRef) => {
  const node = editor.state.doc.nodeAt(pos);
  const index = editor.state.doc.resolve(pos).index(0);
  return node && { node, index };
};

export const blockPlace = (editor: Editor, block: BlockRef) => {
  const index = blockAt(editor, block)?.index ?? 0;
  return { isFirst: index === 0, isLast: index === editor.state.doc.childCount - 1 };
};

/** The block with the cursor. */
export const currentBlock = ({ state }: Editor): BlockRef => {
  const { $from } = state.selection;
  return { pos: $from.depth > 0 ? $from.before(1) : $from.pos };
};

/** Move a block over the one before or after it. The cursor goes with it. */
export function moveBlock(editor: Editor, block: BlockRef, step: 1 | -1): boolean {
  const found = blockAt(editor, block);
  if (!found) return false;
  const { doc, selection } = editor.state;
  const { node, index } = found;
  if (index + step < 0 || index + step >= doc.childCount) return false;
  const other = doc.child(index + step);
  const target = step === 1 ? block.pos + other.nodeSize : block.pos - other.nodeSize;
  const cursor = Math.max(1, selection.from - block.pos);
  return editor
    .chain()
    .command(({ tr }) => {
      tr.delete(block.pos, block.pos + node.nodeSize).insert(target, node);
      return true;
    })
    .setTextSelection(target + Math.min(cursor, node.nodeSize - 1))
    .scrollIntoView()
    .run();
}

export function duplicateBlock(editor: Editor, block: BlockRef): boolean {
  const node = blockAt(editor, block)?.node;
  if (!node) return false;
  return editor
    .chain()
    .insertContentAt(block.pos + node.nodeSize, node.toJSON() as JSONContent)
    .focus()
    .run();
}

export function removeBlock(editor: Editor, block: BlockRef): boolean {
  const node = blockAt(editor, block)?.node;
  if (!node) return false;
  return editor
    .chain()
    .deleteRange({ from: block.pos, to: block.pos + node.nodeSize })
    .focus()
    .run();
}

/** Whether a block can become another kind. */
export const canConvert = (editor: Editor, block: BlockRef): boolean =>
  !["image", "button", "horizontalRule"].includes(blockAt(editor, block)?.node.type.name ?? "");

export function convertBlock(editor: Editor, block: BlockRef, kind: BlockKind): void {
  const node = blockAt(editor, block)?.node;
  if (!node) return;
  const { doc } = editor.state;
  const [start, end] = [block.pos + 1, block.pos + 1 + node.content.size];
  const chain = editor
    .chain()
    .focus()
    .command(({ tr }) => {
      tr.setSelection(TextSelection.between(doc.resolve(start), doc.resolve(end)));
      return true;
    });
  kind.apply(chain).run();
}
