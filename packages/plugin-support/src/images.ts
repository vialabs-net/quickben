import { NotFoundError, sniffMime, ValidationError } from "@quickben/core";

import { imagesEnabled } from "./board";
import { stateOf } from "./options";

import type { Quickben } from "@quickben/core";

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Types every mail client shows. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
};
const namePattern = /^[\da-f-]{36}\.(?:png|jpg|gif)$/;
const storageKey = (name: string) => `support/images/${name}`;

function storageOf(qb: Quickben) {
  const { storage } = qb.config;
  const { images } = stateOf(qb);
  if (!storage || !images || !imagesEnabled(qb)) throw new NotFoundError("Images are not set up");
  return { storage, publicUrl: images.publicUrl.replace(/\/$/, "") };
}

/** Keep an image and return the address the emails use. The type comes from its bytes. */
export async function saveImage(qb: Quickben, bytes: Uint8Array): Promise<{ url: string }> {
  const { storage, publicUrl } = storageOf(qb);
  const mime = sniffMime(bytes) ?? "";
  const extension = EXTENSIONS[mime];
  if (!extension) {
    throw new ValidationError([{ path: "body", message: "Use a PNG, JPEG or GIF image" }]);
  }
  const name = `${crypto.randomUUID()}.${extension}`;
  await storage.put(storageKey(name), bytes, { contentType: mime });
  return { url: `${publicUrl}/support/images/${name}` };
}

/** An image of an email. Anyone with its address can read it: mail clients send no session. */
export async function readImage(qb: Quickben, name: string): Promise<Response> {
  const { storage } = storageOf(qb);
  const file = namePattern.test(name) ? await storage.get(storageKey(name)) : null;
  if (!file) throw new NotFoundError("The image does not exist");
  const extension = name.split(".").at(-1);
  const mime = Object.keys(EXTENSIONS).find((type) => EXTENSIONS[type] === extension);
  return new Response(file.body, {
    headers: {
      "content-type": mime ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
