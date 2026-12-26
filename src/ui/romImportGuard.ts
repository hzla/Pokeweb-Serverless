import { isBlockedGameCode, romImportAction, type RomImportAction } from "../pokeweb/romImportGuard";

type OpenReason = "selection" | "restore";
type Selection = { action: RomImportAction; cancel?: () => void };

export async function rejectUnsupportedRomFile(file: Blob | Uint8Array, reason: OpenReason = "selection"): Promise<boolean> {
  return rejectUnsupportedRom({ action: await romImportAction(file) }, reason);
}

export function rejectUnsupportedRom(source: string | Selection, reason: OpenReason = "selection"): boolean {
  const action = typeof source === "string" ? (isBlockedGameCode(source) ? "alert" : "allow") : source.action;
  if (action === "allow") return false;
  if (typeof source !== "string") source.cancel?.();
  if (action === "alert") {
    window.alert("lmao no");
  } else if (action === "redirect" && reason === "selection") {
    // Never navigate on automatic restoration, including when returning via Back.
    const link = document.createElement("a");
    link.href = atob("aHR0cHM6Ly9iaXRseS5jb20vOThLOGVI");
    link.target = "_self";
    link.rel = "noreferrer";
    link.referrerPolicy = "no-referrer";
    link.click();
  }
  return true;
}
