/** Shapes of the API, for validation, OpenAPI and the types of the screens. */
import { messageDocument } from "@quickben/plugin-templates/email";
import { z } from "zod";

import { reviews } from "./deadlines";
import { levels, supportIcons } from "./options";
import { actorKinds, deadlineKinds, eventTypes, resolvers, severities, statuses } from "./records";
import { exclusions, groupOutcomes, outcomes } from "./replies";

const maybe = z.string().nullable();
const option = z.object({ id: z.string(), name: z.string() });
const localized = z.union([z.string(), z.record(z.string(), z.string())]);
const named = z.object({ label: localized, icon: z.enum(supportIcons).nullable() });
const facts = z.record(z.string(), z.string().nullish());
const id = z.string().min(1).max(100);
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullish();
const key = z.string().min(1).max(60);
const requestKey = z.string().regex(/^[\w-]{8,64}$/);
const minutes = z
  .int()
  .min(1)
  .max(60 * 24 * 90);

const savedReply = z.object({
  id: z.string(),
  name: z.string(),
  subject: z.string(),
  body: messageDocument,
});

const severity = z.enum(severities);
const resolver = z.enum(resolvers);
const deadlineKind = z.enum(deadlineKinds);

export const count = z.number();
export const okOutput = z.object({ ok: z.literal(true) });
export const createdOutput = z.object({ id: z.string() });

export const optionsOutput = z.object({
  user: option.extend({ email: maybe, level: z.enum(levels) }),
  detector: localized,
  processes: z.array(
    z.object({
      id: z.string(),
      label: localized,
      board: z.enum(["steps", "status"]),
      system: z.boolean(),
      steps: z.array(
        z.object({
          id: z.string(),
          label: localized,
          rule: localized.nullable(),
          last: z.boolean(),
        }),
      ),
    }),
  ),
  team: z.array(option),
  data: z.array(z.object({ key: z.string(), label: localized, ask: localized.nullable() })),
  facts: z.array(
    z.object({
      key: z.string(),
      label: localized,
      values: z.record(z.string(), named),
      card: z.union([z.boolean(), z.literal("fallback")]),
      filter: z.boolean(),
      section: z.union([localized, z.literal(false)]).nullable(),
    }),
  ),
  origins: z.record(z.string(), named),
  variables: z.array(z.object({ key: z.string(), label: localized, sender: z.boolean() })),
  links: z.array(z.object({ label: localized, url: z.string() })),
  /** Minutes of a day of support, or `null` when it never closes. */
  workday: z.number().nullable(),
  terms: z.record(severity, z.object({ firstResponseMinutes: minutes, solutionMinutes: minutes })),
  closing: z.object({ subject: z.string(), body: messageDocument }).nullable(),
  channels: z.array(
    z.object({
      id: z.string(),
      label: localized,
      format: z.enum(["email", "text"]),
      group: z.boolean(),
      answersOnly: z.boolean(),
      notice: localized.nullable(),
    }),
  ),
  people: z.boolean(),
  images: z.boolean(),
  brand: z.object({ name: z.string(), color: z.string() }),
});

const cardFields = {
  id: z.string(),
  number: z.number(),
  process: z.string(),
  step: maybe,
  status: z.enum(statuses),
  severity,
  level: z.number(),
  resolver,
  resolverName: maybe,
  summary: maybe,
  cause: z.object({
    id: z.string(),
    title: z.string(),
    unclassified: z.boolean(),
    confirmed: z.boolean(),
  }),
  name: maybe,
  email: maybe,
  origin: maybe,
  facts,
  warnings: z.array(z.object({ key: z.string(), label: localized, hint: localized.nullable() })),
  undelivered: maybe,
  /** When the person wrote, while nobody answers. */
  wroteAt: maybe,
  closedAlone: z.boolean(),
  assignee: z.object({ id: z.string(), name: maybe }).nullable(),
  deadline: z.object({ kind: deadlineKind, dueAt: z.string(), overdue: z.boolean() }).nullable(),
  openedAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: maybe,
  reopened: z.number(),
};

export const boardOutput = z.object({
  incidents: z.array(z.object({ ...cardFields, terms: z.array(z.string()) })),
  /** More than the incidents returned when there are too many. */
  total: z.number(),
});

export const teamOutput = z.object({
  /** The last one, without id, is for the incidents that nobody has. */
  people: z.array(z.object({ id: maybe, name: maybe, open: z.number(), overdue: z.number() })),
});

