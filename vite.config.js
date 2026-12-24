import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { deflate } from "node:zlib";
import { createW2uLocalBridgePlugin } from "./scripts/w2u-local-bridge.js";
import { runtimeReleaseDates } from "./scripts/runtime-release-dates.js";
import { QUICK_TEST_FILES } from "./scripts/quick-test-files.js";
import { gen5TypeScale } from "./src/styles/gen5/typeScale.js";
import { gen5AccentText } from "./src/styles/gen5/accentText.js";

const compressTemplate = promisify(deflate);

/** The built mastersheet renderer, for exported mastersheets to carry (src/mastersheetViewer/exportSite.ts). */
function mastersheetLibraryPlugin() {
  const id = "virtual:mastersheet-library";
  return {
    name: "pokeweb-mastersheet-library",
    resolveId: (source) => (source === id ? "\0" + id : undefined),
    async load(source) {
      if (source !== "\0" + id) return;
      const { buildMastersheet, mastersheetSources } = await import("./packages/mastersheet/build.js");
      for (const file of await mastersheetSources()) this.addWatchFile(file);
      const files = await buildMastersheet(["iife"]);
      const text = {}, base64 = {};
      for (const [name, content] of Object.entries(files)) {
        if (typeof content === "string") text[name] = content;
        else base64[name] = content.toString("base64");
      }
      return { code: `export const text = ${JSON.stringify(text)};\nexport const base64 = ${JSON.stringify(base64)};`, map: { mappings: "" } };
    },
  };
}

function abilityRuntimeTemplatePlugin() {
  return {
    name: "pokeweb-ability-runtime-templates",
    enforce: "pre",
    resolveId(id) {
      if (id === "virtual:pokeweb-ability-templates") return "\0" + id;
    },
    async load(id, options) {
      if (id === "\0virtual:pokeweb-ability-templates") {
        // Node scripts and tests use the synchronous runtime builder directly.
        return options?.ssr
          ? 'export { packedTemplates as initialTemplates } from "/src/pokeweb/abilityRuntimePacks.ts";'
          : "export const initialTemplates = undefined;";
      }
      const path = /^(.*\/src\/assets\/data\/abilityRuleRuntime\w*\.json)\?raw&packed$/u.exec(id)?.[1];
      if (!path) return;
      const packed = await compressTemplate(await readFile(path));
      return { code: `export default "${packed.toString("base64")}";`, map: { mappings: "" } };
    },
  };
}

export default defineConfig(({ mode }) => {
  const isCodexDev = mode === "codex-dev";
  const isRomTest = mode === "rom";
  let buildId = process.env.GITHUB_SHA || "unknown";
  if (buildId === "unknown") {
    try { buildId = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch { /* Source archives may not include Git metadata. */ }
  }
  return {
    base: process.env.GITHUB_PAGES_BASE || "./",
    // Runtime templates contain millions of numeric entries. Keep large JSON
    // as a parse expression instead of expanding every entry into Rollup's AST.
    json: { stringify: true },
    define: {
      __POKEWEB_BUILD_ID__: JSON.stringify(buildId),
      __POKEWEB_RUNTIME_RELEASE_DATES__: JSON.stringify(runtimeReleaseDates(fileURLToPath(new URL(".", import.meta.url)))),
    },
    // Gen 5 theme: larger type across the editor, and accent-coloured text in a readable blue.
    css: { postcss: { plugins: [gen5TypeScale(), gen5AccentText()] } },
    plugins: [
      abilityRuntimeTemplatePlugin(),
      mastersheetLibraryPlugin(),
      {
        name: "pokeweb-generated-json-sourcemaps",
        apply: "serve",
        transform(code, id) {
          // Vite's dev fallback map embeds the entire generated JSON module
          // and maps every token. These data files have no source to debug.
          if (code.length >= 128 * 1024 && /\/src\/assets\/.*\.json(?:\?raw)?$/u.test(id)) {
            return { code: `// Generated data module\n${code}`, map: { mappings: "" } };
          }
        },
      },
      createW2uLocalBridgePlugin({
        devRomPath: isCodexDev ? process.env.POKEWEB_DEV_ROM || "../cleanwhite2.nds" : undefined,
      }),
    ],
    worker: { plugins: () => [abilityRuntimeTemplatePlugin()] },
    build: {
      assetsInlineLimit: (filePath) => {
        // Keep the release-specific Learnset pair with the installer so
        // an open tab can still install after Pages replaces its assets.
        if (/[/\\]codeinjection[/\\]Learnset(?:Menu|Viewer)(?:B2?|W2?)\.dll$/u.test(filePath)) return true;
        // Other DLXF modules remain independently fetchable binaries.
        return filePath.toLowerCase().endsWith(".dll") ? false : undefined;
      },
      rollupOptions: {
        input: {
          main: "index.html",
          hgMoveAnimation: "hg-move-animation.html",
          testBattleEmulator: "test-battle-emulator.html",
          mastersheet: "mastersheet.html",
          saveEditor: "save-editor.html",
        },
      },
    },
    test: {
      include: mode === "quick" ? QUICK_TEST_FILES : ["src/test/**/*.test.ts"],
      // Bound retail ROM memory use with one worker and allow full import/export cycles.
      maxWorkers: isRomTest ? 1 : 2,
      minWorkers: 1,
      testTimeout: isRomTest ? 30000 : 5000,
      hookTimeout: isRomTest ? 30000 : 10000,
    },
  };
});
