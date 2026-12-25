/** Lower case and without accents, to compare what people type. */
export const plainText = (text: string): string =>
  text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .trim();

const wordsOf = (text: string) =>
  plainText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 3);

/** How many letters two words share to count as the same one: "payment" and "payments". */
const STEM = 5;

/** The entry whose title shares most words with `title`, when it shares more than half. */
export function similarTo<T extends { readonly title: string }>(
  title: string,
  entries: readonly T[],
): T | undefined {
  const words = wordsOf(title);
  if (words.length === 0) return undefined;
  const [best] = entries
    .map((entry) => {
      const other = wordsOf(entry.title);
      const shared = words.filter((word) =>
        other.some((candidate) => candidate.startsWith(word.slice(0, STEM))),
      );
      return { entry, share: shared.length / words.length };
    })
    .toSorted((a, b) => b.share - a.share);
  return best && best.share > 0.5 ? best.entry : undefined;
}

export interface Suggested {
  readonly id: string;
  readonly title: string;
  readonly explanation: string | null;
  readonly step: string | null;
  readonly counts: { readonly recent: number };
}

/** Causes for what a person said: by shared words, then the ones of their step, then frequency. */
export function rankCauses<T extends Suggested>(
  { summary, step }: { readonly summary: string | null; readonly step: string | null },
  causes: readonly T[],
): { cause: T; words: string[] }[] {
  const said = [...new Set(wordsOf(summary ?? ""))];
  const scored = causes.map((cause) => {
    const text = wordsOf(`${cause.title} ${cause.explanation ?? ""}`);
    const words = said.filter((word) =>
      text.some((candidate) => candidate.startsWith(word.slice(0, STEM))),
    );
    return { cause, words, isHere: step !== null && cause.step === step };
  });
  return scored
    .toSorted(
      (a, b) =>
        b.words.length - a.words.length ||
        Number(b.isHere) - Number(a.isHere) ||
        b.cause.counts.recent - a.cause.counts.recent,
    )
    .map(({ cause, words }) => ({ cause, words }));
}
