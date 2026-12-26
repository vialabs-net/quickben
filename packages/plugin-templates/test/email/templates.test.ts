import { createQuickben, defineConfig, localize } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { describe, expect, it } from "vitest";

import {
  defineEmailKind,
  getTemplate,
  publishTemplate,
  renderEmailTemplate,
  resetTemplate,
  restoreVersion,
  saveDraft,
  templates,
  TemplateIssuesError,
  validateTemplate,
} from "../../src";
import { templatesAdmin } from "../../src/admin";
import { databases } from "../databases";
import { invoice, system } from "../fixtures";

import { brand, button, email, invitation, paragraph, text, values, variable } from "./fixtures";

import type { EmailKindDefinition, TemplateNode, TemplatesOptions } from "../../src";
import type { DatabaseAdapter } from "@quickben/core";

const opened = databases("templates_email");

const configOf = (db: DatabaseAdapter, options: TemplatesOptions = {}) =>
  defineConfig({
    db,
    collections: [],
    plugins: [templates({ emails: { brand, kinds: [invitation] }, ...options })],
  });

const start = (options?: TemplatesOptions) => createQuickben(configOf(memoryAdapter(), options));

describe.each(opened)("emails in %s", (_name, open) => {
  it("uses the original text, then the published one, and can go back", async () => {
    const qb = await createQuickben(configOf(await open()));
    const subject = async () => (await renderEmailTemplate(qb, "invitation", values)).subject;
    expect(await subject()).toBe("Join Navy");

    await saveDraft(qb, "invitation", email("Draft"), system);
    expect(await subject()).toBe("Join Navy");

    await publishTemplate(qb, "invitation", system);
    expect(await subject()).toBe("Draft");
    await publishTemplate(qb, "invitation", system, { content: email("{{name}}, join us") });
    expect(await subject()).toBe("Grace, join us");

    await saveDraft(qb, "invitation", email("Another"), system);
    const reset = await resetTemplate(qb, "invitation", system);
    expect(await subject()).toBe("Join Navy");
    expect(reset).toMatchObject({ draft: null, published: null });
    expect(reset.versions.map(({ number, status }) => [number, status])).toEqual([
      [2, "archived"],
      [1, "archived"],
    ]);

    const [last] = reset.versions;
    await restoreVersion(qb, "invitation", last?.id ?? "", system);
    await publishTemplate(qb, "invitation", system);
    expect(await subject()).toBe("Grace, join us");
  });

  it("does not publish an email that would arrive wrong", async () => {
    const qb = await createQuickben(configOf(await open()));
    const content = email("Hi {{boss}}", [paragraph(text("Hello"))]);
    await expect(publishTemplate(qb, "invitation", system, { content })).rejects.toBeInstanceOf(
      TemplateIssuesError,
    );
    const { draft, issues } = await saveDraft(qb, "invitation", content, system);
    expect(draft.number).toBe(1);
    expect(issues.map(({ code, name }) => [code, localize(name)])).toEqual([
      ["variable", "boss"],
      ["button", "Sign in"],
    ]);
    await expect(publishTemplate(qb, "invitation", system)).rejects.toThrow();
    expect((await getTemplate(qb, "invitation", system)).published).toBeNull();
  });
});

describe("the problems of an email", () => {
  it.each([
    ["nothing", email("Hi {{ name }}", [paragraph(variable("name")), button()]), []],
    ["no subject", email("  "), ["subject"]],
    ["no text", email("Hi", [paragraph()]), ["empty", "button"]],
    ["another kind of block", email("Hi", [{ type: "table" }]), ["format"]],
    ["a button left halfway", email("Hi", undefined, { unfinished: true }), ["unfinished"]],
    ["an unknown variable", email("Hi", [paragraph(variable("boss")), button()]), ["variable"]],
    ["a text as the address", email("Hi", [button("{{name}}"), button()]), ["variable"]],
    ["an unknown address", email("Hi", [button("{{constructor}}"), button()]), ["variable"]],
    ["a variable typed by hand", email("Hi", [paragraph(text("{{name}}")), button()]), ["loose"]],
    ["a broken variable", email("Hi {{name"), ["loose"]],
    ["another button", email("Hi", [button("https://example.com")]), ["button"]],
  ])("finds %s", async (_name, content, codes) => {
    const qb = await start();
    const issues = validateTemplate(qb, "invitation", content);
    expect(issues.map(({ code }) => code)).toEqual(codes);
  });

  it("finds a required text only in the message", async () => {
    const code = { name: "code", label: "Code", sample: "123456", required: true };
    const codeEmail = defineEmailKind({
      kind: "code",
      label: "Code",
      variables: [code],
      subject: "{{code}} is your code",
      body: "{{code}}",
    });
    const qb = await start({ emails: { brand, kinds: [codeEmail] } });
    const check = (content: TemplateNode[]) =>
      validateTemplate(qb, "code", email("{{code}}", content)).map(({ code: issue }) => issue);
    expect(check([paragraph(variable("code"))])).toEqual([]);
    expect(check([paragraph(text("Hello"))])).toEqual(["missing"]);
  });
});

describe("the values of an email", () => {
  it("are escaped, also in the address of the button", async () => {
    const qb = await start();
    const attack = `<img src=x onerror="alert(1)">`;
    const { html, text: plain } = await renderEmailTemplate(qb, "invitation", {
      ...values,
      name: attack,
      team: "</title><script>",
    });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>");
    expect(html).toContain('href="https://example.com/in?a=1&amp;b=2"');
    expect(plain).toContain("Sign in: https://example.com/in?a=1&b=2");
  });

  it.each([undefined, "", "javascript:alert(1)", "{{link}}"])(
    "refuse the address %s",
    async (link) => {
      const qb = await start();
      const data = link === undefined ? { name: "Grace" } : { ...values, link };
      await expect(renderEmailTemplate(qb, "invitation", data)).rejects.toThrow("no valid address");
    },
  );

  it("need a kind of email", async () => {
    const qb = await start({ kinds: [invoice] });
    await expect(renderEmailTemplate(qb, "invoice", values)).rejects.toThrow();
    await expect(renderEmailTemplate(qb, "nope", values)).rejects.toThrow("Unknown template kind");
  });
});

describe("the options", () => {
  const kinds = (change: Partial<EmailKindDefinition>) => () =>
    templates({ emails: { brand, kinds: [{ ...invitation, ...change }] } });

  it.each([
    ["an invalid kind", { kind: "No spaces" }],
    ["an original text with problems", { body: "No button" }],
    ["a repeated variable", { variables: [...invitation.variables, ...invitation.variables] }],
  ])("refuse %s", (_name, change) => {
    expect(kinds(change)).toThrow("mail kind");
  });

  it("add the brand only for documents, and one page per use", () => {
    const module = { key: "texts", label: "Texts" };
    const only = configOf(memoryAdapter(), { module });
    const both = configOf(memoryAdapter(), { kinds: [invoice] });
    const slugs = ({ collections }: typeof only) => collections.map(({ slug }) => slug);
    expect(slugs(only)).toEqual(["document-templates", "document-template-versions"]);
    expect(only.modules[0]?.collections).toEqual(slugs(only));
    expect(slugs(both)).toContain("brands");
    const paths = (config: typeof only) => templatesAdmin(config).pages?.map(({ path }) => path);
    expect(paths(only)).toEqual(["emails"]);
    expect(paths(both)).toEqual(["templates", "brand"]);
    expect(() =>
      templates({
        kinds: [{ ...invoice, kind: "invitation" }],
        emails: { brand, kinds: [invitation] },
      }),
    ).toThrow("registered twice");
  });
});
