import { defineCollection, fields as f } from "@quickben/core";

import { FILE_COPIES, FILES } from "./options";

const deny = () => false;
/** Only the library reads or writes these collections. The app checks access before calling it. */
const access = { read: deny, create: deny, update: deny, delete: deny };

/** One document per file. The app stores its id. */
export const filesCollection = defineCollection({
  slug: FILES,
  labels: { singular: "File", plural: "Files" },
  fields: {
    /** The rule that applies. */
    kind: f.text({ required: true, index: true, maxLength: 60 }),
    name: f.text({ maxLength: 255 }),
    mime: f.text({ maxLength: 200 }),
    size: f.number({ integer: true, min: 0 }),
    /** Hex SHA-256. `null` for a registered file until its first transfer. */
    sha256: f.text({ maxLength: 64 }),
  },
  access,
  admin: { hidden: true },
});

export const COPY_STATES = ["copying", "ready", "retired", "deleting"] as const;

/** One document per copy of a file. */
export const fileCopiesCollection = defineCollection({
  slug: FILE_COPIES,
  labels: { singular: "File copy", plural: "File copies" },
  fields: {
    /** The id of the file. It stays after the file is deleted, until the object is. */
    file: f.text({ index: true, maxLength: 64 }),
    kind: f.text({ index: true, maxLength: 60 }),
    store: f.text({ required: true, maxLength: 60 }),
    key: f.text({ required: true, maxLength: 1024 }),
    /** `<store>:<key>`, unique. */
    location: f.text({ required: true, unique: true, maxLength: 1100 }),
    /**
     * `copying`: being written. `ready`: can be read. `retired`: replaced by a move, can still be
     * read. `deleting`: the object must be deleted.
     */
    state: f.select({ options: COPY_STATES, required: true }),
    original: f.boolean({ required: true, default: false }),
    /** When the bytes in the store last matched the hash, or the original was last seen. */
    verifiedAt: f.datetime(),
    /** When a run first did not find the original in its read-only store. */
    missingSince: f.datetime(),
    /** When a run must act on the copy. */
    dueAt: f.datetime({ index: true }),
    attempts: f.number({ required: true, integer: true, min: 0, default: 0 }),
    /** Why the last attempt failed. `null` while one is in progress. */
    lastError: f.text({ maxLength: 500 }),
  },
  access,
  admin: { hidden: true },
});
