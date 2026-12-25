import { createAdminPage, handleAdminRequest } from "@quickben/admin";
import { connectionsAdmin } from "@quickben/plugin-connections/admin";
import { docReaderAdmin } from "@quickben/plugin-doc-reader/admin";
import { supportAdmin } from "@quickben/plugin-support/admin";
import { templatesAdmin } from "@quickben/plugin-templates/admin";
import { tenancyAdmin } from "@quickben/plugin-tenancy/admin";

import { betterAuthEnabled } from "@/lib/better-auth";
import { connectionsEnabled } from "@/lib/connections";
import { docReaderEnabled } from "@/lib/doc-reader";
import { supportEnabled } from "@/lib/support";
import { templatesEnabled } from "@/lib/templates";
import { tenancyEnabled } from "@/lib/tenancy";
import { organizationSections } from "@/lib/tenancy-sections";
import config from "@/quickben.config";

import type { AdminRequest } from "@quickben/admin";

// Defined here, next to the config import, so admin saves keep working right after a
// server restart or on a fresh serverless instance.
async function serverFunction(request: AdminRequest) {
  "use server";
  return handleAdminRequest(config, request);
}

export default createAdminPage(config, {
  serverFunction,
  extensions: [
    ...(tenancyEnabled ? [tenancyAdmin(config, { sections: organizationSections })] : []),
    ...(connectionsEnabled ? [connectionsAdmin(config)] : []),
    ...(templatesEnabled
      ? [templatesAdmin(config, { pages: ["templates", "brand", "emails"] })]
      : []),
    ...(docReaderEnabled ? [docReaderAdmin(config)] : []),
    ...(supportEnabled ? [supportAdmin()] : []),
  ],
  signInHref: betterAuthEnabled ? "/sign-in" : undefined,
});