const recipient = z.object({ id: z.string(), number: z.number(), name: maybe });
const related = recipient.extend({
  process: z.string(),
  status: z.enum(statuses),
  cause: z.string(),
  email: maybe,
  openedAt: z.string(),
});

const draftFields = {
  channel: key,
  subject: z.string().max(200).optional(),
  body: messageDocument,
  reply: id.nullish(),
};

const written = z.object({ ...draftFields, subject: z.string(), reply: maybe });

export const incidentOutput = z.object({
  ...cardFields,
  cause: cardFields.cause.extend({
    code: z.string(),
    explanation: maybe,
    knownSolution: maybe,
    replies: z.array(savedReply),
  }),
  detectedCause: z.object({ id: z.string(), title: z.string() }).nullable(),
  phone: maybe,
  person: z.object({
    href: maybe,
    lines: z.array(
      z.object({
        label: localized,
        value: z.string(),
        note: localized.nullable(),
        section: localized.nullable(),
      }),
    ),
  }),
  openedFacts: facts,
  related: z
    .object({
      type: z.string(),
      id: z.string(),
      href: maybe,
      label: localized.nullable(),
    })
    .nullable(),
  resolution: z
    .object({ type: z.string(), text: z.string().optional(), number: z.number().optional() })
    .nullable(),
  steps: z.array(
    z.object({
      id: z.string(),
      label: localized,
      state: z.enum(["done", "current", "pending"]),
      at: maybe,
    }),
  ),
  deadlines: z.array(
    z.object({
      kind: deadlineKind,
      dueAt: z.string(),
      metAt: maybe,
      missedAt: maybe,
    }),
  ),
  reviews: z.array(z.object({ review: z.enum(reviews), at: z.string() })),
  data: z.array(
    z.object({
      key: z.string(),
      required: z.boolean(),
      value: maybe,
      source: z.enum(["staff", "system"]).nullable(),
      note: maybe,
      href: maybe,
      requestedAt: maybe,
      providedAt: maybe,
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(),
      type: z.enum(eventTypes),
      actor: z.enum(actorKinds),
      actorName: maybe,
      data: z.record(z.string(), z.unknown()),
      body: maybe,
      at: z.string(),
    }),
  ),
  sameCause: z.object({ count: z.number(), incidents: z.array(related) }),
  otherIncidents: z.array(related),
  channels: z.array(
    z.object({
      id: z.string(),
      address: maybe,
      reason: localized.nullable(),
      until: maybe,
    }),
  ),
  variables: z.record(z.string(), z.string()),
  draft: written.extend({ savedAt: z.string() }).nullable(),
  failed: written
    .extend({
      requests: z.array(z.string()),
      recipient: maybe,
      error: maybe,
      bounced: z.boolean(),
      unknown: z.boolean(),
    })
    .nullable(),
});

export const newIncidentInput = z.object({
  process: key,
  cause: id.optional(),
  person: id.optional(),
  step: key.optional(),
  origin: key.optional(),
  severity: severity.optional(),
  summary: text(200),
  note: text(5000).optional(),
});
export const assigneeInput = z.object({ assignee: id.nullable() });
/** The last message of the person that who does it has seen. */
const wroteAt = z.string().nullish();
export const statusInput = z.object({ status: z.enum(["new", "in_progress", "waiting"]), wroteAt });
export const reviewInput = z.object({ review: z.enum(reviews) });
export const severityInput = z.object({ severity });
export const confirmCauseInput = z.object({ cause: id });
export const noteInput = z.object({ body: text(5000) });
export const reasonInput = z.object({ reason: text(500) });
export const resolveInput = reasonInput.extend({ wroteAt });
export const datumInput = z.object({ value: text(500).nullable() });
export const handOffInput = z.object({
  resolver,
  name: z.string().trim().max(120).optional(),
  note: text(5000).optional(),
});
export const contactInput = z
  .object({ email: text(200), phone: text(40) })
  .partial()
  .refine(({ email, phone }) => email ?? phone, "Give an email or a phone");
export const draftInput = z.object(draftFields);

export const receivedOutput = z.object({
  result: z.enum(["saved", "repeated", "forwarded", "discarded"]),
});

