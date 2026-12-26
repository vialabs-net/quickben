import { describe, expect, it } from "vitest";

import {
  documentToText,
  isEmptyDocument,
  messageDocument,
  renderEmail,
  textToDocument,
} from "../../src/email";

import type { MessageDocument } from "../../src/email";

const values = { name: "Ana", step: "Payment" };
const brand = { name: "Acme <Shop>", color: "#0f766e" };
const text = (value: string, marks?: { type: "bold" | "italic" | "underline" | "strike" }[]) =>
  ({ type: "text", text: value, ...(marks ? { marks } : {}) }) as const;
const accepts = (...content: unknown[]) =>
  messageDocument.safeParse({ type: "doc", content }).success;

const rich: MessageDocument = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [text("Your order")] },
    {
      type: "paragraph",
      content: [
        text("Hi "),
        { type: "variable", attrs: { name: "name" }, marks: [{ type: "bold" }] },
        text(", see "),
        {
          type: "text",
          text: "this page",
          marks: [{ type: "link", attrs: { href: "https://example.com/a?b=1&c=2" } }],
        },
        { type: "hardBreak" },
        text("Thanks", [{ type: "italic" }, { type: "underline" }, { type: "strike" }]),
      ],
    },
    {
      type: "orderedList",
      content: [
        {
          type: "listItem",
          content: [
            { type: "paragraph", content: [text("One")] },
            {
              type: "bulletList",
              content: [
                { type: "listItem", content: [{ type: "paragraph", content: [text("Inside")] }] },
              ],
            },
          ],
        },
        { type: "listItem", content: [{ type: "paragraph", content: [text("Two")] }] },
      ],
    },
    { type: "blockquote", content: [{ type: "paragraph", content: [text("Quoted")] }] },
    { type: "callout", content: [text("Careful")] },
    { type: "horizontalRule" },
    { type: "image", attrs: { src: "https://example.com/a.png", alt: 'A "map"' } },
    { type: "button", attrs: { label: "Pay <now>", href: "https://example.com/pay" } },
    { type: "paragraph" },
  ],
};

