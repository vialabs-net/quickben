"use client";

/** The editor of a message. Loaded on demand: it brings Tiptap. */
import { Extension, textblockTypeInputRule } from "@tiptap/core";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import { Placeholder } from "@tiptap/extensions";
import { NodeSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { StarterKit } from "@tiptap/starter-kit";
import { Suggestion } from "@tiptap/suggestion";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronDown,
  Copy,
  GripVertical,
  Italic,
  Link2,
  SquareArrowOutUpRight,
  Strikethrough,
  Trash2,
  Underline,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { linkPattern } from "../message";

import { useOptions, useText } from "./context";
import {
  blockPlace,
  canConvert,
  convertBlock,
  currentBlock,
  duplicateBlock,
  insertionGroups,
  insertionsOf,
  moveBlock,
  removeBlock,
  searchInsertions,
  textBlocks,
} from "./editor-blocks";
import { fromMessage, isUnfinished, toMessage } from "./editor-content";
import { Callout, ImageInput, LinkButton, Picture, ValuesContext, Variable } from "./editor-nodes";
import { line } from "./icons";
import { Menu, MenuItem, place } from "./menu";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { SavedReplyInfo } from "../schemas";
import type { BlockRef, Insertion } from "./editor-blocks";
import type { Editor, Range } from "@tiptap/core";
import type { SuggestionProps } from "@tiptap/suggestion";
import type { CSSProperties, SyntheticEvent } from "react";

export interface MessageEditorProps {
  /** The message to start from. Change `key` to start again. */
  readonly initial: MessageDocument;
  /** The data of the person, or `null` when the message is for anyone. */
  readonly values: VariableValues | null;
  readonly label: string;
  /** `unfinished` when it has a button or an image that is not ready. */
  readonly onChange: (message: MessageDocument, unfinished: boolean) => void;
  readonly onSend: (() => void) | undefined;
  /** The ones of the cause, offered by `/`. */
  readonly replies: readonly SavedReplyInfo[];
  readonly onReply: (reply: SavedReplyInfo) => void;
}

const SLASH_ROOM = "[data-active=true]";

interface Slash {
  readonly items: readonly Insertion[];
  readonly index: number;
  readonly props: SuggestionProps<Insertion, Insertion>;
}

/** What `/` offers, next to the cursor. */
function SlashMenu({
  slash,
  isGeneral,
  onPoint,
}: Readonly<{ slash: Slash; isGeneral: boolean; onPoint: (index: number) => void }>) {
  const { t } = useText();
  const panel = useRef<HTMLDivElement>(null);
  const { items, index, props } = slash;
  useEffect(() => {
    const element = panel.current;
    const box = props.clientRect?.();
    if (!element || !box) return;
    if (!element.matches(":popover-open")) element.showPopover();
    place(element, box);
  }, [props]);
  useEffect(() => {
    panel.current?.querySelector(SLASH_ROOM)?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <div
      ref={panel}
      popover="manual"
      role="listbox"
      tabIndex={-1}
      aria-label={t("editor.insert")}
      className="qbs-menu qbs-slash"
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      {insertionGroups.map((group) => {
        const own = items.filter((item) => item.group === group);
        const isEach = group === "data" && isGeneral;
        const name = t(isEach ? "editor.group.each" : `editor.group.${group}`);
        return (
          own.length > 0 && (
            <div key={group} role="group" aria-label={name}>
              <h3>{name}</h3>
              {own.map((item) => {
                const position = items.indexOf(item);
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={position === index}
                    data-active={position === index}
                    className="qbs-item"
                    onClick={() => {
                      props.command(item);
                    }}
                    onMouseMove={() => {
                      if (position !== index) onPoint(position);
                    }}
                  >
                    <span className="qbs-insert-icon">
                      <Icon {...line(16)} />
                    </span>
                    <span className="qbs-cut">{item.label}</span>
                    <span className="qbs-end qbs-cut">{item.note}</span>
                    {item.shortcut && <kbd>{item.shortcut}</kbd>}
                  </button>
                );
              })}
            </div>
          )
        );
      })}
      {items.length === 0 && <p className="qbs-menu-none">{t("editor.noMatch")}</p>}
    </div>
  );
}

const marks = [
  { name: "bold", icon: Bold, label: "editor.bold" },
  { name: "italic", icon: Italic, label: "editor.italic" },
  { name: "underline", icon: Underline, label: "editor.underline" },
  { name: "strike", icon: Strikethrough, label: "editor.strike" },
] as const satisfies readonly { name: string; icon: LucideIcon; label: string }[];

const linkOf = (value: string): string => {
  const href = value.trim();
  if (href === "" || linkPattern.test(href)) return href;
  return /^[^\s@]+@[^\s@]+$/.test(href) ? `mailto:${href}` : `https://${href}`;
};

const focusOnMount = (element: HTMLElement | null) => {
  element?.focus();
};

/** The address of a link, in the bar of the editor. */
function AddressForm({
  value,
  onSave,
  onRemove,
}: Readonly<{ value: string; onSave: (href: string) => void; onRemove?: () => void }>) {
  const { t } = useText();
  const [href, setHref] = useState(value);
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const clean = linkOf(href);
    if (linkPattern.test(clean)) onSave(clean);
  };
  return (
    <form className="qbs-address" onSubmit={submit}>
      <input
        ref={focusOnMount}
        value={href}
        placeholder={t("editor.addressExample")}
        aria-label={t("editor.address")}
        onChange={(event) => {
          setHref(event.currentTarget.value);
        }}
      />
      <button type="submit" className="qbs-btn qbs-primary qbs-small">
        {t("editor.setLink")}
      </button>
      {onRemove && (
        <button type="button" className="qbs-btn qbs-ghost qbs-small" onClick={onRemove}>
          {t("editor.removeLink")}
        </button>
      )}
    </form>
  );
}

