// The vanilla count is also used as a "no zone" ID by native field systems.
export const MAP_HEADER_SIZE = 48;
export const MAX_MAP_HEADER_COUNT = 1024; // Zone IDs in the battle recording format are 10 bits.

const STOCK_COUNTS: Readonly<Record<string, number>> = {
  IRBO: 427, IRAO: 427, IREO: 615, IRDO: 615,
};

export function stockMapHeaderCount(gameCode: string): number | undefined {
  return STOCK_COUNTS[gameCode];
}

/** Keep the stock no-zone slot reserved when growing the table. */
export function reservedMapHeaderIndex(bytes: Uint8Array, gameCode: string): number | undefined {
  const index = stockMapHeaderCount(gameCode);
  if (index === undefined || bytes.length < (index + 2) * MAP_HEADER_SIZE) return;
  const start = index * MAP_HEADER_SIZE;
  if (bytes.subarray(start, start + MAP_HEADER_SIZE).every(value => value === 0xff)) return index;
}
