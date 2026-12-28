import {
  defineEndpoint,
  ForbiddenError,
  reply,
  UnauthorizedError,
  ValidationError,
} from "@quickben/core";
import { HttpError, readBytes } from "@quickben/core/http";

import { readBoard, readIncident, readOptions, readTeam } from "./board";
import { createCause, listCauses, mergeCauses, readCause, updateCause } from "./causes";
import { report } from "./errors";
import { IMAGE_MAX_BYTES, readImage, saveImage } from "./images";
import { readFile, receiveEmail } from "./inbox";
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
  setReview,
  setSeverity,
  setStatus,
} from "./incidents";
import { readPixel } from "./opens";
import { memberOf } from "./options";
import {
  clearDraft,
  outcomeOf,
  previewReply,
  readDraft,
  saveDraft,
  sendGroupReply,
  sendReply,
  sendTest,
} from "./replies";
import * as schemas from "./schemas";

import type { Level, SupportState } from "./options";
import type { StaffActor } from "./records";
import type {
  AnyEndpoint,
  EndpointAccessArgs,
  Quickben,
  QuickbenUser,
  RequestContext,
} from "@quickben/core";
import type { z } from "zod";

interface Call {
  readonly qb: Quickben;
  readonly user: QuickbenUser | null;
}

async function staff({ qb, user }: Call): Promise<StaffActor & { readonly email: string | null }> {
  if (!user) throw new UnauthorizedError();
  const { id, name, level, email = null } = await memberOf(qb, user);
  return { kind: "staff", id, name, level, email };
}

const ok = { ok: true } as const;
const tags = ["support"];

