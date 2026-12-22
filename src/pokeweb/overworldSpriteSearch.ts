import bw2SpriteTags from "../assets/data/bw2SpriteTags.json";

const tags: Readonly<Record<number, string>> = bw2SpriteTags;

// The built-in sprite sheets use stock IDs. Keep labels from the active project searchable too.
export function spritePickerLabel(id: number, bw2: boolean, projectLabel?: string): string {
  const stock = bw2 ? tags[id] : undefined;
  if (!stock) return projectLabel ?? "";
  if (!projectLabel || stock.toLowerCase().includes(projectLabel.toLowerCase())) return stock;
  return `${stock} · ${projectLabel}`;
}

export function normalizeSpriteSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[.’']/gu, "").replace(/[-_]/gu, " ").replace(/\s+/gu, " ").trim();
}

// Build the predicate once per keystroke, not once per sprite.
export function spriteSearchFilter(value: string, bw2: boolean) {
  const query = bw2 ? normalizeSpriteSearch(value) : value.trim().toLowerCase();
  if (!query) return () => true;
  if (/^\d+$/u.test(query)) return (id: string) => id.startsWith(query);
  if (!bw2) return (_id: string, text: string) => text.includes(query);
  const terms = query.split(" ");
  return (_id: string, text: string) => terms.every(term =>
    term.length === 1 || term === "male" ? text.split(" ").includes(term) : text.includes(term));
}

// Some seven-frame BW2 sheets contain X placeholders between the actual poses.
export function bw2PickerFrame(id: number, count: number): number | undefined {
  if (count === 7 && (id === 193 || (id >= 252 && id <= 287))) return 2;
  if (count === 2) return 0;
  return undefined;
}
