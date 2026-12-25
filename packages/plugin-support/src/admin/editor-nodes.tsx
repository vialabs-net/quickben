"use client";

/** The blocks of a message that Tiptap does not have. `editor-content.ts` reads their JSON. */
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import { createContext, use } from "react";

import { useAction } from "./action";
import { request } from "./api";
import { useOptions, useSupport, useText } from "./context";
import { line } from "./icons";
import { classes } from "./parts";

import type { VariableValues } from "../message";
import type { ReactNodeViewProps } from "@tiptap/react";

/** The data of the person, or `null` while writing for anyone. */
export const ValuesContext = createContext<VariableValues | null>(null);

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

function VariableView({ node, selected }: Readonly<ReactNodeViewProps>) {
  const { i18n, t } = useText();
  const { variables } = useOptions();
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

const MAX_MB = 5;

/** Ask for an image and upload it. Gives its address. */
export function useImageUpload() {
  const { api, notify } = useSupport();
  const { t } = useText();
  const { run, isBusy } = useAction();
  const upload = async (file: File): Promise<string | null> => {
    if (!file.type.startsWith("image/") || file.size > MAX_MB * 1024 * 1024) {
      notify({ text: t("editor.imageLimit", { size: MAX_MB }), tone: "bad" });
      return null;
    }
    const saved = await run(() => request<{ url: string }>(api, "POST", "/support/images", file));
    return saved?.url ?? null;
  };
  return { upload, isBusy };
}

export function ImageInput({
  onUpload,
  children,
}: Readonly<{ onUpload: (src: string, name: string) => void; children: string }>) {
  const { upload, isBusy } = useImageUpload();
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
          if (!file) return;
          void upload(file).then((src) => {
            if (src) onUpload(src, file.name);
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
