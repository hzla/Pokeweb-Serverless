export function isBoundlessBlackRom(gameCode: string): boolean {
  return gameCode === "IMWE";
}

export function assertRomImportAllowed(gameCode: string): void {
  if (isBoundlessBlackRom(gameCode)) throw new Error("Pokeweb does not support this ROM.");
}
