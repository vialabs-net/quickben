import { ConfigError, localize, ValidationError } from "@quickben/core";

import { textAttr } from "./content";
import { messageDocument, renderEmail } from "./email";
import {
  fillLinks,
  hasLooseVariable,
  isEmptyDocument,
  linkVariable,
  linkVariablesOf,
  textToDocument,
  variablesOf,
} from "./email/message";
import { kindPattern } from "./kinds";

import type { EmailIssueCode, TemplateContent, TemplateIssue, TemplateNode } from "./content";
import type { Block, EmailBrand, MessageDocument, RenderedEmail, VariableValues } from "./email";
import type { EmailVariable, ResolvedEmail, ResolvedKind } from "./kinds";
import type { LocalizedText } from "@quickben/core";

/** An email the product sends. Its original text is used while nothing is published. */
export interface EmailKindDefinition {
  /** Identifier: lowercase letters, digits, `-` and `_`. */
  kind: string;
  label: LocalizedText;
  /** When it is sent. */
  description?: LocalizedText;
  /** The name of the recipient goes first: the preview shows it. */
  variables: readonly EmailVariable[];
  subject: string;
  /** A blank line starts a paragraph. A list takes other blocks, such as a button. */
  body: string | readonly (string | Block)[];
  /** Last line of this email. Default: the one of the brand. */
  footer?: string;
  /** `false`: `limit` does not count this email. For one that the app limits, such as a code. */
  limit?: false;
}

const samplesOf = ({ variables }: ResolvedEmail): VariableValues =>
  Object.fromEntries(variables.map(({ name, sample }) => [name, sample]));

/** The subject and the message of a template. Throws `ValidationError`. */
function readEmail(content: TemplateNode): { subject: string; body: MessageDocument } {
  const parsed = messageDocument.safeParse({ type: "doc", content: content.content });
  if (!parsed.success) {
    throw new ValidationError([{ path: "content", message: "The content is not an email" }]);
  }
  return { subject: textAttr(content.attrs?.subject), body: parsed.data };
}

/** The email of a template with `values`. Throws `ValidationError` when a link has no address. */
export function emailWith(
  content: TemplateNode,
  { brand }: ResolvedEmail,
  values: VariableValues,
): RenderedEmail {
  const { subject, body } = readEmail(content);
  const filled = fillLinks(body, values);
  if (linkVariablesOf(filled).length > 0 || !messageDocument.safeParse(filled).success) {
    throw new ValidationError([{ path: "values", message: "A link has no valid address" }]);
  }
  return renderEmail({ subject, body: filled }, values, brand);
}

/** The email of a template as the first person of the samples gets it. Unknown links stay. */
export function sampleOf(content: TemplateNode, email: ResolvedEmail) {
  const { subject, body } = readEmail(content);
  const samples = samplesOf(email);
  return {
    name: email.variables[0]?.sample ?? "",
    ...renderEmail({ subject, body: fillLinks(body, samples) }, samples, email.brand),
  };
}

/** A link counts when a button opens it. */
const hasVariable = ({ name, type }: EmailVariable, body: MessageDocument): boolean =>
  type === "link"
    ? body.content.some((node) => node.type === "button" && linkVariable(node.attrs.href) === name)
    : variablesOf("", body).includes(name);

/** Every problem that keeps an email from being published. */
export function validateEmail(content: TemplateNode, email: ResolvedEmail): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const add = (code: EmailIssueCode, message: string, name?: LocalizedText) =>
    issues.push({ path: [], code, message, ...(name === undefined ? {} : { name }) });
  let written: ReturnType<typeof readEmail>;
  try {
    written = readEmail(content);
  } catch {
    add("format", "The content is not an email");
    return issues;
  }
  const { subject, body } = written;
  if (subject.trim() === "") add("subject", "Write a subject");
  if (isEmptyDocument(body)) add("empty", "Write the message");
  if (content.attrs?.unfinished === true) add("unfinished", "A button or an image is not complete");
  const isKnown = (name: string, onlyLinks = false) =>
    email.variables.some(
      (variable) => variable.name === name && (!onlyLinks || variable.type === "link"),
    );
  const unknown = [
    ...variablesOf(subject, body).filter((name) => !isKnown(name)),
    ...linkVariablesOf(body).filter((name) => !isKnown(name, true)),
  ];
  for (const name of new Set(unknown)) add("variable", `Unknown variable "${name}"`, name);
  const filled = fillLinks(body, samplesOf(email));
  if (unknown.length === 0 && hasLooseVariable(subject, filled)) {
    add("loose", "A variable is not complete");
  }
  for (const variable of email.variables) {
    if (!variable.required || hasVariable(variable, body)) continue;
    const { name, label, type } = variable;
    if (type === "link") add("button", `Add a button that opens "${localize(label)}"`, label);
    else add("missing", `Write the variable "${name}" in the message`, name);
  }
  return issues;
}

/** Check a kind of email and turn its original text into content. Throws `ConfigError`. */
export function resolveEmailKind(definition: EmailKindDefinition, brand: EmailBrand): ResolvedKind {
  const { kind, label, description, variables, subject, body, footer } = definition;
  const names = variables.map(({ name }) => name);
  const wrong = names.find(
    (name, index) => !/^[a-z][\w-]{0,39}$/i.test(name) || names.indexOf(name) !== index,
  );
  if (!kindPattern.test(kind)) throw new ConfigError(`Invalid email kind "${kind}"`);
  if (wrong !== undefined) {
    throw new ConfigError(`Email kind "${kind}": variable "${wrong}" is repeated or not valid`);
  }
  const email: ResolvedEmail = {
    variables: variables.map((variable) => ({ ...variable })),
    brand: footer === undefined ? brand : { ...brand, footer },
    hasLimit: definition.limit !== false,
  };
  const baseTemplate = {
    type: "doc",
    attrs: { subject },
    content: textToDocument(body).content,
  } as TemplateContent;
  const [issue] = validateEmail(baseTemplate, email);
  if (issue) throw new ConfigError(`Email kind "${kind}": ${issue.message}`);
  return {
    email,
    kind,
    label,
    description: description ?? null,
    catalog: [],
    formats: new Map(),
    baseTemplate,
    sampleData: {},
    requireSignature: false,
  };
}

/** Define an email whose text people edit in the admin. Register it in `templates({ emails })`. */
export const defineEmailKind = <const T extends EmailKindDefinition>(definition: T): T =>
  definition;