describe("the message", () => {
  it("becomes an email that keeps its format", () => {
    const {
      html,
      text: plain,
      subject,
    } = renderEmail({ subject: "Hi {{name}}", body: rich }, values, brand);
    expect(subject).toBe("Hi Ana");
    expect(html).toContain("<strong>Ana</strong>");
    expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(html).toContain('bgcolor="#0f766e"');
    expect(html).toContain("Pay &lt;now&gt;");
    expect(html).toContain('alt="A &quot;map&quot;"');
    expect(html).toMatch(/<ol[^>]*><li[^>]*><div>One<\/div><ul/);
    expect(html).toMatch(/<h2[^>]*>Your order<\/h2>/);
    expect(plain).toBe(
      [
        "Your order",
        "Hi Ana, see this page (https://example.com/a?b=1&c=2)\nThanks",
        "1. One\n  - Inside\n2. Two",
        "> Quoted",
        "Careful",
        "---",
        'A "map"',
        "Pay <now>: https://example.com/pay",
        "Acme <Shop>",
      ].join("\n\n"),
    );
  });

  it("escapes what a person wrote, in the text, the values and the brand", () => {
    const attack = `<img src=x onerror="alert('1')">`;
    const { html } = renderEmail(
      { subject: `{{name}} </title><script>`, body: textToDocument(`${attack} {{name}}`) },
      { name: attack },
      { ...brand, color: 'red" onclick="x', footer: attack, logoUrl: 'https://a.example/"x' },
    );
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('"alert');
    expect(html).not.toContain("onclick");
    expect(html).toContain("https://a.example/&quot;x");
  });

  it("has the logo at the height of the brand, 28 pixels without one", () => {
    const message = { subject: "Hi", body: textToDocument("Hi") };
    const logo = (height?: number) =>
      renderEmail(
        message,
        {},
        {
          ...brand,
          logoUrl: "https://example.com/logo.png",
          ...(height ? { logoHeight: height } : {}),
        },
      ).html;
    expect(logo()).toContain('height="28" style="display:block;height:28px;border:0"');
    expect(logo(44)).toContain('height="44" style="display:block;height:44px;border:0"');
  });

  it.each([
    ["an unknown node", { type: "script", content: [text("x")] }],
    ["HTML", { type: "html", attrs: { html: "<b>x</b>" } }],
    ["a javascript button", { type: "button", attrs: { label: "x", href: "javascript:alert(1)" } }],
    ["an image inside the message", { type: "image", attrs: { src: "data:image/png;base64,AA" } }],
    ["an image without TLS", { type: "image", attrs: { src: "http://example.com/a.png" } }],
    [
      "an unknown mark",
      { type: "paragraph", content: [{ ...text("x"), marks: [{ type: "font" }] }] },
    ],
    [
      "a javascript link",
      {
        type: "paragraph",
        content: [
          { ...text("x"), marks: [{ type: "link", attrs: { href: " javascript:alert(1)" } }] },
        ],
      },
    ],
  ])("refuses %s", (_name, node) => {
    expect(accepts(node)).toBe(false);
  });

  it("drops the attributes it does not know", () => {
    const node = { type: "paragraph", attrs: { style: "x" }, content: [text("x")] };
    expect(messageDocument.parse({ type: "doc", content: [node] })).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [text("x")] }],
    });
  });

  it("refuses too many levels before reading them", () => {
    let list: unknown = { type: "paragraph", content: [text("x")] };
    for (let level = 0; level < 5000; level += 1) {
      list = { type: "bulletList", content: [{ type: "listItem", content: [list] }] };
    }
    expect(accepts(list)).toBe(false);
  });

  it("ends with the signature of who writes", () => {
    const logoUrl = "https://example.com/logo.png";
    const signature = { team: "Acme support", url: "https://www.example.com/help" };
    const signed = { ...brand, logoUrl, signature };
    const render = (body: string, from = signed) =>
      renderEmail(
        { subject: "Hi", body: textToDocument(body) },
        { ...values, sender: "Zoe" },
        from,
      );
    const { html, text: plain } = render("Hi {{name}}\n\n{{sender}}\nAcme support");
    expect(plain).toBe("Hi Ana\n\nZoe\nAcme support\nhttps://www.example.com/help\n\nAcme <Shop>");
    expect(html.match(/Zoe/g)).toHaveLength(1);
    // Once, in the card, where its last two words stay together.
    expect(html.match(/Acme\ssupport/g)).toEqual(["Acme\u00a0support"]);
    expect(html.match(/logo\.png/g)).toHaveLength(1);
    expect(html.indexOf("Hi Ana")).toBeLessThan(html.indexOf("logo.png"));
    expect(html).toContain('href="https://www.example.com/help"');
    expect(html).toContain(">example.com</a>");
    const campaign = { team: "Acme support", url: "https://example.com?ref=email#top" };
    expect(render("Hi", { ...signed, signature: campaign }).html).toContain(">example.com</a>");
    const { content } = textToDocument("Hi {{name}}\n\n{{sender}}\nAcme support");
    const body = { type: "doc", content: [...content, { type: "paragraph" }] } as MessageDocument;
    const spaced = renderEmail({ subject: "Hi", body }, { ...values, sender: "Zoe" }, signed);
    expect(spaced.html).toBe(html);
    // Any other ending is part of the message.
    const thanks = render("Hi {{name}}\n\nThanks,\n{{sender}}\nAcme support");
    expect(thanks.text).toContain("Thanks,\nZoe\nAcme support\n\nAcme support\n");
    const only = render("Hi", {
      ...signed,
      signature: { team: "<b>", background: "red" },
    } as never);
    expect(only.html).toContain('color:#ffffff">&lt;b&gt;</strong>');
    expect(only.html).not.toContain('bgcolor="red"');
    expect(only.text).toBe("Hi\n\n<b>\n\nAcme <Shop>");
    expect(render("Hi", { ...signed, logoWidth: 90 } as never).html).toContain(
      'width="90" height="28"',
    );
  });

  it("takes the space before a variable without value", () => {
    const greeting = textToDocument("Hi {{name}},\nyour {{step}} {{order}}!");
    expect(documentToText(greeting, { step: "Payment" })).toBe("Hi,\nyour Payment!");
    expect(documentToText(greeting)).toBe("Hi {{name}},\nyour {{step}} {{order}}!");
    expect(
      renderEmail({ subject: "Hi {{name}}\nBcc: a@b.c", body: greeting }, {}, brand).subject,
    ).toBe("Hi Bcc: a@b.c");
  });

  it("knows when there is nothing to send", () => {
    expect(isEmptyDocument(textToDocument("  "))).toBe(true);
    expect(isEmptyDocument({ type: "doc", content: [{ type: "horizontalRule" }] })).toBe(true);
    expect(isEmptyDocument(rich)).toBe(false);
  });
});
