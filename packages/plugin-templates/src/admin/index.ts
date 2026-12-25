import { emailEditorMessages } from "../email/editor";
import { BRANDS } from "../options";

import { normalizeBasePath } from "./base-path";
import { createBrandPage } from "./brand-page";
import { templatesMessages } from "./messages";
import { registerTemplatesAdmin } from "./registry";
import { createTemplatesPage } from "./templates-page";

import type { AdminExtension, AdminI18n, AdminText } from "@quickben/admin";
import type { QuickbenConfig } from "@quickben/core";

/** Options of {@link templatesAdmin}. */
export interface TemplatesAdminOptions {
  /** Same as `createAdminPage`'s `basePath`. Default `/admin`. */
  basePath?: string;
  /**
   * Where the browser reaches the API: "Send me a test" calls an endpoint of the plugin.
   * Default `/api`.
   */
  apiUrl?: string;
  /** Sidebar group of the pages. Default `Documents`, translated. */
  group?: AdminText;
  /**
   * The pages to add. Default: `templates` and `brand`, or `emails` when the plugin has only
   * emails.
   */
  pages?: readonly ("templates" | "brand" | "emails")[];
}

/**
 * Admin UI for the templates plugin: a Templates page (list of kinds, and an editor with a
 * variable panel, live preview and publishing at `templates/<kind>`), a Brand page and an
 * Emails page (the same for the emails, at `emails/<kind>`).
 *
 * ```tsx
 * export default createAdminPage(config, { extensions: [templatesAdmin(config)] });
 * ```
 *
 * Import `@quickben/plugin-templates/styles.css` next to `@quickben/admin/styles.css`. The UI
 * text is in the `templates` message namespace ({@link templatesMessages}, English and Spanish).
 */
export function templatesAdmin(
  config: QuickbenConfig,
  options: TemplatesAdminOptions = {},
): AdminExtension {
  const basePath = normalizeBasePath(options.basePath ?? "/admin");
  const key = registerTemplatesAdmin({ config, basePath, apiUrl: options.apiUrl ?? "/api" });
  const t = (i18n: AdminI18n) => i18n.scope(templatesMessages).t;
  const group = options.group ?? ((i18n: AdminI18n) => t(i18n)("nav.group"));
  const hasBrand = config.collections.some(({ slug }) => slug === BRANDS);
  const pages = options.pages ?? (hasBrand ? ["templates", "brand"] : ["emails"]);
  const components = {
    templates: createTemplatesPage(config, key, "templates"),
    brand: createBrandPage(config, key),
    emails: createTemplatesPage(config, key, "emails"),
  };
  return {
    catalogs: [templatesMessages, emailEditorMessages],
    pages: pages.map((path) => ({
      path,
      label: (i18n) => t(i18n)(`nav.${path}`),
      group,
      component: components[path],
    })),
  };
}

export { templatesMessages } from "./messages";

export type { ActionResult } from "./actions";
export type { FeedbackErrorCode } from "./feedback";
export type { TemplatesMessageKey } from "./messages";
export type { WorkspaceActions, WorkspaceProps } from "./workspace";
