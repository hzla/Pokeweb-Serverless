import manifest from "../assets/codeinjection/regionalDexManifest.json";
import { NintendoDSRom } from "../nds/rom";
import { stageCodeInjectionDll } from "./pmcModel";
import type { DexGame } from "./pokedexRoster";
import type { ProjectState } from "./projectStore";

const urls = {
  B: new URL("../assets/codeinjection/PokewebRegionalDexB.dll", import.meta.url),
  W: new URL("../assets/codeinjection/PokewebRegionalDexW.dll", import.meta.url),
  B2: new URL("../assets/codeinjection/PokewebRegionalDexB2.dll", import.meta.url),
  W2: new URL("../assets/codeinjection/PokewebRegionalDexW2.dll", import.meta.url),
};

export async function stageRegionalDexRuntime(project: ProjectState, game: DexGame, romBytes: Uint8Array): Promise<void> {
  const { fileName, guards } = manifest[game];
  const base = new NintendoDSRom(romBytes, { fileData: "view" }).arm9RamAddress;
  for (const [address, expected] of guards as Array<[number, string]>) {
    const start = address - base;
    const actual = Array.from(project.arm9.slice(start, start + expected.length / 2), (value) => value.toString(16).padStart(2, "0")).join("");
    if (start < 0 || actual !== expected) throw new Error("The regional completion code differs from the verified retail layout.");
  }
  const url = urls[game];
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${fileName} (${response.status}).`);
  stageCodeInjectionDll(project, fileName, new Uint8Array(await response.arrayBuffer()), "patches", romBytes);
}
