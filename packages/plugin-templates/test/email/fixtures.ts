import { defineEmailKind } from "../../src";

import type { TemplateContent, TemplateNode } from "../../src";

export const invitation = defineEmailKind({
  kind: "invitation",
  label: { en: "Invitation", es: "Invitación" },
  variables: [
    { name: "name", label: { en: "Name", es: "Nombre" }, sample: "Ada" },
    { name: "team", label: { en: "Team", es: "Equipo" }, sample: "Acme" },
    {
      name: "link",
      label: { en: "Sign in", es: "Entrar" },
      sample: "https://example.com/sample",
      type: "link",
      required: true,
    },
  ],
  subject: "Join {{team}}",
  body: [
    "Hi {{name}},",
    { type: "button", attrs: { label: "Sign in", href: "{{link}}" } },
    "See you soon",
  ],
});

export const brand = { name: "Acme", color: "#0f766e" };
export const values = { name: "Grace", team: "Navy", link: "https://example.com/in?a=1&b=2" };

export const button = (href = "{{link}}"): TemplateNode => ({
  type: "button",
  attrs: { label: "Sign in", href },
});
export const paragraph = (...content: TemplateNode[]): TemplateNode => ({
  type: "paragraph",
  content,
});
export const text = (value: string): TemplateNode => ({ type: "text", text: value });
export const variable = (name: string): TemplateNode => ({ type: "variable", attrs: { name } });
export const email = (
  subject: string,
  content: TemplateNode[] = [paragraph(text("Hello")), button()],
  attrs: object = {},
): TemplateContent => ({ type: "doc", attrs: { subject, ...attrs }, content });
