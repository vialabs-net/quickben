/** Shapes of the API, for validation, OpenAPI and the types of the screens. */
import { z } from "zod";

import { messageDocument } from "./document";
import {
  actionStates,
  actorKinds,
  deadlineKinds,
  eventTypes,
  permissionModes,
  resolvers,
  severities,
  statuses,
} from "./records";

const localized = z.union([z.string(), z.record(z.string(), z.string())]);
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

const severity = z.enum(severities);
const resolver = z.enum(resolvers);
const deadlineKind = z.enum(deadlineKinds);

export const count = z.number();
export const okOutput = z.object({ ok: z.literal(true) });
export const createdOutput = z.object({ id: z.string() });

export const optionsOutput = z.object({
  user: z.object({ id: z.string(), name: z.string(), canManage: z.boolean() }),
  processes: z.array(
    z.object({
      id: z.string(),
      label: localized,
      board: z.enum(["steps", "status"]),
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
  data: z.array(z.object({ key: z.string(), label: localized })),
  facts: z.array(
    z.object({
      key: z.string(),
      label: localized,
      values: z.record(z.string(), localized),
      card: z.boolean(),
      filter: z.boolean(),
    }),
  ),
  origins: z.record(z.string(), localized),
  variables: z.array(z.object({ key: z.string(), label: localized })),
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
  groupLimit: z.number(),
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
};

export const incidentOutput = z.object({
  ...cardFields,
  cause: cardFields.cause.extend({
    code: z.string(),
    explanation: z.string().nullable(),
    knownSolution: z.string().nullable(),
    replySubject: z.string().nullable(),
    replyBody: messageDocument.nullable(),
  }),
  detectedCause: z.object({ id: z.string(), title: z.string() }).nullable(),
  phone: z.string().nullable(),
  person: z.object({
    href: z.string().nullable(),
    lines: z.array(z.object({ label: localized, value: z.string(), note: localized.nullable() })),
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
  draft: z.object({ ...draftFields, subject: z.string(), savedAt: z.string() }).nullable(),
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
export const draftInput = z.object(draftFields);

const reply = {
  channel: key,
  subject: z.string().trim().max(200).optional(),
  body: messageDocument,
  requests: z.array(key).max(20).optional(),
};
const incidentIds = z.array(id).min(1).max(1000);
export const replyInput = z.object({ ...reply, requestKey });
export const previewInput = z.object({ ...reply, incidents: incidentIds });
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
      reason: z.enum(["resolved", "unreachable", "repeated"]),
    }),
  ),
  /** The message as the first person gets it. */
  sample: z.object({ subject: z.string(), html: z.string(), text: z.string() }).nullable(),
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
  replySubject: optionalText(200),
  replyBody: messageDocument.nullish(),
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
  replySubject: z.string().nullable(),
  replyBody: messageDocument.nullable(),
  knownSolution: z.string().nullable(),
  unclassified: z.boolean(),
  counts: z.object({
    open: z.number(),
    recent: z.number(),
    previous: z.number(),
    medianMinutes: z.number().nullable(),
    reviewed: z.number(),
    matched: z.number(),
  }),
  /** The anonymous facts most recent incidents share. `share` is from 0 to 1. */
  main: z.object({ facts, share: z.number() }).nullable(),
});
export const causesOutput = z.object({ causes: z.array(causeOutput) });

export const permissionsOutput = z.object({
  processes: z.array(
    z.object({
      process: z.string(),
      label: localized,
      actions: z.array(
        z.object({
          action: z.string(),
          label: localized,
          personOnly: z.boolean(),
          mode: z.enum(permissionModes),
        }),
      ),
    }),
  ),
});
export const permissionInput = z.object({ mode: z.enum(permissionModes) });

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
export type CauseFields = z.infer<typeof causeInput>;
export type PersonMatches = z.infer<typeof peopleOutput>["people"];
