/** Shapes of the API, for validation, OpenAPI and the types of the screens. */
import { z } from "zod";

import { reviews } from "./deadlines";
import { messageDocument } from "./document";
import { supportIcons } from "./options";
import {
  actionStates,
  actorKinds,
  deadlineKinds,
  eventTypes,
  resolvers,
  severities,
  statuses,
} from "./records";
import { exclusions } from "./replies";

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
  user: z.object({
    id: z.string(),
    name: z.string(),
    email: z.string().nullable(),
  }),
  /** Who finds the problems, inside a sentence. */
  detector: localized,
  processes: z.array(
    z.object({
      id: z.string(),
      label: localized,
      board: z.enum(["steps", "status"]),
      /** Its cases are about the app, not about a person. */
      system: z.boolean(),
      steps: z.array(
        z.object({
          id: z.string(),
          label: localized,
          rule: localized.nullable(),
          hidden: z.boolean(),
        }),
      ),
    }),
  ),
  staff: z.array(z.object({ id: z.string(), name: z.string() })),
  data: z.array(z.object({ key: z.string(), label: localized, ask: localized.nullable() })),
  facts: z.array(
    z.object({
      key: z.string(),
      label: localized,
      values: z.record(z.string(), named),
      card: z.boolean(),
      filter: z.boolean(),
      section: z.union([localized, z.literal(false)]).nullable(),
    }),
  ),
  origins: z.record(z.string(), named),
  variables: z.array(z.object({ key: z.string(), label: localized })),
  /** Places the buttons of the emails can open. */
  links: z.array(z.object({ label: localized, url: z.string() })),
  /** Minutes of a day of support, or `null` when it never closes. */
  workday: z.number().nullable(),
  terms: z.record(severity, z.object({ firstResponseMinutes: minutes, solutionMinutes: minutes })),
  /** The email that tells a person their case is solved. */
  closing: z.object({ subject: z.string(), body: messageDocument }).nullable(),
  channels: z.array(
    z.object({
      id: z.string(),
      label: localized,
      format: z.enum(["email", "text"]),
      group: z.boolean(),
      notice: localized.nullable(),
    }),
  ),
  /** People can be searched to open an incident by hand. */
  people: z.boolean(),
  /** Images can be uploaded. */
  images: z.boolean(),
  /** Of the emails. */
  brand: z.object({ name: z.string(), color: z.string() }),
});

const cardFields = {
  id: z.string(),
  number: z.number(),
  process: z.string(),
  step: z.string().nullable(),
  status: z.enum(statuses),
  severity,
  level: z.number(),
  resolver,
  resolverName: z.string().nullable(),
  summary: z.string().nullable(),
  cause: z.object({
    id: z.string(),
    title: z.string(),
    unclassified: z.boolean(),
    confirmed: z.boolean(),
  }),
  name: z.string().nullable(),
  email: z.string().nullable(),
  origin: z.string().nullable(),
  facts,
  /** Facts support has to see. */
  warnings: z.array(z.object({ key: z.string(), label: localized, hint: localized.nullable() })),
  /** The channel of the last message, when it did not arrive. */
  undelivered: z.string().nullable(),
  /** It closed because the person got through. */
  closedAlone: z.boolean(),
  assignee: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
  deadline: z.object({ kind: deadlineKind, dueAt: z.string(), overdue: z.boolean() }).nullable(),
  openedAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().nullable(),
  reopened: z.number(),
};

export const boardOutput = z.object({
  /** Open incidents and the ones resolved today. */
  incidents: z.array(
    z.object({
      ...cardFields,
      /** Phone and data, to search by them. */
      terms: z.array(z.string()),
    }),
  ),
  /** More than the incidents returned when there are too many. */
  total: z.number(),
});

const related = z.object({
  id: z.string(),
  number: z.number(),
  process: z.string(),
  status: z.enum(statuses),
  cause: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  openedAt: z.string(),
});

const draftFields = {
  channel: key,
  subject: z.string().max(200).optional(),
  body: messageDocument,
  reply: id.nullish(),
};

