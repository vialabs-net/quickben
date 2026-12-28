import { parseEmailAddress } from "@quickben/core";

import type { IncidentRecord } from "./records";
import type { EmailAdapter, LocalizedText, Quickben, QuickbenUser } from "@quickben/core";

/** A message on its way out. */
export interface OutgoingMessage {
  readonly to: string;
  /** Empty in text channels. */
  readonly subject: string;
  /** Empty in text channels. */
  readonly html: string;
  readonly text: string;
  /** Where the answer goes: into the incident, with the option `inbox`. */
  readonly replyTo?: string;
  /** The same for a repeated request: pass it to the provider when it takes one. */
  readonly idempotencyKey: string;
  readonly incident: IncidentRecord;
  /** The person of support who sends it. */
  readonly user: Pick<QuickbenUser, "id">;
  readonly qb: Quickben;
}

/** What the provider answered. Throw only when you do not know whether it left. */
export type SendResult =
  | {
      readonly status: "sent";
      readonly id?: string | null;
      /** Where it really went, when a test setup changes the address. */
      readonly redirectedTo?: string;
    }
  | {
      readonly status: "failed";
      readonly error: string;
      /**
       * Whether the same message can leave later, e.g. the provider did not answer. Without it,
       * the address is wrong: a group leaves the person out until support corrects it.
       */
      readonly retryable?: boolean;
    };

/** Whether staff can write to the person now, or why not. */
export type ChannelAvailability =
  | {
      readonly available: true;
      readonly address: string;
      /** The last moment to write, when there is one. The composer shows it. */
      readonly until?: string;
    }
  | { readonly available: false; readonly reason: LocalizedText };

/** A way to write to people. */
export interface Channel {
  /** Stable id, e.g. `email` or `whatsapp`. */
  readonly id: string;
  readonly label: LocalizedText;
  /** `email`: subject and formatted body. `text`: plain text. */
  readonly format: "email" | "text";
  /** Whether one message can go to the people of several incidents. Default `false`. */
  readonly group?: boolean;
  /** Only the person can start: nobody has to ask them for their phone. */
  readonly answersOnly?: boolean;
  readonly availability: (
    incident: IncidentRecord,
    qb: Quickben,
  ) => ChannelAvailability | Promise<ChannelAvailability>;
  readonly send: (message: OutgoingMessage) => Promise<SendResult>;
  /** Warning above the composer, e.g. that a test setup sends every message to one address. */
  readonly notice?: (qb: Quickben) => LocalizedText | null;
}

/**
 * Define a channel of the app: a chat, SMS, or email through its own service.
 *
 * ```ts
 * defineChannel({
 *   id: "sms",
 *   label: "SMS",
 *   format: "text",
 *   availability: ({ phone }) =>
 *     phone ? { available: true, address: phone } : { available: false, reason: "No phone" },
 *   send: async ({ to, text }) => ({ status: "sent", id: await sms.send(to, text) }),
 * });
 * ```
 */
export const defineChannel = (channel: Channel): Channel => channel;

/** Options of {@link emailChannel}. */
export interface EmailChannelOptions {
  /** Default: the `email` adapter of the config. */
  readonly email?: EmailAdapter;
  /** Address people answer to. Default: the sender of the adapter. */
  readonly replyTo?: string;
  readonly notice?: (qb: Quickben) => LocalizedText | null;
}

const noEmail: LocalizedText = {
  en: "We do not have their email",
  es: "No tenemos su correo",
};
const notConfigured: LocalizedText = {
  en: "Email is not set up: nothing can be sent.",
  es: "El correo no está configurado: no se puede enviar nada.",
};

/** The address in lower case, or `null` when it is not valid. */
export const cleanEmail = (value: string | null | undefined): string | null =>
  parseEmailAddress(value)?.address.toLowerCase() ?? null;

/** Email to the address of the incident, with the look of the `brand` option. */
export function emailChannel(options: EmailChannelOptions = {}): Channel {
  const adapterOf = (qb: Quickben) => options.email ?? qb.config.email;
  return {
    id: "email",
    label: { en: "Email", es: "Correo" },
    format: "email",
    group: true,
    availability: ({ email }) => {
      const address = cleanEmail(email);
      return address ? { available: true, address } : { available: false, reason: noEmail };
    },
    async send({ to, subject, html, text, idempotencyKey, qb, replyTo = options.replyTo }) {
      const adapter = adapterOf(qb);
      if (!adapter) return { status: "failed", error: "Email is not set up", retryable: true };
      const result = await adapter.send({
        to,
        subject,
        html,
        text,
        idempotencyKey,
        ...(replyTo ? { replyTo } : {}),
      });
      if (result.status === "sent") return { status: "sent", id: result.id };
      const retryable = result.status === "not_configured" || result.retryable;
      return { status: "failed", error: result.detail, retryable };
    },
    notice: (qb) => options.notice?.(qb) ?? (adapterOf(qb) ? null : notConfigured),
  };
}
