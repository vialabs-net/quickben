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
  | "no_recipient"
  | "empty_message"
  | "no_subject"
  | "no_group"
  | "too_many"
  | "recipients_changed";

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
