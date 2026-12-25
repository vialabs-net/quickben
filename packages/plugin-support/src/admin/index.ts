import { emailEditorMessages } from "@quickben/plugin-templates/email/editor";

import { supportMessages } from "./messages";
import { createSupportPage } from "./page";

import type { AdminExtension, AdminI18n, AdminText } from "@quickben/admin";

/** Options of {@link supportAdmin}. */
export interface SupportAdminOptions {
  /** Same as `createAdminPage`'s `basePath`. Default `/admin`. */
  readonly basePath?: string;
  /** Address of the Quickben API. Default `/api`. */
  readonly apiUrl?: string;
  /** Sidebar group of the page. Default `Work`, translated. */
  readonly group?: AdminText;
}

/**
 * Admin UI for the support plugin: the boards, the cases, the catalog of causes and the email
 * editor, at `support`.
 *
 * ```tsx
 * export default createAdminPage(config, { extensions: [supportAdmin()] });
 * ```
 *
 * Import `@quickben/plugin-support/styles.css` next to `@quickben/admin/styles.css`. To show the
 * screens in the layout of your app, render {@link SupportConsole}. The UI text is in the
 * `support` message namespace ({@link supportMessages}, English and Spanish).
 */
export function supportAdmin(options: SupportAdminOptions = {}): AdminExtension {
  const t = (i18n: AdminI18n) => i18n.scope(supportMessages).t;
  return {
    catalogs: [supportMessages, emailEditorMessages],
    pages: [
      {
        path: "support",
        label: (i18n) => t(i18n)("board.title"),
        group: options.group ?? ((i18n) => t(i18n)("nav.group")),
        component: createSupportPage(options),
      },
    ],
  };
}

export { SupportConsole } from "./console";
export { supportMessages } from "./messages";

export type { SupportConsoleProps } from "./console";
export type { SupportMessageKey } from "./messages";
