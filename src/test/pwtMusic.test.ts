import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { focusMusicSequence, renderMusicEditor } from "../ui/musicEditor";
import { romFixtureExists } from "./romFixtures";

const fixture = new URL("../../../cleanblack2.nds", import.meta.url);
it.runIf(romFixtureExists(fixture))("selects PWT battle music before SDAT loads and victory music afterwards", async () => {
  const bytes = new Uint8Array(readFileSync(fixture));
  const project = await loadProjectFromRomBytes(bytes, "test.nds", { selectedNarcs: ["message_texts"] });
  project.originalRomBytes = bytes;
  const root = {
    innerHTML: "",
    isConnected: true,
    querySelector: (selector: string) => selector === "#music-data" ? {} : null,
    querySelectorAll: () => [],
  } as unknown as HTMLElement;
  const open = (id: number) => {
    focusMusicSequence(project, id);
    renderMusicEditor(project, root, () => {});
  };
  const selected = (id: number) => root.innerHTML.includes(`data-music-row="${id}" role="option" aria-selected="true"`);
  open(1132);
  await vi.waitFor(() => expect(selected(1132)).toBe(true), { timeout: 15000 });
  open(1263);
  expect(selected(1263)).toBe(true);
  expect(selected(1132)).toBe(false);
}, 30000);
