import { defineEndpoint, NotFoundError, reply } from "@quickben/core";
import { z } from "zod";

import { asContent } from "./content";
import { sampleOf } from "./emails";
import { VERSIONS } from "./options";
import { deliver } from "./send-email";
import { canManage, getTemplateKind } from "./service";

/** "Send me a test": unsaved content with the samples, to the signed-in user and nobody else. */
export const testEndpoint = defineEndpoint({
  method: "POST",
  path: "/email-templates/:kind/test",
  operationId: "testEmailTemplate",
  summary: "Send yourself a test of an email",
  tags: ["templates"],
  input: { body: z.object({ content: z.unknown() }) },
  output: { 200: z.object({ to: z.string() }), 502: z.object({ detail: z.string() }) },
  access: ({ qb, ctx }) => canManage(qb, VERSIONS, ctx),
  handler: async ({ qb, input, user }) => {
    const { email } = getTemplateKind(qb, input.params.kind);
    if (!email) throw new NotFoundError(`"${input.params.kind}" is not an email`);
    const to = user?.email ?? "";
    const result = await deliver(qb, to, sampleOf(asContent(input.body.content), email));
    return result.status === "sent" ? reply(200, { to }) : reply(502, { detail: result.detail });
  },
});
