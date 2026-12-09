// Run via vite-node with one or more local ROM paths. All exports stay in memory.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadProjectFromRomBytes } from "../../src/pokeweb/loader";
import { exportModifiedRom } from "../../src/pokeweb/exportRom";
import { applyFieldRecipes, newField, readFieldRecipes } from "../../src/pokeweb/fieldRecipeModel";
import { configureMoveRuleSets } from "../../src/pokeweb/moveEffectsModel";
import { configureAbilityRuleSets, inspectAbilityEffects } from "../../src/pokeweb/abilityEffectsModel";
import { inspectMoveEffects } from "../../src/pokeweb/moveEffectsModel";
import { EMPTY_MOVE_RULE,newMoveEffect } from "../../src/pokeweb/moveRules";

globalThis.fetch = async input => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== "file:") throw Error("Expected a local runtime asset");
  return new Response(new Uint8Array(await readFile(url)));
};

const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "fixture.nds", {
  selectedNarcs: ["moves", "message_texts", "personal", "items"],
});

if (!process.argv[2]) throw Error("Pass a US revision-0 BW or BW2 ROM path.");
for (const path of process.argv.slice(2)) {
  const project = await load(new Uint8Array(await readFile(path)));
  const garden = {
    ...newField(16), name: "Rock Garden", moves: [150], abilities: [65], animation: 240,
    start: "Rock Garden appeared!", end: "Rock Garden faded.",
    rules: [{ action: 3, type: 10, value: 8 }, { action: 5, type: 5, value: 1 }],
  };
  const rain = { ...newField(10), rules: [{ action: 2, type: 12, value: 1.5 }] };
  const sand = { ...newField(12), rules: [0,1,2,3,4].map(stat => ({action:6, stat, type:5, value:50})) };
  const fields = [garden, rain, sand];
  for (const [stat, value] of [[-1,50], [5,50], [0,0], [0,701]]) {
    const invalid = {...sand, rules:[{action:6, stat, type:5, value}]};
    await assert.rejects(applyFieldRecipes(project,[invalid],[]), /Stat/);
  }
  await assert.rejects(applyFieldRecipes(project, [garden, { ...garden, id: 17 }], []), /only one/);
  assert.deepEqual(readFieldRecipes(project), []);
  await applyFieldRecipes(project, fields, []);
  const copy = await load(await exportModifiedRom(project, { forDsi: false }));
  assert.deepEqual(readFieldRecipes(copy), fields);
  await configureMoveRuleSets(copy, [{
    moveId: 33, rules: { ...EMPTY_MOVE_RULE, conditions: { kind: "field", value: garden.id } },
  }]);
  await assert.rejects(applyFieldRecipes(copy, [rain], fields), /references to Rock Garden/);
  assert.deepEqual(readFieldRecipes(copy), fields);
  await configureMoveRuleSets(copy, [{ moveId: 33, rules: EMPTY_MOVE_RULE }]);
  await configureMoveRuleSets(copy,[{moveId:150,rules:{...EMPTY_MOVE_RULE,effects:[{...newMoveEffect("setCustomField"),phase:"status",parameters:{field:16}}]}}]);
  await configureAbilityRuleSets(copy,[{abilityId:65,rules:{conditions:{kind:"type",value:11},effects:[{kind:"abilityRecipe:fieldEntry",value:1,parameters:{condition:16}}]}}]);
  const reopened = await load(await exportModifiedRom(copy,{forDsi:false}));
  const migrated=readFieldRecipes(reopened);
  assert.deepEqual(migrated[0].moves,[]);
  assert.deepEqual(migrated[0].abilities,[]);
  assert.equal(inspectMoveEffects(reopened).rules.get(150)?.effects[0].parameters?.field,16);
  assert.equal(inspectAbilityEffects(reopened).rules.get(65)?.effects[0].parameters?.condition,16);
  await assert.rejects(applyFieldRecipes(reopened,[],migrated),/references/);
  await configureAbilityRuleSets(reopened,[{abilityId:65,rules:{conditions:{kind:"group",mode:"all",children:[]},effects:[{kind:"attack",value:1.1}]}}]);
  await configureMoveRuleSets(reopened,[{moveId:150,rules:{...EMPTY_MOVE_RULE,effects:[{...newMoveEffect("statStage"),phase:"status"}]}}]);
  await applyFieldRecipes(reopened, [], migrated);
  assert.deepEqual(readFieldRecipes(await load(await exportModifiedRom(reopened, { forDsi: false }))), []);
  console.log(project.session.baseVersion, "passed");
}
