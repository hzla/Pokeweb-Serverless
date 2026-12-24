/**
 * How the viewer compares and shows names. The bundle builder matches names with the same rules
 * (mastersheetDocument.ts re-exports these), so a page titled like a zone finds that zone's map on both sides.
 */

/** "Route 4", "route-4" and "ROUTE 4" are the same name. */
export function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[̀-ͯ]/gu, "").toLowerCase().replace(/[^a-z0-9]/gu, "");
}

/** "STENCH" → "Stench"; names already mixed-case are kept. */
export function titleCase(value: string): string {
  const text = value.trim();
  if (text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_match, lead: string, letter: string) => lead + letter.toUpperCase());
}
