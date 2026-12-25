// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { toMessage } from "../src/admin/editor-content";

import { choose, click, editorOf, openConsole, seen, type } from "./console";
import { causeByCode } from "./read";
import { images } from "./setup";

import type { OpenOptions } from "./console";
import type { Editor } from "@tiptap/core";

/** The editor of a new reply of a cause. */
async function openEditor(content: string, options: OpenOptions = {}) {
  const app = await openConsole({
    support: {
      images,
      links: [
        { label: "Your orders", url: "https://shop.example/orders" },
        { label: "Help", url: "https://shop.example/help" },
      ],
    },
    ...options,
  });
  const { id } = await causeByCode(app.qb, "ORD-UNFINISHED");
  act(() => {
    app.go(`/causes/${id}/replies/new`);
  });
  const editor = await editorOf();
  act(() => {
    editor.commands.setContent(content);
    editor.commands.focus("end");
  });
  return { ...app, editor };
}

const types = (editor: Editor) => toMessage(editor.getJSON()).content.map((node) => node.type);

const press = (editor: Editor, key: string, more: KeyboardEventInit = {}) => {
  act(() => {
    fireEvent.keyDown(editor.view.dom, { key, ...more });
  });
};
const write = (editor: Editor, text: string) => {
  act(() => {
    editor.commands.insertContent({ type: "text", text });
  });
};
/** Select the text of the first block. */
const selectFirst = (editor: Editor) => {
  act(() => {
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.child(0).nodeSize - 1 });
  });
};

describe("the editor of a message", () => {
  it("inserts blocks with a slash, from the keyboard", async () => {
    const { editor } = await openEditor("<p></p>");
    write(editor, "/");
    const menu = await screen.findByRole("listbox", { name: "Insert" });
    expect(menu.textContent).toContain("Data of each person");
    write(editor, "title");
    await waitFor(() => {
      expect(screen.getAllByRole("option")).toHaveLength(2);
    });
    press(editor, "ArrowUp");
    await screen.findByRole("option", { name: /^Subheading/, selected: true });
    press(editor, "Enter");
    expect(editor.isActive("heading", { level: 3 })).toBe(true);
    expect(editor.getText()).toBe("");
    act(() => editor.commands.insertContent("# ", { applyInputRules: true }));
    await expect.poll(() => editor.isActive("heading", { level: 2 })).toBe(true);
  });

  it("inserts a button, an image, a line and the data of the person", async () => {
    const { editor } = await openEditor("<p></p>");
    write(editor, "Hi /first");
    fireEvent.mouseMove(await screen.findByRole("option", { name: /First name/ }));
    click("option", /First name/);
    expect(editor.getHTML()).toContain('data-variable="name"');
    write(editor, " /divider");
    await screen.findByRole("option", { name: /^Divider/ });
    click("option", /^Divider/);
    expect(types(editor)).toContain("horizontalRule");
    act(() => {
      editor.commands.focus("end");
    });
    write(editor, "/button");
    await screen.findByRole("option", { name: "Button" });
    click("option", "Button");
    const button = toMessage(editor.getJSON()).content.find((node) => node.type === "button");
    expect(button).toMatchObject({
      attrs: { label: "Continue", href: "https://shop.example/orders" },
    });
    press(editor, "Enter");
    write(editor, "/nothing");
    await seen("No results");
  });

  it("leaves out an image until it is uploaded", async () => {
    const { editor } = await openEditor("<p></p>");
    write(editor, "/image");
    await screen.findByRole("option", { name: "Image" });
    click("option", "Image");
    type("Subject", "Look at this");
    type("Name of the reply", "With an image");
    const input = await screen.findByLabelText<HTMLInputElement>("Choose an image");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "a.txt", { type: "text/plain" })] },
    });
    await seen("Use an image of up to 5 MB");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
    const bytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    fireEvent.change(input, {
      target: { files: [new File([bytes], "a.png", { type: "image/png" })] },
    });
    await waitFor(() => {
      expect(types(editor)).toContain("image");
    });
    expect(JSON.stringify(editor.getJSON())).toContain("https://shop.example/api/support/images/");
  });

  it("changes the style of what is selected", async () => {
    const { editor } = await openEditor("<p>Your order</p><p>is late</p>");
    selectFirst(editor);
    for (const [name, mark] of [
      ["Bold", "bold"],
      ["Italic", "italic"],
      ["Underline", "underline"],
      ["Strikethrough", "strike"],
    ] as const) {
      await screen.findByRole("button", { name });
      act(() => {
        click("button", name);
      });
      expect(editor.isActive(mark)).toBe(true);
    }
    await choose("Kind of text", "Callout");
    expect(types(editor)[0]).toBe("callout");
    selectFirst(editor);
    click("button", "Link");
    type("Address of the link", "shop.example/help");
    click("button", "Set");
    expect(editor.getAttributes("link").href).toBe("https://shop.example/help");
    click("button", "Link");
    type("Address of the link", "help@shop.example");
    click("button", "Set");
    expect(editor.getAttributes("link").href).toBe("mailto:help@shop.example");
    click("button", "Link");
    click("button", "Remove");
    expect(editor.isActive("link")).toBe(false);
  });

  it("chooses what a button opens", async () => {
    const { editor } = await openEditor(
      '<div data-button="https://shop.example/orders">See it</div>',
    );
    act(() => {
      editor.commands.focus(3);
    });
    await choose("What the button opens", "Help");
    expect(editor.getAttributes("button").href).toBe("https://shop.example/help");
    await choose("What the button opens", "Another address", "menuitem");
    type("Address of the link", "https://other.example");
    click("button", "Set");
    expect(editor.getAttributes("button").href).toBe("https://other.example");
    await seen("Opens: https://other.example");
  });

  it("moves blocks with the keyboard", async () => {
    const { editor } = await openEditor("<p>One</p><p>Two</p>");
    press(editor, "ArrowUp", { altKey: true });
    expect(editor.getText({ blockSeparator: " " })).toBe("Two One");
    press(editor, "ArrowUp", { altKey: true });
    press(editor, "ArrowDown", { altKey: true });
    expect(editor.getText({ blockSeparator: " " })).toBe("One Two");
  });
});
