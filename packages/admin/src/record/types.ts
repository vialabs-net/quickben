/**
 * How well a relation is backed: a source confirms it, nobody has confirmed it yet, or two
 * sources disagree.
 */
export type RecordStatus = "confirmed" | "proposed" | "disputed";
