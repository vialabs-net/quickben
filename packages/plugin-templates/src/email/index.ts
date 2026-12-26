export { messageDocument } from "./document";
export {
  documentToText,
  fillKnown,
  fillLine,
  hasLooseVariable,
  isEmptyDocument,
  textToDocument,
  variablesOf,
} from "./message";
export { emailColor, renderEmail } from "./render";

export type { Block, MessageDocument } from "./document";
export type { VariableValues } from "./message";
export type { EmailBrand, EmailSignature, RenderedEmail } from "./render";