function FormatBar({ editor }: Readonly<{ editor: Editor }>) {
  const { t } = useText();
  const [isLinking, setLinking] = useState(false);
  const { kind, active, href } = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const link = current.getAttributes("link").href as unknown;
      return {
        kind: textBlocks.find(({ isActive }) => isActive(current))?.id,
        active: marks.filter(({ name }) => current.isActive(name)).map(({ name }) => name),
        href: typeof link === "string" ? link : "",
      };
    },
  });
  const current = textBlocks.find(({ id }) => id === kind) ?? textBlocks[0];
  if (isLinking) {
    const link = () => editor.chain().focus().extendMarkRange("link");
    return (
      <AddressForm
        value={href}
        onSave={(address) => {
          link().setLink({ href: address }).run();
          setLinking(false);
        }}
        {...(href
          ? {
              onRemove: () => {
                link().unsetLink().run();
                setLinking(false);
              },
            }
          : {})}
      />
    );
  }
  return (
    <>
      <Menu
        label={t("editor.kind")}
        className="qbs-tool"
        button={
          <>
            {current && t(current.label)}
            <ChevronDown {...line(13)} />
          </>
        }
      >
        {(close) =>
          textBlocks.map(({ id, label, icon: Icon, apply }) => (
            <MenuItem
              key={id}
              icon={<Icon {...line(15)} />}
              checked={id === kind}
              onSelect={() => {
                close();
                apply(editor.chain().focus()).run();
              }}
            >
              {t(label)}
            </MenuItem>
          ))
        }
      </Menu>
      <i />
      {marks.map(({ name, icon: Icon, label }) => (
        <button
          key={name}
          type="button"
          className="qbs-icon-btn"
          aria-pressed={active.includes(name)}
          aria-label={t(label)}
          title={t(label)}
          onClick={() => {
            editor.chain().focus().toggleMark(name).run();
          }}
        >
          <Icon {...line(16)} />
        </button>
      ))}
      <i />
      <button
        type="button"
        className="qbs-icon-btn"
        aria-pressed={href !== ""}
        aria-label={t("editor.link")}
        title={t("editor.link")}
        onClick={() => {
          setLinking(true);
        }}
      >
        <Link2 {...line(16)} />
      </button>
    </>
  );
}

