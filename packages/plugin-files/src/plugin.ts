import { definePlugin } from "@quickben/core";

import { fileCopiesCollection, filesCollection } from "./collections";
import { register, resolveOptions } from "./options";

import type { FilesOptions } from "./options";
import type { Plugin } from "@quickben/core";

/** The plugin returned by {@link files}. */
export type FilesPlugin = Plugin<typeof filesCollection | typeof fileCopiesCollection>;

/**
 * A file library over named stores. Adds the `files` and `file_copies` collections, which only
 * trusted server code reads. Use it with `getFiles(qb)`.
 *
 * ```ts
 * files({
 *   stores: { main: { storage: gcsStorage({ bucket: "my-files" }) } },
 *   rules: { contract: { store: "main" } },
 * });
 * ```
 */
export function files(options: FilesOptions): FilesPlugin {
  const resolved = resolveOptions(options);
  return definePlugin({
    name: "files",
    collections: [filesCollection, fileCopiesCollection],
    onInit: (qb) => {
      register(qb, resolved);
    },
  });
}
