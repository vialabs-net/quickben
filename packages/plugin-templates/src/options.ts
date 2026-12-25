import { ConfigError, pluginState } from "@quickben/core";

import { CUSTOM_FONT, systemFonts } from "./brand";
import { resolveEmailKind } from "./emails";
import { resolveKind } from "./kinds";
import { resolvePage } from "./serialize";
import { resolveFormat } from "./values";

import type { FontDefinition } from "./brand";
import type { EmailBrand } from "./email";
import type { EmailKindDefinition } from "./emails";
import type { ResolvedKind, TemplateKindDefinition } from "./kinds";
import type { PdfRenderer } from "./pdf";
import type { PageOptions, ResolvedPage } from "./serialize";
import type { FormatOptions, ResolvedFormat } from "./values";
import type { AccessArgs, Module, Quickben, QuickbenConfig, StorageAdapter } from "@quickben/core";

/** An access rule of the plugin: allowed or not. */
export type TemplatesAccessRule = (args: AccessArgs) => boolean | Promise<boolean>;

/** Slugs of the collections the plugin adds. */
export const BRANDS = "brands";
export const TEMPLATES = "document-templates";
export const VERSIONS = "document-template-versions";
export const RECIPIENTS = "email-recipients";

/** Every collection of the plugin. Add them to `tenancy({ scope })` for one brand and set of templates per organization. */
export const TEMPLATE_COLLECTIONS = [BRANDS, TEMPLATES, VERSIONS] as const;

/**
 * Where uploaded files live when they are not stored inline as `data:` URLs. Without a store,
 * logos and fonts are kept in the brand document as `data:` URLs.
 */
export interface AssetStore {
  /** Store a file and return a reference to save in the brand. */
  save(file: { bytes: Uint8Array; mimeType: string; name: string }): Promise<string>;
  /** Read a file by reference. `null` when it is gone. */
  load(ref: string): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
}

/** Options of `templates()`. */
export interface TemplatesOptions {
  /** The kinds of document of the product. See `defineTemplateKind`. */
  kinds?: readonly TemplateKindDefinition[];
  /** The emails of the product and how they look. See `defineEmailKind`. */
  emails?: {
    brand: EmailBrand;
    kinds: readonly EmailKindDefinition[];
    /** `sendEmailTemplate` sends at most `max` emails to one address every `hours`. */
    limit?: { max: number; hours: number };
  };
  /**
   * Who may read templates and the brand (`read`), and who may change them (`manage`).
   * Default: signed-in users. With tenancy, the organization's capabilities also apply.
   */
  access?: { read?: TemplatesAccessRule; manage?: TemplatesAccessRule };
  /** Locale, time zone and boolean words for printed values. */
  format?: FormatOptions;
  /** Page size and bottom reserve. */
  page?: PageOptions;
  /** Fonts besides the system ones (`sans`, `serif`, `mono`). */
  fonts?: readonly FontDefinition[];
  /** Turns rendered HTML into a PDF. See `@quickben/plugin-templates/chromium`. */
  pdf?: PdfRenderer;
  /** Storage of the brand logo (`logoFile`). Default: the config `storage`. */
  storage?: StorageAdapter;
  /**
   * Storage for fonts, and for logos when no `storage` is configured. Default: inline
   * `data:` URLs.
   */
  assets?: AssetStore;
  /** Register a module with the plugin's collections, e.g. for tenancy entitlements. */
  module?: Omit<Module, "collections">;
}

/** Options after defaults. Read them with {@link getTemplatesPlugin}. */
export interface ResolvedTemplates {
  readonly kinds: ReadonlyMap<string, ResolvedKind>;
  readonly emailLimit: { readonly max: number; readonly hours: number } | null;
  readonly access: { read?: TemplatesAccessRule; manage?: TemplatesAccessRule };
  readonly format: ResolvedFormat;
  readonly page: ResolvedPage;
  readonly fonts: readonly FontDefinition[];
  /** Keys of every font a brand may use, `custom` included. */
  readonly fontKeys: readonly string[];
  readonly pdf: PdfRenderer | null;
  readonly assets: AssetStore | null;
  readonly storage: StorageAdapter | undefined;
}

export function resolveOptions(options: TemplatesOptions): ResolvedTemplates {
  const kinds = new Map<string, ResolvedKind>();
  const { emails } = options;
  const all = [
    ...(options.kinds ?? []).map(resolveKind),
    ...(emails?.kinds.map((definition) => resolveEmailKind(definition, emails.brand)) ?? []),
  ];
  for (const kind of all) {
    if (kinds.has(kind.kind)) {
      throw new ConfigError(`templates: kind "${kind.kind}" is registered twice`);
    }
    kinds.set(kind.kind, kind);
  }
  const emailLimit = emails?.limit ?? null;
  if (emailLimit && !(emailLimit.max >= 1 && emailLimit.hours > 0)) {
    throw new ConfigError("templates: the limit of the emails needs a `max` and `hours`");
  }
  const fonts = options.fonts ?? [];
  const fontKeys = [
    ...systemFonts.map((font) => font.key),
    ...fonts.map((font) => font.key),
    CUSTOM_FONT,
  ];
  if (new Set(fontKeys).size !== fontKeys.length) {
    throw new ConfigError(
      "templates: font keys must be unique and not sans, serif, mono or custom",
    );
  }
  return {
    kinds,
    emailLimit,
    access: options.access ?? {},
    format: resolveFormat(options.format),
    page: resolvePage(options.page),
    fonts,
    fontKeys,
    pdf: options.pdf ?? null,
    assets: options.assets ?? null,
    storage: options.storage,
  };
}

/** Kept on `globalThis`, so lookups survive dev hot reloads of this module. */
const registered = pluginState<ResolvedTemplates>("@quickben/plugin-templates");

export function register(config: QuickbenConfig, templates: ResolvedTemplates): void {
  registered.set(config, templates);
}

/** Resolved options of the templates plugin of an instance. Throws `ConfigError` when it is not installed. */
export function getTemplatesPlugin(qb: Quickben): ResolvedTemplates {
  const templates = registered.get(qb.config);
  if (!templates) throw new ConfigError("The templates plugin is not installed in this config");
  return templates;
}