/** What the button with the cursor opens. */
function ButtonBar({ editor }: Readonly<{ editor: Editor }>) {
  const { i18n, t } = useText();
  const { links } = useOptions();
  const [isTyping, setTyping] = useState(false);
  const href = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const value = current.getAttributes("button").href as unknown;
      return typeof value === "string" ? value : "";
    },
  });
  const save = (address: string) => {
    editor.chain().focus().updateAttributes("button", { href: address }).run();
    setTyping(false);
  };
  if (isTyping || links.length === 0) return <AddressForm key={href} value={href} onSave={save} />;
  const known = links.find(({ url }) => url === href);
  return (
    <Menu
      label={t("editor.opens")}
      className="qbs-tool"
      button={
        <>
          <SquareArrowOutUpRight {...line(14)} />
          <span className="qbs-cut">
            {href
              ? t("editor.opensThis", { place: known ? i18n.text(known.label) : href })
              : t("editor.opensNothing")}
          </span>
          <ChevronDown {...line(13)} />
        </>
      }
    >
      {(close) => (
        <>
          {links.map(({ label, url }) => (
            <MenuItem
              key={url}
              checked={url === href}
              onSelect={() => {
                close();
                save(url);
              }}
            >
              {i18n.text(label)}
            </MenuItem>
          ))}
          <hr />
          <MenuItem
            icon={<Link2 {...line(15)} />}
            onSelect={() => {
              close();
              setTyping(true);
            }}
          >
            {t("editor.otherAddress")}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

function ImageBar({ editor }: Readonly<{ editor: Editor }>) {
  const { t } = useText();
  const { images } = useOptions();
  const alt = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const value = current.getAttributes("image").alt as unknown;
      return typeof value === "string" ? value : "";
    },
  });
  const change = (attributes: { alt?: string; src?: string }) => {
    editor.commands.updateAttributes("image", attributes);
  };
  return (
    <div className="qbs-address">
      <input
        value={alt}
        maxLength={300}
        placeholder={t("editor.describeImage")}
        aria-label={t("editor.describeImage")}
        onChange={(event) => {
          change({ alt: event.currentTarget.value });
        }}
      />
      {images && (
        <ImageInput
          onUpload={(src) => {
            change({ src });
          }}
        >
          {t("editor.changeImage")}
        </ImageInput>
      )}
    </div>
  );
}

type BarKind = "format" | "button" | "image";

function barOf(editor: Editor): BarKind | null {
  const { state } = editor;
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    const { name } = selection.node.type;
    return name === "image" && selection.node.attrs.src ? "image" : null;
  }
  if (editor.isActive("button")) return "button";
  return selection.empty || state.doc.textBetween(selection.from, selection.to).trim() === ""
    ? null
    : "format";
}

function BlockMenu({ editor, block }: Readonly<{ editor: Editor; block: BlockRef | null }>) {
  const { t } = useText();
  if (!block) return null;
  const actions = [
    { id: "up", icon: ArrowUp, run: () => moveBlock(editor, block, -1) },
    { id: "down", icon: ArrowDown, run: () => moveBlock(editor, block, 1) },
    {
      id: "copy",
      icon: Copy,
      run: () => {
        duplicateBlock(editor, block);
      },
    },
    {
      id: "remove",
      icon: Trash2,
      run: () => {
        removeBlock(editor, block);
      },
    },
  ] as const;
  return (
    <Menu
      label={t("editor.block")}
      title={t("editor.blockHint")}
      className="qbs-icon-btn qbs-grip"
      button={<GripVertical {...line(15)} />}
    >
      {(close) => {
        const { isFirst, isLast } = blockPlace(editor, block);
        return (
          <>
            {canConvert(editor, block) && (
              <>
                <h3>{t("editor.convert")}</h3>
                {textBlocks.map((kind) => (
                  <MenuItem
                    key={kind.id}
                    icon={<kind.icon {...line(15)} />}
                    onSelect={() => {
                      close();
                      convertBlock(editor, block, kind);
                    }}
                  >
                    {t(kind.label)}
                  </MenuItem>
                ))}
                <hr />
              </>
            )}
            {actions.map(({ id, icon: Icon, run }) => (
              <MenuItem
                key={id}
                icon={<Icon {...line(15)} />}
                danger={id === "remove"}
                disabled={(id === "up" && isFirst) || (id === "down" && isLast)}
                onSelect={() => {
                  close();
                  run();
                }}
              >
                {t(`editor.block.${id}`)}
              </MenuItem>
            ))}
          </>
        );
      }}
    </Menu>
  );
}

const SlashCommand = Extension.create<{ open: (editor: Editor) => unknown }>({
  name: "slashCommand",
  addOptions: () => ({ open: () => ({}) }),
  addProseMirrorPlugins() {
    const { editor, options } = this;
    const { items, render } = options.open(editor) as Pick<
      Parameters<typeof Suggestion<Insertion, Insertion>>[0],
      "items" | "render"
    >;
    return [
      Suggestion<Insertion, Insertion>({
        editor,
        char: "/",
        command: ({
          editor: current,
          range,
          props,
        }: {
          editor: Editor;
          range: Range;
          props: Insertion;
        }) => {
          props.insert(current, range);
        },
        allow: ({ editor: current }) => !current.isActive("button"),
        ...(items ? { items } : {}),
        ...(render ? { render } : {}),
      }),
    ];
  },
});

