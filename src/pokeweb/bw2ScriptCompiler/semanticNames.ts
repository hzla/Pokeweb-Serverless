/** Immutable hints for a verified BW2 member. Block keys are byte offsets in
 * this decode. Storage keys are work IDs and literal event-flag IDs. */
export type Bw2ScriptNames = Partial<Record<"helpers" | "movements" | "works" | "flags", Readonly<Record<number, string>>>>;
