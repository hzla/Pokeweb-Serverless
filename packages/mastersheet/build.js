// Builds the renderer for pages outside Pokeweb. `npm run mastersheet:build` writes the files to dist/:
//
//   mastersheet.js       minified script for a script tag, which sets window.Mastersheet
//   mastersheet.esm.js   for import
//   mastersheet.css      the css/ files in one, with a section label for each layer source
//   fonts.css, fonts/    the fonts, apart so a page can load them outside a shadow root
//
// Pokeweb's own build calls buildMastersheet for the files an exported mastersheet carries (vite.config.js).
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import postcss from "postcss";
import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Every file of the library by its name: text as strings, fonts as bytes. */
export async function buildMastersheet(formats = ["iife", "es"]) {
  const files = {};
  const result = await build({
    root: here("."),
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    // Escape line breaks inside HTML strings so the minified script stays on one line.
    esbuild: { legalComments: "none", supported: { "template-literal": false } },
    build: {
      target: "es2022",
      minify: "esbuild",
      write: false,
      lib: { entry: here("src/index.ts"), name: "Mastersheet", formats, fileName: (format) => (format === "es" ? "mastersheet.esm.js" : "mastersheet.js") },
    },
  });
  for (const { output } of Array.isArray(result) ? result : [result]) for (const chunk of output) files[chunk.fileName] = chunk.code;
  files["mastersheet.css"] = await bundleCss();
  files["fonts.css"] = (await readCss("fonts.css")).replaceAll("../fonts/", "fonts/");
  for (const name of (await readdir(here("fonts"))).sort()) files[`fonts/${name}`] = await readFile(here(`fonts/${name}`));
  return files;
}

async function readCss(file) {
  const path = here(`css/${file}`);
  const css = postcss.parse(await readFile(path, "utf8"), { from: path });
  css.walkComments((comment) => comment.remove());
  return css.toString();
}

/** css/mastersheet.css with each file it imports written out inside its layer. */
async function bundleCss() {
  const entry = await readCss("mastersheet.css");
  // Fonts stay an @import; @import has to come before any rule, which an @layer list may precede.
  let css = entry.replace(/^@import "\.\/([\w-]+\.css)" layer\(([\w.]+)\);\n/gmu, "");
  for (const [, file, layer] of entry.matchAll(/^@import "\.\/([\w-]+\.css)" layer\(([\w.]+)\);$/gmu)) {
    css += `\n/* ==================== ${file} ==================== */\n\n@layer ${layer} {\n\n${(await readCss(file)).trim()}\n\n}\n`;
  }
  return css;
}

/** The files the library is made of, for a dev server to watch. */
export async function mastersheetSources() {
  const lists = await Promise.all(["src", "css"].map(async (folder) => (await readdir(here(folder))).map((name) => here(`${folder}/${name}`))));
  return lists.flat();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await rm(here("dist"), { recursive: true, force: true });
  for (const [name, content] of Object.entries(await buildMastersheet())) {
    await mkdir(dirname(here(`dist/${name}`)), { recursive: true });
    await writeFile(here(`dist/${name}`), content);
    if (!name.includes("/")) console.log(`packages/mastersheet/dist/${name}  ${(content.length / 1024).toFixed(1)} KB`);
  }
}
