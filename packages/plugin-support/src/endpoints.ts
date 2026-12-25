import { defineEndpoint, reply, UnauthorizedError, ValidationError } from "@quickben/core";
import { readBytes } from "@quickben/core/http";

import { readBoard, readIncident, readOptions, userEmail, userName } from "./board";
import { createCause, listCauses, mergeCauses, readCause, updateCause } from "./causes";
import { IMAGE_MAX_BYTES, readImage, saveImage } from "./images";
import {
  addNote,
  assignIncident,
  closeIncident,
  confirmCause,
  createIncident,
  handOff,
  openAgain,
  saveDatum,
  setContact,
  setSeverity,
  setStatus,
} from "./incidents";
import { listPermissions, setPermission } from "./permissions";
import {
  clearDraft,
  previewReply,
  readDraft,
  saveDraft,
  sendGroupReply,
  sendReply,
  sendTest,
} from "./replies";
import * as schemas from "./schemas";

import type { SupportState } from "./options";
import type { StaffActor } from "./records";
import type {
  AnyEndpoint,
  EndpointAccessArgs,
  EndpointDefinition,
  Quickben,
  QuickbenUser,
  RequestContext,
} from "@quickben/core";
import type { z } from "zod";

interface Call {
  readonly qb: Quickben;
  readonly user: QuickbenUser | null;
}

/** The user as the author of what they do. */
async function staff({ qb, user }: Call): Promise<StaffActor> {
  if (!user) throw new UnauthorizedError();
  return { kind: "staff", id: user.id, name: await userName(qb, user) };
}

const ok = { ok: true } as const;
const tags = ["support"];

