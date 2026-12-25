import { QuickbenError } from "@quickben/core";

/** Why an operation was refused, in `error.details.reason` of the response. */
export type RefusalReason =
  | "already_open"
  | "resolved"
  | "erased"
  | "merged"
  | "other_process"
  | "unclassified"
  | "title_taken"
  | "incomplete"
  | "not_waiting"
  | "wrote_again"
  | "no_recipient"
  | "empty_message"
  | "no_subject"
  | "loose_variable"
  | "no_group"
  | "too_many"
  | "recipients_changed"
  | "request_changed"
  | "sending";

/** The names and codes of an error and its causes. */
function kindOf(error: unknown): string {
  const { name, code, cause } = Object(error) as Record<string, unknown>;
  const kinds = [name, code, cause ? kindOf(cause) : null];
  return kinds.filter((kind) => typeof kind === "string").join(" ");
}

/** Log a failure without its message: one of the database has what the person wrote. */
export const report = (message: string, error: unknown): void => {
  console.error(`[quickben] support: ${message}: ${kindOf(error)}`);
};

/** The operation is valid but not in the current state. */
export class SupportError extends QuickbenError {
  readonly reason: RefusalReason;

  constructor(
    reason: RefusalReason,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super("CONFLICT", message, { details: { ...details, reason } });
    this.name = "SupportError";
    this.reason = reason;
  }
}