const reply = {
  channel: key,
  subject: z.string().trim().max(200).optional(),
  body: messageDocument,
  requests: z.array(key).max(20).optional(),
  reply: id.nullish(),
};
const incidentIds = z.array(id).min(1).max(1000);
export const replyInput = z.object({ ...reply, requestKey, wroteAt });
export const previewInput = z.object({
  ...reply,
  incidents: incidentIds,
  /** Whose message to show. Default: the first one who gets it. */
  sample: id.optional(),
});
export const testInput = z.object({ ...reply, incident: id });
export const testOutput = z.object({ to: z.string(), error: maybe });
export const groupReplyInput = z.object({
  ...reply,
  incidents: incidentIds,
  batch: requestKey,
  confirmedRecipients: z.int().min(1),
});

export const replyOutput = z.object({
  id: z.string(),
  state: z.enum(outcomes),
  error: maybe,
});
export const previewOutput = z.object({
  recipients: z.array(recipient.extend({ email: maybe })),
  excluded: z.array(recipient.extend({ reason: z.enum(exclusions), missing: z.array(z.string()) })),
  /** The message as the first person gets it. */
  sample: z
    .object({ name: z.string(), subject: z.string(), html: z.string(), text: z.string() })
    .nullable(),
});
export const groupReplyOutput = z.object({
  batch: z.string(),
  people: z.array(z.object({ incident: z.string(), state: z.enum(groupOutcomes), error: maybe })),
});

export const peopleQuery = z.object({ search: z.string().max(120).default("") });
export const peopleOutput = z.object({
  people: z.array(z.object({ id: z.string(), name: maybe, detail: maybe })),
});

const causeFields = {
  step: key.nullish(),
  title: text(120),
  explanation: optionalText(2000),
  severity: severity.optional(),
  firstResponseMinutes: minutes,
  solutionMinutes: minutes,
  requiredData: z.array(key).max(20).optional(),
  resolver: resolver.optional(),
  resolverName: optionalText(120),
  replies: z
    .array(
      z.object({ id: id.optional(), name: text(80), subject: text(200), body: messageDocument }),
    )
    .max(30)
    .optional(),
  knownSolution: optionalText(5000),
};
export const causeInput = z.object({ ...causeFields, process: key });
export const causeUpdateInput = z.object(causeFields).partial();
export const mergeInput = z.object({ into: id });
export const mergeOutput = z.object({ moved: z.number() });

export const causeOutput = z.object({
  id: z.string(),
  code: z.string(),
  process: z.string(),
  step: maybe,
  title: z.string(),
  explanation: maybe,
  severity,
  firstResponseMinutes: z.number(),
  solutionMinutes: z.number(),
  requiredData: z.array(z.string()),
  resolver,
  resolverName: maybe,
  replies: z.array(savedReply),
  knownSolution: maybe,
  unclassified: z.boolean(),
  counts: z.object({
    open: z.number(),
    unanswered: z.number(),
    recent: z.number(),
    previous: z.number(),
    /** From opening to closing, of the ones closed in the last 90 days. */
    medianMinutes: z.number().nullable(),
    resolved: z.number(),
    reviewed: z.number(),
    matched: z.number(),
  }),
  days: z.array(z.object({ date: z.string(), count: z.number() })),
  /** The anonymous facts of the board over the last 30 days, most frequent first. */
  places: z.array(z.object({ facts, count: z.number() })),
});
export const causesOutput = z.object({ causes: z.array(causeOutput) });
export const causeDetailOutput = causeOutput.extend({
  replies: z.array(savedReply.extend({ uses: z.number() })),
  solutions: z.array(z.object({ text: z.string(), count: z.number() })),
  codes: z.array(z.string()),
});

export const imageOutput = z.object({ url: z.string() });

export type SupportOptionsData = z.infer<typeof optionsOutput>;
export type ProcessInfo = SupportOptionsData["processes"][number];
export type Board = z.infer<typeof boardOutput>;
export type TeamLoad = z.infer<typeof teamOutput>;
export type Card = Board["incidents"][number];
export type IncidentDetail = z.infer<typeof incidentOutput>;
export type IncidentEvent = IncidentDetail["events"][number];
export type ReplyPreview = z.infer<typeof previewOutput>;
export type GroupResult = z.infer<typeof groupReplyOutput>;
export type CauseInfo = z.infer<typeof causeOutput>;
export type CauseDetail = z.infer<typeof causeDetailOutput>;
export type SavedReplyInfo = z.infer<typeof savedReply>;
export type PersonMatches = z.infer<typeof peopleOutput>["people"];
