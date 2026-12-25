"use client";

/** The blocks of a message that Tiptap does not have. `editor-content.ts` reads their JSON. */
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import { createContext, use, useState } from "react";

import { EmailEditorContext, useEmailText as useText } from "./context";
import { classes, line } from "./parts";

import type { VariableValues } from "../message";
import type { ReactNodeViewProps } from "@tiptap/react";

export const ValuesContext = createContext<VariableValues | null>(null);

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

function VariableView({ node, selected }: Readonly<ReactNodeViewProps>) {
  const { i18n, t } = useText();
  const { variables } = use(EmailEditorContext);
  const values = use(ValuesContext);
  const name = textOf(node.attrs.name);
  const label = i18n.text(variables.find(({ key }) => key === name)?.label) || name;
  const value = values?.[name];
  const isMissing = values !== null && value === undefined;
  return (
    <NodeViewWrapper
      as="span"
      className={classes("qbs-variable", selected && "qbs-selected")}
      data-missing={isMissing || undefined}
      title={isMissing ? t("editor.missing", { name: label }) : label}
    >
      {(value ?? "") || label}
    </NodeViewWrapper>
  );
}

export const Variable = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  marks: "_",
  addAttributes: () => ({ name: { default: "" } }),
  parseHTML: () => [
    { tag: "span[data-variable]", getAttrs: (element) => ({ name: element.dataset.variable }) },
  ],
  renderHTML: ({ node }) => ["span", { "data-variable": textOf(node.attrs.name) }],
  renderText: ({ node }) => `{{${textOf(node.attrs.name)}}}`,
  addNodeView: () => ReactNodeViewRenderer(VariableView, { as: "span" }),
});

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "inline*",
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-callout": "", class: "qbs-callout" }),
    0,
  ],
});

export const LinkButton = Node.create({
  name: "button",
  group: "block",
  content: "text*",
  marks: "",
  defining: true,
  addAttributes: () => ({ href: { default: "" } }),
  parseHTML: () => [
    { tag: "div[data-button]", getAttrs: (element) => ({ href: element.dataset.button }) },
  ],
  renderHTML: ({ node }) => [
    "div",
    { "data-button": textOf(node.attrs.href), class: "qbs-link-button" },
    ["span", 0],
  ],
  addKeyboardShortcuts() {
    return {
      Enter: () =>
        this.editor.isActive(this.name) &&
        this.editor
          .chain()
          .insertContentAt(this.editor.state.selection.$to.after(), { type: "paragraph" })
          .focus()
          .run(),
    };
  },
});

export function ImageInput({
  onUpload,
  children,
}: Readonly<{ onUpload: (src: string, name: string) => void; children: string }>) {
  const { upload } = use(EmailEditorContext);
  const [isBusy, setBusy] = useState(false);
  return (
    <label className="qbs-image-input" aria-busy={isBusy}>
      <ImagePlus {...line(16)} />
      <span>{children}</span>
      <input
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="qbs-hidden"
        disabled={isBusy}
        onChange={(event) => {
          const [file] = event.currentTarget.files ?? [];
          if (!file || !upload) return;
          setBusy(true);
          void upload(file)
            .then((src) => {
              if (src) onUpload(src, file.name);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </label>
  );
}

function ImageView({ node, updateAttributes, selected }: Readonly<ReactNodeViewProps>) {
  const { t } = useText();
  const src = textOf(node.attrs.src);
  return (
    <NodeViewWrapper className={classes("qbs-image", selected && "qbs-selected")} data-drag-handle>
      {src ? (
        <img src={src} alt={textOf(node.attrs.alt)} />
      ) : (
        <ImageInput
          onUpload={(uploaded) => {
            updateAttributes({ src: uploaded });
          }}
        >
          {t("editor.chooseImage")}
        </ImageInput>
      )}
    </NodeViewWrapper>
  );
}

export const Picture = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ src: { default: "" }, alt: { default: "" } }),
  parseHTML: () => [{ tag: 'img[src^="https://"]' }],
  renderHTML: ({ HTMLAttributes }) => ["img", HTMLAttributes],
  addNodeView: () => ReactNodeViewRenderer(ImageView),
});
