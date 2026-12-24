import { readdirSync, readFileSync } from "node:fs";
import postcss, { type Declaration, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

// The mastersheet's CSS promises (packages/mastersheet/README.md): a calc author's plain `.msv-thing { ... }` wins, and
// each selector says what it's for. These catch the edits that would quietly break that.
const CSS = "packages/mastersheet/css";
const read = (file: string) => readFileSync(`${CSS}/${file}`, "utf8");
const files = ["tokens.css", "base.css", "skin-gen5.css"];
const rules: Array<{ file: string; rule: Rule }> = [];
const declarations: Array<{ file: string; decl: Declaration }> = [];
for (const file of files) {
  const css = postcss.parse(read(file));
  css.walkRules((rule) => void rules.push({ file, rule }));
  css.walkDecls((decl) => void declarations.push({ file, decl }));
}

/** A selector without its :where(...) parts, which weigh nothing. */
function outsideWhere(selector: string): string {
  let out = "";
  for (let i = 0; i < selector.length; ) {
    if (!selector.startsWith(":where(", i)) {
      out += selector[i++];
      continue;
    }
    let depth = 0;
    do {
      if (selector[i] === "(") depth++;
      if (selector[i] === ")") depth--;
      i++;
    } while (depth || selector[i - 1] !== ")");
  }
  return out;
}

/** :is() weighs as much as its heaviest choice, so count one of them. */
const oneOfIs = (selector: string) => selector.replace(/:is\(([^()]*)\)/gu, (_all, list: string) => {
  const choices = list.split(",").map((choice) => choice.trim());
  return choices.sort((a, b) => (b.match(/\./gu)?.length ?? 0) - (a.match(/\./gu)?.length ?? 0))[0] ?? "";
});

describe("mastersheet CSS", () => {
  it("puts every file but the fonts in a layer, so a rule outside one always wins", () => {
    const entry = read("mastersheet.css");
    expect(entry).toContain("@layer mastersheet.base, mastersheet.skin;");
    const layered = [...entry.matchAll(/@import "\.\/([\w-]+\.css)" layer\(mastersheet\.\w+\);/gu)].map((match) => match[1]);
    expect(layered).toEqual(files);
    expect(readdirSync(CSS).sort()).toEqual([...files, "fonts.css", "mastersheet.css"].sort());
  });

  it("never uses !important or IDs", () => {
    expect(declarations.filter(({ decl }) => decl.important).map(({ file, decl }) => `${file}: ${decl.prop}`)).toEqual([]);
    expect(rules.filter(({ rule }) => /#[a-z]/iu.test(rule.selector)).map(({ rule }) => rule.selector)).toEqual([]);
  });

  it("names a part with one class, or two for a state or a place, and keeps elements inside :where()", () => {
    const heavy: string[] = [];
    for (const { file, rule } of rules) {
      for (const selector of rule.selectors) {
        const plain = oneOfIs(outsideWhere(selector));
        const classes = plain.match(/\.-?[a-z][\w-]*/giu)?.length ?? 0;
        const elements = plain.replace(/\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?|\.-?[\w-]+/gu, "").match(/[a-z]+/giu) ?? [];
        if (classes > 2 || elements.length) heavy.push(`${file}: ${selector}`);
      }
    }
    expect(heavy).toEqual([]);
  });

  it("uses only variables that tokens.css defines", () => {
    const tokens = new Set(declarations.filter(({ file }) => file === "tokens.css").map(({ decl }) => decl.prop));
    const used = declarations.flatMap(({ decl }) => [...decl.value.matchAll(/var\((--msv-[\w-]+)/gu)].map((match) => match[1]!));
    // the renderer sets the move frames' images on the sheet
    expect([...new Set(used)].filter((name) => !tokens.has(name) && !/^--msv-move-[lmr]$/u.test(name))).toEqual([]);
  });

  it("starts from the same Gen 5 colours as Pokeweb's editor theme", () => {
    const gen5 = new Map<string, string>();
    postcss.parse(readFileSync("src/styles/gen5/tokens.css", "utf8")).walkDecls((decl) => void gen5.set(decl.prop.replace("--g5-", "--msv-"), decl.value));
    const own = new Map<string, string>();
    postcss.parse(read("tokens.css")).walkDecls((decl) => void (own.has(decl.prop) || own.set(decl.prop, decl.value)));
    const drifted = [...gen5].filter(([name, value]) => !["--msv-font", "--msv-cond"].includes(name) && own.get(name) !== value);
    expect(drifted).toEqual([]);
  });
});
