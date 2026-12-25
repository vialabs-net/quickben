import { NotFoundError, sniffMime, ValidationError } from "@quickben/core";

import { ACTIONS, CAUSES } from "./collections";
import { stateOf } from "./options";
import { all } from "./store";

import type { ActionRecord, CauseRecord } from "./records";
import type { Quickben } from "@quickben/core";

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const KIND = "support-image";
const TYPES = ["image/png", "image/jpeg", "image/gif"];

function imagesOf(qb: Quickben) {
  const { images } = stateOf(qb);
  if (!images) throw new NotFoundError("Images are not set up");
  return { library: images.files(qb), publicUrl: images.publicUrl.replace(/\/$/, "") };
}

/** Keep an image and return the address the emails use. The type comes from its bytes. */
export async function saveImage(qb: Quickben, bytes: Uint8Array): Promise<{ url: string }> {
  const { library, publicUrl } = imagesOf(qb);
  const mime = sniffMime(bytes) ?? "";
  if (!TYPES.includes(mime)) {
    throw new ValidationError([{ path: "body", message: "Use a PNG, JPEG or GIF image" }]);
  }
  const { id } = await library.put({ kind: KIND, bytes, mime });
  return { url: `${publicUrl}/support/images/${id}` };
}

const imagesIn = (content: unknown): string[] =>
  Array.from(JSON.stringify(content).matchAll(/\/support\/images\/([\w-]+)/g), ([, id = ""]) => id);

/** Delete the images of the messages of an incident that no other message or saved reply has. */
export async function eraseImages(qb: Quickben, incident: string): Promise<void> {
  if (!stateOf(qb).images) return;
  const own = await all<ActionRecord>(qb, ACTIONS, { where: { incident: { eq: incident } } });
  const images = new Set(imagesIn(own.map(({ content }) => content.body ?? null)));
  if (images.size === 0) return;
  const [others, causes] = await Promise.all([
    all<ActionRecord>(qb, ACTIONS, { where: { incident: { ne: incident } }, select: ["content"] }),
    all<CauseRecord>(qb, CAUSES, { select: ["replies"] }),
  ]);
  const used = new Set(imagesIn([others.map(({ content }) => content.body ?? null), causes]));
  const { library } = imagesOf(qb);
  for (const id of images) {
    if (!used.has(id) && (await library.info(id))?.kind === KIND) await library.delete(id);
  }
}

/** Anyone with the address of an image can read it: mail clients send no session. */
export async function readImage(qb: Quickben, id: string): Promise<Response> {
  const { library } = imagesOf(qb);
  const file = await library.info(id);
  if (file?.kind !== KIND) throw new NotFoundError("The image does not exist");
  const { body, mime } = await library.open(id);
  return new Response(body, {
    headers: {
      "content-type": mime ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
