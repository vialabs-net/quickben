import { defineCollection, fields as f } from "@quickben/core";
import { z } from "zod";

import {
  actionStates,
  actorKinds,
  eventTypes,
  permissionModes,
  resolvers,
  severities,
  statuses,
} from "./records";

export const CAUSES = "support-causes";
export const INCIDENTS = "support-incidents";
export const EVENTS = "support-events";
export const ACTIONS = "support-actions";
export const PERMISSIONS = "support-permissions";

/** Slugs of the collections the plugin adds. */
export const SUPPORT_COLLECTIONS = [CAUSES, INCIDENTS, EVENTS, ACTIONS, PERMISSIONS] as const;

// The rules between incidents, events and actions are in the plugin's functions, so nothing
// reads or writes these collections directly: only server code with `overrideAccess`.
const closed = {
  read: () => false,
  create: () => false,
  update: () => false,
  delete: () => false,
};
const hidden = { hidden: true };
const object = z.record(z.string(), z.unknown());
const list = z.array(z.string());

export const causes = defineCollection({
  slug: CAUSES,
  fields: {
    code: f.text({ required: true, unique: true }),
    process: f.text({ required: true, index: true }),
    step: f.text(),
    title: f.text({ required: true }),
    explanation: f.textarea(),
    severity: f.select({ options: severities, required: true, default: "normal" }),
    firstResponseMinutes: f.number({ integer: true, required: true }),
    solutionMinutes: f.number({ integer: true, required: true }),
    requiredData: f.json({ schema: list, required: true, default: [] }),
    resolver: f.select({ options: resolvers, required: true, default: "support" }),
    resolverName: f.text(),
    replies: f.json({ schema: z.array(object), required: true, default: [] }),
    knownSolution: f.textarea(),
    unclassified: f.boolean({ required: true, default: false }),
    mergedInto: f.text({ index: true }),
  },
  access: closed,
  admin: hidden,
});

export const incidents = defineCollection({
  slug: INCIDENTS,
  fields: {
    number: f.number({ integer: true, required: true, unique: true }),
    process: f.text({ required: true, index: true }),
    step: f.text(),
    stepSince: f.datetime(),
    status: f.select({ options: statuses, required: true, default: "new", index: true }),
    severity: f.select({ options: severities, required: true, default: "normal" }),
    level: f.number({ integer: true, required: true, default: 1 }),
    resolver: f.select({ options: resolvers, required: true, default: "support" }),
    resolverName: f.text(),
    summary: f.text(),
    cause: f.relation({ to: CAUSES, required: true, index: true }),
    detectedCause: f.relation({ to: CAUSES }),
    confirmedCause: f.relation({ to: CAUSES }),
    subject: f.text({ required: true, index: true }),
    person: f.text({ index: true }),
    origin: f.text(),
    name: f.text(),
    email: f.text(),
    phone: f.text(),
    contact: f.json({ schema: object }),
    facts: f.json({ schema: object, required: true, default: {} }),
    openedFacts: f.json({ schema: object, required: true, default: {} }),
    related: f.json({ schema: z.object({ type: z.string(), id: z.string() }) }),
    data: f.json({ schema: object, required: true, default: {} }),
    deadlines: f.json({ schema: object, required: true, default: {} }),
    dueAt: f.datetime({ index: true }),
    undelivered: f.boolean({ required: true, default: false }),
    usedReplies: f.json({ schema: list, required: true, default: [] }),
    assignee: f.text({ index: true }),
    assigneeName: f.text(),
    // One open incident for each process, cause and subject. Empty once it is resolved.
    openKey: f.text({ unique: true }),
    // The incident that follows a track of a detector.
    detectionKey: f.text({ unique: true }),
    // The problem it was last seen with.
    signalKey: f.text(),
    openedAt: f.datetime({ required: true, index: true }),
    resolvedAt: f.datetime({ index: true }),
    resolvedBy: f.select({ options: actorKinds }),
    resolution: f.json({ schema: object }),
    reopened: f.number({ integer: true, required: true, default: 0 }),
    revision: f.number({ integer: true, required: true, default: 0 }),
  },
  access: closed,
  admin: hidden,
});

export const events = defineCollection({
  slug: EVENTS,
  fields: {
    // `<incident>:<revision>:<position>`: two changes of one revision cannot both be saved.
    key: f.text({ required: true, unique: true }),
    incident: f.relation({ to: INCIDENTS, required: true, index: true }),
    type: f.select({ options: eventTypes, required: true }),
    actor: f.select({ options: actorKinds, required: true }),
    actorId: f.text(),
    actorName: f.text(),
    data: f.json({ schema: object, required: true, default: {} }),
    body: f.textarea(),
    at: f.datetime({ required: true }),
  },
  access: closed,
  admin: hidden,
});

export const actions = defineCollection({
  slug: ACTIONS,
  fields: {
    // The request that created it: repeating the request finds it.
    key: f.text({ required: true, unique: true }),
    incident: f.relation({ to: INCIDENTS, required: true, index: true }),
    type: f.text({ required: true }),
    state: f.select({ options: actionStates, required: true, index: true }),
    batch: f.text({ index: true }),
    author: f.select({ options: actorKinds, required: true }),
    authorId: f.text(),
    authorName: f.text(),
    approvedBy: f.text(),
    recipient: f.text(),
    content: f.json({ schema: object, required: true }),
    providerId: f.text(),
    error: f.textarea(),
    expiresAt: f.datetime(),
    startedAt: f.datetime(),
    finishedAt: f.datetime(),
  },
  access: closed,
  admin: hidden,
});

export const permissions = defineCollection({
  slug: PERMISSIONS,
  fields: {
    // `<process>|<action>`
    key: f.text({ required: true, unique: true }),
    process: f.text({ required: true }),
    action: f.text({ required: true }),
    mode: f.select({ options: permissionModes, required: true }),
    updatedBy: f.text(),
  },
  access: closed,
  admin: hidden,
});
