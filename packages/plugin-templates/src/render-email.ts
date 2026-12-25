import { ValidationError } from "@quickben/core";

import { system } from "./collections";
import { emailWith } from "./emails";
import { getPublishedVersion, getTemplateKind } from "./service";

import type { RenderedEmail, VariableValues } from "./email";
import type { Quickben, RequestContext } from "@quickben/core";

/**
 * An email with its values, ready to send: the published version, or the original text. The
 * values are escaped. By default it does not check who asks: call it from the code that sends.
 */
export async function renderEmailTemplate(
  qb: Quickben,
  kind: string,
  values: VariableValues,
  ctx: RequestContext = system,
): Promise<RenderedEmail> {
  const { email, baseTemplate } = getTemplateKind(qb, kind);
  const published = await getPublishedVersion(qb, kind, ctx);
  const content = published?.content ?? baseTemplate;
  if (!email || !content) {
    throw new ValidationError([{ path: "kind", message: `"${kind}" is not an email` }]);
  }
  return emailWith(content, email, values);
}
