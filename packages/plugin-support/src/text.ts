/** Texts that people send, ready to save and to show. */

/** Longer texts lose their middle. An answer with all its earlier messages is shorter. */
export const MAX_TEXT = 30_000;

/** Without the characters that PostgreSQL refuses, nobody sees or `splitReply` uses. */
export const cleanText = (text: string): string =>
  text.replaceAll(/(?![\n\t])[\p{Cc}\p{Cs}\uE000\uFEFF\uFFFC]/gu, "").trim();

/** An answer can be above or below the earlier messages: the start and the end stay. */
export const cutMiddle = (text: string): string =>
  text.length <= MAX_TEXT
    ? text
    : `${text.slice(0, MAX_TEXT / 2)}\n\n> […]\n\n${text.slice(-MAX_TEXT / 2).replace(/^.*\n/, "")}`;
