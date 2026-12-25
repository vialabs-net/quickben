// @vitest-environment happy-dom
import { missingMessages } from "@quickben/admin/i18n";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

import { emailColor, fillKnown, fillLine } from "../../src/email";
import { emailEditorMessages } from "../../src/email/editor";
import {
  blockPlace,
  canConvert,
  convertBlock,
  duplicateBlock,
  removeBlock,
  textBlocks,
} from "../../src/email/editor/editor-blocks";
import { fromMessage, isUnfinished, toMessage } from "../../src/email/editor/editor-content";
import { Callout, LinkButton } from "../../src/email/editor/editor-nodes";

import type { MessageDocument } from "../../src/email";

describe("the content of the editor", () => {
  const message: MessageDocument = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Hello" }] },
      { type: "button", attrs: { label: "Open", href: "https://shop.example" } },
      { type: "horizontalRule" },
    ],
  };

  it("is the message, with the text of a button as content", () => {
    const json = fromMessage(message);
    expect(json.content?.[1]).toMatchObject({ content: [{ type: "text", text: "Open" }] });
    expect(toMessage(json).content.slice(1)).toEqual(message.content.slice(1));
    expect(toMessage(json).content[0]).toMatchObject({ attrs: { level: 2 } });
  });

  it("leaves out what is not ready or not safe", () => {
    const text = (href: string) => ({
      type: "text",
      text: "x",
      marks: [{ type: "link", attrs: { href } }, { type: "code" }],
    });
    const json = {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "http://shop.example/a.png" } },
        { type: "button", attrs: { href: "javascript:alert(1)" }, content: [text("")] },
        { type: "paragraph", content: [text("javascript:alert(1)"), text("https://a.example")] },
      ],
    };
    expect(isUnfinished(json)).toBe(true);
    expect(toMessage(json).content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "x" },
          {
            type: "text",
            text: "x",
            marks: [{ type: "link", attrs: { href: "https://a.example" } }],
          },
        ],
      },
    ]);
    expect(toMessage({})).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("copies, deletes and converts a block", () => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), Callout, LinkButton],
      content: '<p>One</p><p>Two</p><div data-button="https://a.example">Go</div>',
    });
    const types = () => toMessage(editor.getJSON()).content.map(({ type }) => type);
    const first = { pos: 0 };
    const text = () => editor.getText({ blockSeparator: " " }).trim();
    duplicateBlock(editor, first);
    expect(text()).toBe("One One Two Go");
    removeBlock(editor, first);
    expect(text()).toBe("One Two Go");
    for (const [index, type] of [
      "paragraph",
      "heading",
      "heading",
      "bulletList",
      "orderedList",
      "blockquote",
      "callout",
    ].entries()) {
      const kind = textBlocks[index];
      if (kind) convertBlock(editor, first, kind);
      expect(types()).toEqual([type, "paragraph", "button"]);
    }
    expect(blockPlace(editor, first)).toEqual({ isFirst: true, isLast: false });
    const last = {
      pos: editor.state.doc.content.size - (editor.state.doc.lastChild?.nodeSize ?? 0),
    };
    expect(blockPlace(editor, last)).toEqual({ isFirst: false, isLast: true });
    expect([first, last].map((block) => canConvert(editor, block))).toEqual([true, false]);
    editor.destroy();
  });
});

describe("the data of a message", () => {
  it("has its texts in both languages", () => {
    expect(missingMessages(emailEditorMessages)).toEqual([]);
  });

  it("fills what is known and leaves the rest to see", () => {
    const values = { name: "Ada", order: "" };
    expect(fillKnown("{{name}}, your order {{order}}", values)).toBe("Ada, your order {{order}}");
    expect(fillLine("{{name}}, your order {{order}}", values)).toBe("Ada, your order");
  });

  it("uses the color of the brand when it is one", () => {
    expect(emailColor({ name: "Acme", color: "#0f766e" })).toBe("#0f766e");
    expect(emailColor({ name: "Acme", color: "red;}" })).toMatch(/^#[\da-f]{6}$/);
  });
});