export function supportEndpoints(state: SupportState): AnyEndpoint[] {
  const only =
    (...allowed: Level[]) =>
    async ({ user, qb }: EndpointAccessArgs) =>
      user !== null &&
      (await state.team(qb)).some(({ id, level }) => id === user.id && allowed.includes(level));
  const base = { access: only("agent", "lead"), tags } as const;
  const forLeads = { access: only("lead"), tags } as const;

  const changed = async (
    { qb, ctx }: { readonly qb: Quickben; readonly ctx: RequestContext },
    operation: string,
    target: string | null,
  ) => {
    if (!ctx.user) return;
    try {
      await state.onChange?.({ operation, target, user: ctx.user, req: ctx.req }, qb);
    } catch (error) {
      // It is done: an error would make the person do it again.
      report(`onChange failed after ${operation}`, error);
    }
  };

  /** An endpoint that changes one record and answers `{ ok: true }`. */
  const edit = <S extends z.ZodType>(
    route: `${"PATCH" | "POST" | "PUT"} /support/${string}`,
    operationId: string,
    summary: string,
    body: S,
    work: (
      call: { readonly qb: Quickben; readonly id: string; readonly params: Record<string, string> },
      body: z.output<S>,
      actor: StaffActor,
    ) => Promise<void>,
    rules: typeof base = base,
  ) => {
    const [method, path] = route.split(" ") as ["PUT", string];
    return defineEndpoint({
      ...rules,
      method,
      path,
      operationId,
      summary,
      input: { body },
      output: schemas.okOutput,
      handler: async (call) => {
        const params = call.input.params as Record<string, string>;
        const id = params.id ?? "";
        await work({ qb: call.qb, id, params }, call.input.body, await staff(call));
        await changed(call, operationId, id);
        return ok;
      },
    });
  };

  const incidents = [
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/options",
      operationId: "support.options",
      summary: "Processes, channels, the team and what the forms offer",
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
      ...forLeads,
      method: "GET",
      path: "/support/team",
      operationId: "support.team",
      summary: "Open and overdue incidents of each person of the team",
      output: schemas.teamOutput,
      handler: ({ qb }) => readTeam(qb),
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
      handler: ({ qb, user, input }) => {
        if (!user) throw new UnauthorizedError();
        return readIncident(qb, input.params.id, user);
      },
    }),
    edit(
      "PUT /support/incidents/:id/assignee",
      "support.incident.assign",
      "Assign an incident, or leave it without anyone. An agent, only to themselves",
      schemas.assigneeInput,
      ({ qb, id }, { assignee }, actor) => assignIncident(qb, id, assignee, actor),
    ),
    edit(
      "PUT /support/incidents/:id/status",
      "support.incident.move",
      "Move an open incident",
      schemas.statusInput,
      ({ qb, id }, { status, wroteAt }, actor) => setStatus(qb, id, status, actor, wroteAt),
    ),
    edit(
      "PUT /support/incidents/:id/severity",
      "support.incident.severity",
      "Change the severity of an incident",
      schemas.severityInput,
      ({ qb, id }, { severity }, actor) => setSeverity(qb, id, severity, actor),
    ),
    edit(
      "PUT /support/incidents/:id/review",
      "support.incident.review",
      "Choose when to look again at an incident that waits",
      schemas.reviewInput,
      ({ qb, id }, { review }, actor) => setReview(qb, id, review, actor),
    ),
    edit(
      "PUT /support/incidents/:id/cause",
      "support.incident.cause",
      "Confirm the cause of an incident, or change it",
      schemas.confirmCauseInput,
      ({ qb, id }, { cause }, actor) => confirmCause(qb, id, cause, actor),
    ),
    edit(
      "PUT /support/incidents/:id/contact",
      "support.incident.contact",
      "Correct the email or the phone of the person",
      schemas.contactInput,
      ({ qb, id }, contact, actor) => setContact(qb, id, contact, actor),
    ),
    edit(
      "PUT /support/incidents/:id/data/:key",
      "support.incident.datum",
      "Write down a datum of the incident, or clear it",
      schemas.datumInput,
      ({ qb, id, params }, { value }, actor) => saveDatum(qb, id, params.key ?? "", value, actor),
    ),
    edit(
      "POST /support/incidents/:id/notes",
      "support.incident.note",
      "Write a note that only support reads",
      schemas.noteInput,
      async ({ qb, id }, { body }, actor) => {
        await addNote(qb, id, body, actor);
        const draft = await readDraft(qb, id, actor.id);
        if (draft?.channel === "note") await clearDraft(qb, id, actor.id);
      },
    ),
    edit(
      "POST /support/incidents/:id/handoff",
      "support.incident.handoff",
      "Hand an incident over to development or a provider, or take it back",
      schemas.handOffInput,
      ({ qb, id }, input, actor) => handOff(qb, id, input, actor),
    ),
    edit(
      "POST /support/incidents/:id/resolve",
      "support.incident.resolve",
      "Close an incident",
      schemas.resolveInput,
      ({ qb, id }, { reason, wroteAt }, actor) => closeIncident(qb, id, reason, actor, wroteAt),
    ),
    edit(
      "POST /support/incidents/:id/reopen",
      "support.incident.reopen",
      "Reopen a closed incident",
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
        const sent = await sendReply(call.qb, params.id, message, requestKey, actor);
        await changed(call, "support.reply.send", params.id);
        return { id: sent.id, state: outcomeOf(sent), error: sent.error };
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
        const { name, level } = await staff(call);
        if (ids.length > 1 && level !== "lead") throw new ForbiddenError("Only for the leads");
        return previewReply(call.qb, ids, message, name);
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
        const { email: to, ...actor } = await staff(call);
        if (!to) throw new ValidationError([{ path: "to", message: "You have no email address" }]);
        const result = await sendTest(call.qb, incident, message, { ...actor, to });
        return { to, error: result.status === "failed" ? result.error : null };
      },
    }),
    defineEndpoint({
      ...forLeads,
      method: "POST",
      path: "/support/replies",
      operationId: "support.reply.group",
      summary: "Write the same message to the people of several incidents",
      description:
        "`confirmedRecipients` is the number of people the user was shown: when it is another one now, nothing is sent. Repeating the same `batch` writes only to the people it did not reach yet.",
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
      path: "/support/images/:id",
      operationId: "support.image.read",
      summary: "An image of an email",
      tags,
      access: true,
      handler: ({ qb, input }) => readImage(qb, input.params.id),
    }),
  ];

  const { inbox } = state;
  const inbound = inbox && [
    defineEndpoint({
      method: "POST",
      path: "/support/inbound",
      operationId: "support.email.receive",
      summary: "An email for support, from the email provider",
      description:
        "`inbox.read` checks who sends the request. Every error is a `503`: after a `4xx`, some providers drop the email.",
      tags,
      access: true,
      output: schemas.receivedOutput,
      handler: async ({ qb, req }) => {
        try {
          return { result: await receiveEmail(qb, await inbox.read(req)) };
        } catch (error) {
          report("an email was not received", error);
          throw new HttpError(503, "INTERNAL", "The email was not received");
        }
      },
    }),
  ];

  const received = (inbox ?? state.files) && [
    defineEndpoint({
      ...base,
      method: "GET",
      path: "/support/incidents/:id/files/:file",
      operationId: "support.file.read",
      summary: "Download a file that the person sent",
      handler: ({ qb, input }) => readFile(qb, input.params.id, input.params.file),
    }),
  ];

  const opens = state.openTracking && [
    defineEndpoint({
      method: "GET",
      path: "/support/opens/:id",
      operationId: "support.email.open",
      summary: "The pixel of an email, which says that the person opened it",
      tags,
      access: true,
      handler: ({ qb, req, input }) => readPixel(qb, input.params.id, req),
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
      ...forLeads,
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
      "PATCH /support/causes/:id",
      "support.cause.update",
      "Edit a cause",
      schemas.causeUpdateInput,
      ({ qb, id }, fields) => updateCause(qb, id, fields),
      forLeads,
    ),
    defineEndpoint({
      ...forLeads,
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
  ];

  return [
    ...incidents,
    ...messages,
    ...(inbound ?? []),
    ...(received ?? []),
    ...(opens ?? []),
    ...catalog,
  ] as AnyEndpoint[];
}
