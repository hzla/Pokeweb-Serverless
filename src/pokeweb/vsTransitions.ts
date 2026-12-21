// Only the active class rows may be reassigned. Preserve the other transitions
// (including Plasma logos) unless the user explicitly changes the class.
export const BW_EFFECTS = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 5, 28, 28, 29, 30, 30, 5];
export const BW2_EFFECTS = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 5, 10, 5, 24, 25, 26, 26, 26, 26, 23, 27, 30, 31, 5, 5, 9, 9];

export function isVsTransition(id: number, sequel: boolean): boolean {
  return Number.isInteger(id) && (id === 5 || (id >= 10 && (sequel ? id <= 25 || [27, 30, 31].includes(id) : id <= 30)));
}

export function validVsTable(data: Uint8Array, at: number, stock: readonly number[]): boolean {
  const sequel = stock === BW2_EFFECTS;
  return stock.every((value, i) => data[at + i] === value || (i < (sequel ? 27 : 25) && isVsTransition(data[at + i], sequel)));
}