export const incidentOutput = z.object({
  ...cardFields,
  cause: cardFields.cause.extend({
    code: z.string(),
    explanation: z.string().nullable(),
    knownSolution: z.string().nullable(),
    replies: z.array(savedReply),
  }),
  detectedCause: z.object({ id: z.string(), title: z.string() }).nullable(),
  phone: z.string().nullable(),
  person: z.object({
    href: z.string().nullable(),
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
      href: z.string().nullable(),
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
      at: z.string().nullable(),
    }),
  ),
  deadlines: z.array(
    z.object({
      kind: deadlineKind,
      dueAt: z.string(),
      metAt: z.string().nullable(),
      missedAt: z.string().nullable(),
    }),
  ),
  /** When each choice would bring the case back. */
  reviews: z.array(z.object({ review: z.enum(reviews), at: z.string() })),
  data: z.array(
    z.object({
      key: z.string(),
      required: z.boolean(),
      value: z.string().nullable(),
      source: z.enum(["staff", "system"]).nullable(),
      note: z.string().nullable(),
      requestedAt: z.string().nullable(),
      providedAt: z.string().nullable(),
    }),
  ),
  events: z.array(
    z.object({
      id: z.string(),
      type: z.enum(eventTypes),
      actor: z.enum(actorKinds),
      actorName: z.string().nullable(),
      data: z.record(z.string(), z.unknown()),
      body: z.string().nullable(),
      at: z.string(),
    }),
  ),
  /** Other people stopped by the same cause. */
  sameCause: z.object({ count: z.number(), incidents: z.array(related) }),
  /** Every other incident of the same person. */
  otherIncidents: z.array(related),
  channels: z.array(
    z.object({
      id: z.string(),
      address: z.string().nullable(),
      /** Why it cannot be used now. */
      reason: localized.nullable(),
    }),
  ),
  variables: z.record(z.string(), z.string()),
  /** What the user was writing. */
  draft: z
    .object({
      ...draftFields,
      subject: z.string(),
      reply: z.string().nullable(),
      savedAt: z.string(),
    })
    .nullable(),
  /** The last message, when it did not arrive. */
  failed: z
    .object({
      channel: z.string(),
      subject: z.string(),
      body: messageDocument,
      reply: z.string().nullable(),
      requests: z.array(z.string()),
      recipient: z.string().nullable(),
      error: z.string().nullable(),
      /** The provider refused the address. */
      bounced: z.boolean(),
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
export const statusInput = z.object({ status: z.enum(["new", "in_progress", "waiting"]) });
export const reviewInput = z.object({ review: z.enum(reviews) });
export const severityInput = z.object({ severity });
export const confirmCauseInput = z.object({ cause: id });
export const noteInput = z.object({ body: text(5000) });
export const reasonInput = z.object({ reason: text(500) });
export const datumInput = z.object({ value: text(500).nullable() });
export const handOffInput = z.object({
  resolver,
  name: z.string().trim().max(120).optional(),
  note: text(5000),
});
export const contactInput = z
  .object({ email: text(200), phone: text(40) })
  .partial()
  .refine(({ email, phone }) => email ?? phone, "Give an email or a phone");
export const draftInput = z.object(draftFields);

const reply = {
  channel: key,
  subject: z.string().trim().max(200).optional(),
  body: messageDocument,
  requests: z.array(key).max(20).optional(),
  reply: id.nullish(),
};
const incidentIds = z.array(id).min(1).max(1000);
export const replyInput = z.object({ ...reply, requestKey });
export const previewInput = z.object({
  ...reply,
  incidents: incidentIds,
  /** Whose message to show. Default: the first one who gets it. */
  sample: id.optional(),
});
export const testInput = z.object({ ...reply, incident: id });
export const testOutput = z.object({ to: z.string(), error: z.string().nullable() });
export const groupReplyInput = z.object({
  ...reply,
  incidents: incidentIds,
  batch: requestKey,
  confirmedRecipients: z.int().min(1),
});

export const replyOutput = z.object({
  id: z.string(),
  state: z.enum(actionStates),
  error: z.string().nullable(),
});
export const previewOutput = z.object({
  recipients: z.array(
    z.object({
      id: z.string(),
      number: z.number(),
      name: z.string().nullable(),
      email: z.string().nullable(),
    }),
  ),
  excluded: z.array(
    z.object({
      id: z.string(),
      number: z.number(),
      name: z.string().nullable(),
      reason: z.enum(exclusions),
      /** Names of the variables without a value. */
      missing: z.array(z.string()),
    }),
  ),
  /** The message as the first person gets it. */
  sample: z
    .object({ name: z.string(), subject: z.string(), html: z.string(), text: z.string() })
    .nullable(),
});
export const groupReplyOutput = z.object({
  batch: z.string(),
  sent: z.number(),
  failed: z.array(z.object({ incident: z.string(), error: z.string().nullable() })),
  pending: z.number(),
});

export const peopleQuery = z.object({ search: z.string().max(120).default("") });
export const peopleOutput = z.object({
  people: z.array(
    z.object({ id: z.string(), name: z.string().nullable(), detail: z.string().nullable() }),
  ),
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
  step: z.string().nullable(),
  title: z.string(),
  explanation: z.string().nullable(),
  severity,
  firstResponseMinutes: z.number(),
  solutionMinutes: z.number(),
  requiredData: z.array(z.string()),
  resolver,
  resolverName: z.string().nullable(),
  replies: z.array(savedReply),
  knownSolution: z.string().nullable(),
  unclassified: z.boolean(),
  counts: z.object({
    open: z.number(),
    /** Open, and nobody wrote to the person yet. */
    unanswered: z.number(),
    recent: z.number(),
    previous: z.number(),
    medianMinutes: z.number().nullable(),
    /** How many the median counts. */
    resolved: z.number(),
    reviewed: z.number(),
    matched: z.number(),
  }),
  /** Cases of each of the last 30 days, today last. */
  days: z.array(z.object({ date: z.string(), count: z.number() })),
  /** The anonymous facts of the board over the last 30 days, most frequent first. */
  places: z.array(z.object({ facts, count: z.number() })),
});
export const causesOutput = z.object({ causes: z.array(causeOutput) });
export const causeDetailOutput = causeOutput.extend({
  /** With how many people got each one. */
  replies: z.array(savedReply.extend({ uses: z.number() })),
  /** What closed its cases, most frequent first. */
  solutions: z.array(z.object({ text: z.string(), count: z.number() })),
  /** Codes of the causes merged into this one. */
  codes: z.array(z.string()),
});

export const imageOutput = z.object({ url: z.string() });

export type SupportOptionsData = z.infer<typeof optionsOutput>;
export type ProcessInfo = SupportOptionsData["processes"][number];
export type Board = z.infer<typeof boardOutput>;
export type Card = Board["incidents"][number];
export type IncidentDetail = z.infer<typeof incidentOutput>;
export type IncidentEvent = IncidentDetail["events"][number];
export type RelatedIncident = IncidentDetail["otherIncidents"][number];
export type ReplyPreview = z.infer<typeof previewOutput>;
export type GroupResult = z.infer<typeof groupReplyOutput>;
export type CauseInfo = z.infer<typeof causeOutput>;
export type CauseDetail = z.infer<typeof causeDetailOutput>;
export type SavedReplyInfo = z.infer<typeof savedReply>;
export type CauseFields = z.infer<typeof causeInput>;
export type PersonMatches = z.infer<typeof peopleOutput>["people"];