export function supportEndpoints(state: SupportState): AnyEndpoint[] {
  const access = ({ user }: EndpointAccessArgs) => user !== null && state.canUse(user);
  const canManage = ({ user }: EndpointAccessArgs) =>
    user !== null && state.canUse(user) && state.canManage(user);
  const base = { access, tags } as const;

  /** Tell the app about a change, for its audit log. */
  const changed = async (
    { qb, ctx }: { readonly qb: Quickben; readonly ctx: RequestContext },
    operation: string,
    target: string | null,
  ) => {
    if (ctx.user) await state.onChange?.({ operation, target, user: ctx.user, req: ctx.req }, qb);
  };

  /** An endpoint that changes one record and answers `{ ok: true }`. */
  const edit = <const P extends string, S extends z.ZodType>(
    route: Pick<EndpointDefinition<P, object, undefined>, "method" | "path"> & {
      readonly operationId: string;
      readonly summary: string;
    },
    body: S,
    work: (
      call: { readonly qb: Quickben; readonly id: string; readonly params: Record<string, string> },
      body: z.output<S>,
      actor: StaffActor,
    ) => Promise<void>,
  ) =>
    defineEndpoint({
      ...base,
      ...route,
      input: { body },
      output: schemas.okOutput,
      handler: async (call) => {
        const params = call.input.params as Record<string, string>;
        const id = params.id ?? "";
        await work({ qb: call.qb, id, params }, call.input.body, await staff(call));
        await changed(call, route.operationId, id);
        return ok;
      },
    });

  const incidents = [
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/options",
      operationId: "support.options",
      summary: "Processes, channels, staff and what the forms offer",
      output: schemas.optionsOutput,
      handler: ({ qb, user }) => {
        if (!user) throw new UnauthorizedError();
        return readOptions(qb, user);
      },
    }),
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/board",
      operationId: "support.board",
      summary: "Open incidents and the ones resolved today",
      output: schemas.boardOutput,
      handler: ({ qb }) => readBoard(qb),
    }),
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/people",
      operationId: "support.people",
      summary: "People to open an incident for",
      input: { query: schemas.peopleQuery },
      output: schemas.peopleOutput,
      handler: async ({ qb, input }) => {
        const term = input.query.search.trim();
        const found = term.length < 3 ? [] : await state.people?.search(term, qb);
        return {
          people: (found ?? []).map(({ id, name, detail = null }) => ({ id, name, detail })),
        };
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/incidents",
      operationId: "support.incident.create",
      summary: "Open an incident by hand",
      input: { body: schemas.newIncidentInput },
      output: { 201: schemas.createdOutput.extend({ number: schemas.count }) },
      handler: async (call) => {
        const { id, number } = await createIncident(call.qb, call.input.body, await staff(call));
        await changed(call, "support.incident.create", id);
        return reply(201, { id, number });
      },
    }),
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/incidents/:id",
      operationId: "support.incident.read",
      summary: "One incident with its history, its data and the draft of the user",
      output: schemas.incidentOutput,
      handler: async (call) => readIncident(call.qb, call.input.params.id, await staff(call)),
    }),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/assignee",
        operationId: "support.incident.assign",
        summary: "Assign an incident, or leave it without anyone",
      },
      schemas.assigneeInput,
      ({ qb, id }, { assignee }, actor) => assignIncident(qb, id, assignee, actor),
    ),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/status",
        operationId: "support.incident.move",
        summary: "Move an open incident",
      },
      schemas.statusInput,
      ({ qb, id }, { status }, actor) => setStatus(qb, id, status, actor),
    ),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/severity",
        operationId: "support.incident.severity",
        summary: "Change the severity of an incident",
      },
      schemas.severityInput,
      ({ qb, id }, { severity }, actor) => setSeverity(qb, id, severity, actor),
    ),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/cause",
        operationId: "support.incident.cause",
        summary: "Confirm the cause of an incident, or change it",
      },
      schemas.confirmCauseInput,
      ({ qb, id }, { cause }, actor) => confirmCause(qb, id, cause, actor),
    ),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/contact",
        operationId: "support.incident.contact",
        summary: "Correct the email or the phone of the person",
      },
      schemas.contactInput,
      ({ qb, id }, contact, actor) => setContact(qb, id, contact, actor),
    ),
    edit(
      {
        method: "PUT",
        path: "/support/incidents/:id/data/:key",
        operationId: "support.incident.datum",
        summary: "Write down a datum of the incident, or clear it",
      },
      schemas.datumInput,
      ({ qb, id, params }, { value }, actor) => saveDatum(qb, id, params.key ?? "", value, actor),
    ),
    edit(
      {
        method: "POST",
        path: "/support/incidents/:id/notes",
        operationId: "support.incident.note",
        summary: "Write a note that only support reads",
      },
      schemas.noteInput,
      async ({ qb, id }, { body }, actor) => {
        await addNote(qb, id, body, actor);
        const draft = await readDraft(qb, id, actor.id);
        if (draft?.channel === "note") await clearDraft(qb, id, actor.id);
      },
    ),
    edit(
      {
        method: "POST",
        path: "/support/incidents/:id/handoff",
        operationId: "support.incident.handoff",
        summary: "Hand an incident over to development or a provider, or take it back",
      },
      schemas.handOffInput,
      ({ qb, id }, input, actor) => handOff(qb, id, input, actor),
    ),
    edit(
      {
        method: "POST",
        path: "/support/incidents/:id/resolve",
        operationId: "support.incident.resolve",
        summary: "Close an incident",
      },
      schemas.reasonInput,
      ({ qb, id }, { reason }, actor) => closeIncident(qb, id, reason, actor),
    ),
    edit(
      {
        method: "POST",
        path: "/support/incidents/:id/reopen",
        operationId: "support.incident.reopen",
        summary: "Reopen a closed incident",
      },
      schemas.reasonInput,
      ({ qb, id }, { reason }, actor) => openAgain(qb, id, reason, actor),
    ),
  ];

  const messages = [
    defineEndpoint({
      ...base,
      method: "PUT",
      path: "/support/incidents/:id/draft",
      operationId: "support.draft.save",
      summary: "Keep what the user is writing",
      input: { body: schemas.draftInput },
      output: schemas.okOutput,
      handler: async (call) => {
        await saveDraft(call.qb, call.input.params.id, call.input.body, await staff(call));
        return ok;
      },
    }),
    defineEndpoint({
      ...base,
      method: "DELETE",
      path: "/support/incidents/:id/draft",
      operationId: "support.draft.discard",
      summary: "Discard what the user was writing",
      output: schemas.okOutput,
      handler: async ({ qb, input, user }) => {
        await clearDraft(qb, input.params.id, user?.id ?? "");
        return ok;
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/incidents/:id/replies",
      operationId: "support.reply.send",
      summary: "Write to the person",
      description: "Repeating the same `requestKey` does not write twice.",
      input: { body: schemas.replyInput },
      output: schemas.replyOutput,
      handler: async (call) => {
        const { params, body } = call.input;
        const { requestKey, ...message } = body;
        const actor = await staff(call);
        const {
          id,
          state: result,
          error,
        } = await sendReply(call.qb, params.id, message, requestKey, actor);
        await changed(call, "support.reply.send", params.id);
        return { id, state: result, error };
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/replies/preview",
      operationId: "support.reply.preview",
      summary: "The message as it will arrive, and who gets it",
      input: { body: schemas.previewInput },
      output: schemas.previewOutput,
      handler: async (call) => {
        const { incidents: ids, ...message } = call.input.body;
        return previewReply(call.qb, ids, message, (await staff(call)).name);
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/replies/test",
      operationId: "support.reply.test",
      summary: "Send a message to the user who writes it",
      input: { body: schemas.testInput },
      output: schemas.testOutput,
      handler: async (call) => {
        const { incident, ...message } = call.input.body;
        const actor = await staff(call);
        const to = call.user && (await userEmail(call.qb, call.user));
        if (!to) throw new ValidationError([{ path: "to", message: "You have no email address" }]);
        const result = await sendTest(call.qb, incident, message, { ...actor, to });
        return { to, error: result.status === "failed" ? result.error : null };
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/replies",
      operationId: "support.reply.group",
      summary: "Write the same message to the people of several incidents",
      description:
        "`confirmedRecipients` is the number of people the user was shown: when it is another one now, nothing is sent. Repeating the same `batch` finishes it.",
      input: { body: schemas.groupReplyInput },
      output: schemas.groupReplyOutput,
      handler: async (call) => {
        const { incidents: ids, ...message } = call.input.body;
        const result = await sendGroupReply(call.qb, ids, message, await staff(call));
        await changed(call, "support.reply.group", message.batch);
        return result;
      },
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/images",
      operationId: "support.image.upload",
      summary: "Keep an image for the emails",
      description: "The body is the image: PNG, JPEG or GIF.",
      output: { 201: schemas.imageOutput },
      handler: async ({ qb, req }) =>
        reply(201, await saveImage(qb, await readBytes(req, IMAGE_MAX_BYTES))),
    }),
    defineEndpoint({
      method: "GET",
      path: "/support/images/:name",
      operationId: "support.image.read",
      summary: "An image of an email",
      tags,
      access: true,
      handler: ({ qb, input }) => readImage(qb, input.params.name),
    }),
  ];

  const catalog = [
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/causes",
      operationId: "support.cause.list",
      summary: "The catalog of causes with its figures",
      output: schemas.causesOutput,
      handler: async ({ qb }) => ({
        causes: (await listCauses(qb)).map((cause) => schemas.causeOutput.parse(cause)),
      }),
    }),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/causes",
      operationId: "support.cause.create",
      summary: "Add a cause",
      input: { body: schemas.causeInput },
      output: { 201: schemas.createdOutput },
      handler: async (call) => {
        const { id } = await createCause(call.qb, call.input.body);
        await changed(call, "support.cause.create", id);
        return reply(201, { id });
      },
    }),
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/causes/:id",
      operationId: "support.cause.read",
      summary: "A cause, how its cases were solved and how often each reply was sent",
      output: schemas.causeDetailOutput,
      handler: async ({ qb, input }) =>
        schemas.causeDetailOutput.parse(await readCause(qb, input.params.id)),
    }),
    edit(
      {
        method: "PATCH",
        path: "/support/causes/:id",
        operationId: "support.cause.update",
        summary: "Edit a cause",
      },
      schemas.causeUpdateInput,
      ({ qb, id }, fields) => updateCause(qb, id, fields),
    ),
    defineEndpoint({
      ...base,
      method: "POST",
      path: "/support/causes/:id/merge",
      operationId: "support.cause.merge",
      summary: "Move the incidents of a cause to another one",
      input: { body: schemas.mergeInput },
      output: schemas.mergeOutput,
      handler: async (call) => {
        const { params, body } = call.input;
        const result = await mergeCauses(call.qb, params.id, body.into, await staff(call));
        await changed(call, "support.cause.merge", params.id);
        return result;
      },
    }),
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/permissions",
      operationId: "support.permission.list",
      summary: "What an automated agent may do in each process",
      output: schemas.permissionsOutput,
      handler: async ({ qb }) => ({ processes: await listPermissions(qb) }),
    }),
    defineEndpoint({
      ...base,
      access: canManage,
      method: "PUT",
      path: "/support/permissions/:process/:action",
      operationId: "support.permission.update",
      summary: "Change what an automated agent may do",
      input: { body: schemas.permissionInput },
      output: schemas.okOutput,
      handler: async (call) => {
        const { params, body } = call.input;
        if (!call.user) throw new UnauthorizedError();
        await setPermission(call.qb, params.process, params.action, body.mode, call.user);
        await changed(call, "support.permission.update", `${params.process}|${params.action}`);
        return ok;
      },
    }),
  ];

  return [...incidents, ...messages, ...catalog] as AnyEndpoint[];
}
