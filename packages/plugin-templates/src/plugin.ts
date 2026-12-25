import { definePlugin } from "@quickben/core";

import { brandsCollection, templatesCollection, versionsCollection } from "./collections";
import { register, resolveOptions } from "./options";

import type {
  BrandsCollection,
  TemplatesCollection,
  TemplatesState,
  VersionsCollection,
} from "./collections";
import type { TemplatesOptions } from "./options";
import type { Plugin } from "@quickben/core";

/** The plugin returned by {@link templates}. */
export type TemplatesPlugin = Plugin<BrandsCollection | TemplatesCollection | VersionsCollection>;

/**
 * Templates of documents and emails. Adds `document-templates`, `document-template-versions`
 * and, with document kinds or none at all, `brands`.
 * Templates are edited as drafts and published as immutable versions, one published version per
 * kind. Render documents with `renderTemplate` and `renderPdf`, and emails with
 * `renderEmailTemplate`.
 *
 * With `@quickben/plugin-tenancy`, list this plugin first and add `TEMPLATE_COLLECTIONS` to the
 * tenancy scope: each organization then has its own brand and templates.
 */
export function templates(options: TemplatesOptions): TemplatesPlugin {
  const state: TemplatesState = { templates: resolveOptions(options) };
  const onlyEmails = !options.kinds?.length && Boolean(options.emails);
  const collections = [
    ...(onlyEmails ? [] : [brandsCollection(state)]),
    templatesCollection(state),
    versionsCollection(state),
  ];
  return definePlugin({
    name: "templates",
    collections,
    modules: options.module
      ? [{ ...options.module, collections: collections.map(({ slug }) => slug) }]
      : [],
    onInit: (qb) => {
      register(qb.config, state.templates);
    },
  });
}