export function MessageEditor({
  initial,
  values,
  label,
  onChange,
  onSend,
  replies,
  onReply,
}: MessageEditorProps) {
  const { i18n, t } = useText();
  const { variables, images, links, brand } = useOptions();
  const [slash, setSlash] = useState<Slash | null>(null);
  const [block, setBlock] = useState<BlockRef | null>(null);
  const insertions = useMemo(
    () =>
      insertionsOf({
        t,
        images,
        href: links[0]?.url ?? "",
        variables: variables.map(({ key, label: name }) => ({
          name: key,
          label: i18n.text(name),
          value: values ? (values[key] ?? "") || t("fact.unknown") : "",
        })),
        replies,
        onReply: (reply) => {
          latest.current.onReply(reply);
        },
      }),
    [i18n, images, links, replies, t, values, variables],
  );
  // The editor keeps its first options, so what changes is read from here.
  const latest = useRef({ insertions, slash, onChange, onSend, onReply });
  useEffect(() => {
    latest.current = { insertions, slash, onChange, onSend, onReply };
  });

  const editor = useEditor({
    immediatelyRender: false,
    content: fromMessage(initial),
    editorProps: {
      attributes: {
        class: "qbs-prose",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
      },
    },
    extensions: [
      StarterKit.configure({
        code: false,
        codeBlock: false,
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
        trailingNode: false,
      }),
      Placeholder.configure({
        placeholder: ({ node }) =>
          node.type.name === "heading" ? t("block.heading") : t("editor.placeholder"),
      }),
      Variable,
      Callout,
      LinkButton,
      Picture,
      Extension.create({
        name: "supportKeys",
        priority: 1000,
        addKeyboardShortcuts() {
          return {
            "Mod-Enter": () => {
              latest.current.onSend?.();
              return true;
            },
            "Alt-ArrowUp": ({ editor }) => moveBlock(editor, currentBlock(editor), -1),
            "Alt-ArrowDown": ({ editor }) => moveBlock(editor, currentBlock(editor), 1),
          };
        },
        // The title of the email is its subject: `#` is the biggest heading inside it.
        addInputRules() {
          const type = this.editor.schema.nodes.heading;
          if (!type) return [];
          return [2, 3].map((level) =>
            textblockTypeInputRule({
              find: level === 2 ? /^#\s$/ : /^##\s$/,
              type,
              getAttributes: { level },
            }),
          );
        },
      }),
      SlashCommand.configure({
        open: () => ({
          items: ({ query }: { query: string }) =>
            searchInsertions(latest.current.insertions, query),
          render: () => {
            const show = (props: SuggestionProps<Insertion, Insertion>) => {
              setSlash({ items: props.items, index: 0, props });
            };
            return {
              onStart: show,
              onUpdate: show,
              onExit: () => {
                setSlash(null);
              },
              onKeyDown: ({ event }: { event: KeyboardEvent }) => {
                const open = latest.current.slash;
                if (!open || open.items.length === 0) return false;
                const { items, index, props } = open;
                const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (step !== undefined) {
                  setSlash({ ...open, index: (index + step + items.length) % items.length });
                  return true;
                }
                const item = items[index];
                if ((event.key !== "Enter" && event.key !== "Tab") || !item) return false;
                props.command(item);
                return true;
              },
            };
          },
        }),
      }),
    ],
    onUpdate: ({ editor: current }) => {
      const json = current.getJSON();
      latest.current.onChange(toMessage(json), isUnfinished(json));
    },
  });

  const bar = useEditorState({
    editor,
    selector: ({ editor: current }) => (current ? barOf(current) : null),
  });

  return (
    <ValuesContext value={values}>
      <div className="qbs-editor" style={{ "--qbs-email-color": brand.color } as CSSProperties}>
        {editor && (
          <>
            <DragHandle
              editor={editor}
              className="qbs-handle"
              onNodeChange={({ node, pos }) => {
                setBlock(node ? { pos } : null);
              }}
            >
              <BlockMenu editor={editor} block={block} />
            </DragHandle>
            <BubbleMenu
              editor={editor}
              className="qbs-bubble"
              updateDelay={80}
              shouldShow={({ editor: current }) => barOf(current) !== null}
              options={{ placement: "top-start", offset: 8 }}
            >
              {bar === "format" && <FormatBar editor={editor} />}
              {bar === "button" && <ButtonBar editor={editor} />}
              {bar === "image" && <ImageBar editor={editor} />}
            </BubbleMenu>
          </>
        )}
        <EditorContent editor={editor} />
        {slash && (
          <SlashMenu
            slash={slash}
            isGeneral={values === null}
            onPoint={(index) => {
              setSlash({ ...slash, index });
            }}
          />
        )}
      </div>
    </ValuesContext>
  );
}

export default MessageEditor;
