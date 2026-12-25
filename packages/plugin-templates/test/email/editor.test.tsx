// @vitest-environment happy-dom
import { AdminI18nProvider, englishI18n } from "@quickben/admin/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { textToDocument } from "../../src/email";
import { EmailEditorContext, Sheet } from "../../src/email/editor";

import type { MessageDocument } from "../../src/email";
import type { Editor } from "@tiptap/core";

const upload = vi.fn<(file: File) => Promise<string | null>>(() => Promise.resolve(null));
let sent: { body?: MessageDocument; unfinished?: boolean } = {};

beforeEach(() => {
  sent = {};
  HTMLElement.prototype.showPopover = function showPopover() {
    this.dataset.open = "true";
  };
  HTMLElement.prototype.hidePopover = function hidePopover() {
    delete this.dataset.open;
  };
});
afterEach(cleanup);

async function openEditor(content: string) {
  render(
    <AdminI18nProvider value={englishI18n.data}>
      <EmailEditorContext
        value={{
          variables: [{ key: "name", label: "First name" }],
          links: [
            { label: "Your orders", url: "https://shop.example/orders" },
            { label: "Sign in", url: "{{link}}" },
          ],
          brand: { name: "Acme", color: "#0f766e" },
          upload,
        }}
      >
        <Sheet
          written={{ subject: "", body: textToDocument("") }}
          version={0}
          values={null}
          onChange={({ body }, unfinished) => {
            sent = { ...sent, ...(body && { body }), unfinished };
          }}
        />
      </EmailEditorContext>
    </AdminI18nProvider>,
  );
  const box = await screen.findByRole("textbox", { name: "Message" }, { timeout: 5000 });
  const { editor } = box as HTMLElement & { editor: Editor };
  act(() => {
    editor.commands.setContent(content);
    editor.commands.focus("end");
  });
  return { editor };
}

const click = (role: string, name: string | RegExp) => {
  const [element] = screen.getAllByRole(role, { name });
  if (element) fireEvent.click(element);
};
async function choose(button: string, option: string, role = "menuitemradio") {
  await screen.findAllByRole("button", { name: button });
  click("button", button);
  await screen.findAllByRole(role, { name: option });
  click(role, option);
}
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const seen = (text: string) => screen.findByText(text);

const blocks = (editor: Editor) => editor.getJSON().content;
const types = (editor: Editor) => blocks(editor).map((node) => node.type);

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
    const button = blocks(editor).find((node) => node.type === "button");
    expect(button).toMatchObject({
      attrs: { href: "https://shop.example/orders" },
      content: [{ text: "Continue" }],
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
    const input = await screen.findByLabelText<HTMLInputElement>("Choose an image");
    const files = [new File(["x"], "a.png", { type: "image/png" })];
    fireEvent.change(input, { target: { files } });
    await waitFor(() => {
      expect(upload).toHaveBeenCalledTimes(1);
    });
    expect(sent.unfinished).toBe(true);
    upload.mockResolvedValueOnce("https://shop.example/a.png");
    fireEvent.change(input, { target: { files } });
    await waitFor(() => {
      expect(sent).toMatchObject({
        body: { content: [{ type: "image", attrs: { src: "https://shop.example/a.png" } }] },
        unfinished: false,
      });
    });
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
    await choose("What the button opens", "Sign in");
    expect(editor.getAttributes("button").href).toBe("{{link}}");
    expect(sent.unfinished).toBe(false);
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
