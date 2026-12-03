import { firstAppendedFormRecord } from "./speciesExpansionIds";
import { recordGenericChange } from "./actionChangelog";
import { BW2_MESSAGE_BANKS, BW_MESSAGE_BANKS, isGen4Project, type NarcName } from "./constants";
import { pruneRemovedMegaForms } from "./megaEvolutionModel";
import { findPokemonPersonalFormOwner, pokemonSpeciesLabel } from "./pokemonLabels";
import {
  evolutionSlotCount,
  getPokemonPersonalIds,
  isPokemonPersonalRecord,
  updatePokemonField,
  usesWhite2UpgradePokemonData,
} from "./pokemonModel";
import {
  clearPokemonIconPaletteAssignment,
  ensurePokemonIconPaletteAssignmentCapacity,
  getPokemonIconPaletteAssignment,
  getPokemonSpriteEntry,
  resolvePokemonSpriteId,
  setPokemonIconPaletteAssignment,
} from "./pokemonSpriteModel";
import { discardPwanFormOverride } from "./pwanAnimationModel";
import { materializeProjectEdits } from "./projectMaterialize";
import { decodeRecord, markDirty, type NarcStore, type ProjectState } from "./projectStore";
import { addTextEntries, commitTextBank, deleteLastTextEntries, getTextBank, parseTextEntryId } from "./textModel";

const SPRITE_FILES_PER_ENTRY = 20;
const MAX_FORM_COUNT = 31;
const BW_ALT_FORM_SPRITE_START = 652;
const BW2_ALT_FORM_SPRITE_START = 685;
const W2U_ALT_FORM_SPRITE_START = 724;

type FileSnapshot = Uint8Array;
type IconPair = { male: Uint8Array; female: Uint8Array };
type IconPalettePair = { male: number; female: number };

export type AddPokemonFormResult = {
  speciesId: number;
  formIndex: number;
  personalId: number;
  spriteId: number;
  relocatedForms: number;
  paddedLearnsetEntries: number;
  paddedEvolutionEntries: number;
};

export type DeletePokemonFormResult = {
  speciesId: number;
  formIndex: number;
  personalId: number;
  spriteId: number;
  remainingFormCount: number;
  clearedEvolutionTargets: number;
};

export type PokemonFormDeletionAvailability =
  | { deletable: false; reason: string }
  | {
      deletable: true;
      speciesId: number;
      formIndex: number;
      personalId: number;
      spriteId: number;
      formCount: number;
      pokemonNameBankId: number;
    };

export function canAddPokemonForm(project: ProjectState): boolean {
  return (
    !isGen4Project(project) &&
    Boolean(project.narcs.personal) &&
    Boolean(project.narcs.learnsets) &&
    Boolean(project.narcs.evolutions) &&
    Boolean(project.narcs.pokemon_sprites) &&
    Boolean(project.narcs.pokemon_icons) &&
    Boolean(project.narcs.message_texts)
  );
}

export function getPokemonFormDeletionAvailability(project: ProjectState, requestedPersonalId: number): PokemonFormDeletionAvailability {
  if (isGen4Project(project)) return { deletable: false, reason: "Delete Form currently supports Black/White and Black 2/White 2 ROMs only." };
  const owner = findPokemonPersonalFormOwner(project, requestedPersonalId);
  if (!owner) return { deletable: false, reason: "Only stat-bearing alternate forms can be deleted." };

  const personal = project.narcs.personal;
  const learnsets = project.narcs.learnsets;
  const evolutions = project.narcs.evolutions;
  const sprites = project.narcs.pokemon_sprites;
  const icons = project.narcs.pokemon_icons;
  if (!personal || !learnsets || !evolutions || !sprites || !icons || !project.narcs.message_texts) {
    return { deletable: false, reason: "Load Personal, Learnsets, Evolutions, Pokemon Sprites, Pokemon Icons, and Message Texts to delete a form." };
  }

  const baseRecord = decodeRecord(project, "personal", owner.speciesId);
  const formCount = Math.max(1, Number(baseRecord.raw?.num_forms ?? 1));
  if (owner.formIndex !== formCount - 1) {
    return { deletable: false, reason: "Delete this Pokemon's forms in reverse order, starting with its last form." };
  }
  const firstAppendedId = firstAppendedFormRecord(project);
  if (requestedPersonalId < firstAppendedId) {
    return { deletable: false, reason: "Only appended forms can be deleted; original ROM forms are protected." };
  }
  if (!learnsets.rawFiles[requestedPersonalId]?.length || !evolutions.rawFiles[requestedPersonalId]?.length) {
    return { deletable: false, reason: "The form's learnset or evolution record is missing." };
  }

  let spriteId: number;
  try {
    spriteId = resolvePokemonSpriteId(project, requestedPersonalId, 0);
  } catch {
    return { deletable: false, reason: "The form's sprite ID could not be resolved." };
  }
  if (sprites.rawFiles.length < (spriteId + 1) * SPRITE_FILES_PER_ENTRY) {
    return { deletable: false, reason: "The form's Pokemon sprite block is incomplete." };
  }
  const iconHeaderCount = project.session.baseRom === "BW2" ? 8 : 7;
  if (icons.rawFiles.length < iconHeaderCount + (spriteId + 1) * 2) {
    return { deletable: false, reason: "The form's Pokemon icon pair is incomplete." };
  }
  // Deleting an interior block must never renumber another species' files or
  // remove graphics still selected by another personal/form mapping.
  for (const id of getPokemonPersonalIds(project)) {
    if (id === requestedPersonalId) continue;
    const raw = decodeRecord(project, "personal", id).raw;
    const firstFormId = Number(raw?.form_id ?? 0);
    const count = Number(raw?.num_forms ?? 1);
    if (id !== owner.speciesId && firstFormId > 0 && requestedPersonalId >= firstFormId && requestedPersonalId < firstFormId + count - 1) {
      return { deletable: false, reason: "The form's personal record is shared with another Pokemon." };
    }
    if (resolvePokemonSpriteId(project, id) === spriteId) {
      return { deletable: false, reason: "The form's sprite block is shared with another Pokemon." };
    }
    if (findPokemonPersonalFormOwner(project, id)) continue;
    for (let formIndex = 1; formIndex < count; formIndex += 1) {
      if (id === owner.speciesId && formIndex === owner.formIndex) continue;
      if (resolvePokemonSpriteId(project, id, formIndex) === spriteId) {
        return { deletable: false, reason: "The form's sprite block is shared with another Pokemon." };
      }
    }
  }
  const malePalette = getPokemonIconPaletteAssignment(project, spriteId, "male");
  const femalePalette = getPokemonIconPaletteAssignment(project, spriteId, "female");
  if (!malePalette.editable || !femalePalette.editable) {
    return { deletable: false, reason: "The form's relocated icon palette assignment is not editable." };
  }

  let pokemonNameBankId: number;
  try {
    pokemonNameBankId = requirePokemonNameBankId(project);
    const bank = getTextBank(project, "message_texts", pokemonNameBankId);
    const entryCount = Math.max(0, ...bank.map((entry) => parseTextEntryId(entry[0]).entry + 1));
    if (entryCount <= requestedPersonalId) {
      return { deletable: false, reason: "The form name is missing from the Pokemon name bank." };
    }
  } catch (error) {
    return { deletable: false, reason: error instanceof Error ? error.message : String(error) };
  }

  return {
    deletable: true,
    speciesId: owner.speciesId,
    formIndex: owner.formIndex,
    personalId: requestedPersonalId,
    spriteId,
    formCount,
    pokemonNameBankId,
  };
}

export function deletePokemonForm(project: ProjectState, requestedPersonalId: number): DeletePokemonFormResult {
  const availability = getPokemonFormDeletionAvailability(project, requestedPersonalId);
  if (!availability.deletable) throw new Error(availability.reason);

  const personal = requiredStore(project, "personal");
  const learnsets = requiredStore(project, "learnsets");
  const evolutions = requiredStore(project, "evolutions");
  const sprites = requiredStore(project, "pokemon_sprites");
  const icons = requiredStore(project, "pokemon_icons");
  materializeProjectEdits(project);

  const remainingFormCount = availability.formCount - 1;
  const firstPersonalId = Number(decodeRecord(project, "personal", availability.speciesId).raw?.form_id ?? 0);
  if (remainingFormCount <= 1) {
    updatePokemonField(project, availability.speciesId, "personal", "form_id", "0");
    updatePokemonField(project, availability.speciesId, "personal", "form", "0");
  }
  updatePokemonField(project, availability.speciesId, "personal", "num_forms", String(Math.max(1, remainingFormCount)));
  syncAlternateFormCounts(project, firstPersonalId, remainingFormCount);

  const clearedEvolutionTargets = clearEvolutionTargets(project, availability.personalId);
  clearPokemonIconPaletteAssignment(project, availability.spriteId);
  const iconHeaderCount = project.session.baseRom === "BW2" ? 8 : 7;
  removeFormFiles(project, icons, "pokemon_icons", iconHeaderCount + availability.spriteId * 2, 2);
  removeFormFiles(project, sprites, "pokemon_sprites", availability.spriteId * SPRITE_FILES_PER_ENTRY, SPRITE_FILES_PER_ENTRY);
  removeFormFiles(project, evolutions, "evolutions", availability.personalId, 1);
  removeFormFiles(project, learnsets, "learnsets", availability.personalId, 1);
  removeFormFiles(project, personal, "personal", availability.personalId, 1);
  removePokemonFormName(project, availability.pokemonNameBankId, availability.personalId);
  discardPwanFormOverride(project, availability.speciesId, availability.formIndex);
  pruneRemovedMegaForms(project);

  const subject = pokemonSpeciesLabel(project, availability.speciesId);
  recordGenericChange(
    project,
    "personal",
    `Form ${availability.formIndex} (personal file ${availability.personalId}) and its generated data were deleted.`,
    subject,
    { key: `pokemon-delete-form:${availability.speciesId}:${availability.personalId}` },
  );
  recordGenericChange(project, "pokemon_sprites", `Sprite ${availability.spriteId} and its 20-file graphics block were deleted.`, subject, {
    key: `pokemon-delete-form-sprite:${availability.speciesId}:${availability.spriteId}`,
  });
  recordGenericChange(project, "pokemon_icons", `Sprite ${availability.spriteId}'s icon pair and palette assignment were deleted.`, subject, {
    key: `pokemon-delete-form-icon:${availability.speciesId}:${availability.spriteId}`,
  });

  return {
    speciesId: availability.speciesId,
    formIndex: availability.formIndex,
    personalId: availability.personalId,
    spriteId: availability.spriteId,
    remainingFormCount: Math.max(1, remainingFormCount),
    clearedEvolutionTargets,
  };
}

export function addPokemonForm(project: ProjectState, requestedSpeciesId: number): AddPokemonFormResult {
  if (isGen4Project(project)) throw new Error("Add Form currently supports Black/White and Black 2/White 2 ROMs only.");
  const personal = requiredStore(project, "personal");
  const learnsets = requiredStore(project, "learnsets");
  const evolutions = requiredStore(project, "evolutions");
  const sprites = requiredStore(project, "pokemon_sprites");
  const icons = requiredStore(project, "pokemon_icons");
  requiredStore(project, "message_texts");

  const owner = findPokemonPersonalFormOwner(project, requestedSpeciesId);
  const speciesId = owner?.speciesId ?? requestedSpeciesId;
  if (!isPokemonPersonalRecord(project, speciesId)) throw new Error(`Pokemon ${requestedSpeciesId} does not have a personal record.`);

  const baseRecord = decodeRecord(project, "personal", speciesId);
  if (!baseRecord.raw) throw new Error(`Unable to read Pokemon ${speciesId}.`);
  const oldFormCount = Math.max(1, Number(baseRecord.raw.num_forms ?? 1));
  const oldAltFormCount = oldFormCount - 1;
  const newFormCount = oldFormCount + 1;
  if (newFormCount > MAX_FORM_COUNT) throw new Error(`The Gen 5 form system cannot store more than ${MAX_FORM_COUNT} forms.`);

  const oldFirstPersonalId = Number(baseRecord.raw.form_id ?? 0);
  const oldFormPersonalIds = Array.from({ length: oldAltFormCount }, (_unused, index) =>
    oldFirstPersonalId > 0 ? oldFirstPersonalId + index : speciesId,
  );
  const oldFormSpriteIds = Array.from({ length: oldAltFormCount }, (_unused, index) => resolvePokemonSpriteId(project, speciesId, index + 1));

  for (const personalId of oldFormPersonalIds) {
    if (!isPokemonPersonalRecord(project, personalId)) throw new Error(`Existing form personal record ${personalId} is missing.`);
    if (!learnsets.rawFiles[personalId]) throw new Error(`Existing form learnset ${personalId} is missing.`);
    if (!evolutions.rawFiles[personalId]) throw new Error(`Existing form evolution record ${personalId} is missing.`);
  }
  if (!learnsets.rawFiles[speciesId]) throw new Error(`Base learnset ${speciesId} is missing.`);
  if (!evolutions.rawFiles[speciesId]) throw new Error(`Base evolution record ${speciesId} is missing.`);
  const pokemonNameBankId = requirePokemonNameBankId(project);
  const pokemonNameBank = getTextBank(project, "message_texts", pokemonNameBankId);
  if (!pokemonNameBank.some((entry) => parseTextEntryId(entry[0]).entry === speciesId)) {
    throw new Error(`Base Pokemon name ${speciesId} is missing from message bank ${pokemonNameBankId}.`);
  }

  const iconHeaderCount = project.session.baseRom === "BW2" ? 8 : 7;
  const spriteFileCount = sprites.rawFiles.length / SPRITE_FILES_PER_ENTRY;
  const extendsActiveTail =
    oldAltFormCount > 0 &&
    oldFirstPersonalId + oldAltFormCount === personal.rawFiles.length &&
    learnsets.rawFiles.length === personal.rawFiles.length &&
    evolutions.rawFiles.length === personal.rawFiles.length &&
    Number.isInteger(spriteFileCount) &&
    oldFormSpriteIds[0] + oldAltFormCount === spriteFileCount &&
    icons.rawFiles.length === iconHeaderCount + spriteFileCount * 2;
  const relocatedForms = extendsActiveTail ? 0 : oldAltFormCount;
  const sourceSpriteIds = [...(extendsActiveTail ? [] : oldFormSpriteIds), resolvePokemonSpriteId(project, speciesId, 0)];

  const appendPersonalId = personal.rawFiles.length;
  const personalStartId = extendsActiveTail ? oldFirstPersonalId : appendPersonalId;
  const newPersonalId = appendPersonalId + relocatedForms;
  if (newPersonalId > 0xffff) throw new Error("The next personal record does not fit in the form data field.");
  if (learnsets.rawFiles.length > appendPersonalId || evolutions.rawFiles.length > appendPersonalId) {
    throw new Error(`Learnset/evolution archives extend beyond the next personal file ${appendPersonalId}.`);
  }

  const spritePaddingCount = (SPRITE_FILES_PER_ENTRY - (sprites.rawFiles.length % SPRITE_FILES_PER_ENTRY)) % SPRITE_FILES_PER_ENTRY;
  const spriteStartId = (sprites.rawFiles.length + spritePaddingCount) / SPRITE_FILES_PER_ENTRY;
  const lastSpriteId = spriteStartId + relocatedForms;
  const expandedPokemonData = usesWhite2UpgradePokemonData(project);

  const formSpriteStart = expandedPokemonData
    ? W2U_ALT_FORM_SPRITE_START
    : project.session.baseRom === "BW2"
      ? BW2_ALT_FORM_SPRITE_START
      : BW_ALT_FORM_SPRITE_START;
  const formSpriteOffset = extendsActiveTail ? Number(baseRecord.raw.form ?? 0) : spriteStartId - formSpriteStart;
  if (!Number.isInteger(formSpriteOffset) || formSpriteOffset < 0 || formSpriteOffset > 0xffff) {
    throw new Error(`Sprite ${spriteStartId} cannot be represented by this ROM's form sprite offset.`);
  }

  const spriteCopies = sourceSpriteIds.map((spriteId) =>
    getPokemonSpriteEntry(project, spriteId).files.map((file) => file.slice()),
  );
  const spritePaddingCopies = spritePaddingCount > 0
    ? spriteCopies[spriteCopies.length - 1].slice(SPRITE_FILES_PER_ENTRY - spritePaddingCount).map((file) => file.slice())
    : [];
  const baseIconPair = snapshotIconPair(icons, iconHeaderCount, speciesId);
  if (!baseIconPair.male.length) throw new Error(`Base icon ${speciesId} is missing.`);
  const iconCopies = sourceSpriteIds.map((spriteId, index) =>
    index === sourceSpriteIds.length - 1 ? cloneIconPair(baseIconPair) : snapshotIconPair(icons, iconHeaderCount, spriteId, baseIconPair),
  );
  const paletteCopies = sourceSpriteIds.map((spriteId) => snapshotIconPalettePair(project, spriteId));

  // Serialize any pending field edits before taking byte-for-byte copies.
  // All structural and engine-limit validation above happens before mutation.
  materializeProjectEdits(project);
  ensurePokemonIconPaletteAssignmentCapacity(project, lastSpriteId);

  const relocatedPersonal = (extendsActiveTail ? [] : oldFormPersonalIds).map((id) => personal.rawFiles[id].slice());
  const relocatedLearnsets = (extendsActiveTail ? [] : oldFormPersonalIds).map((id) => learnsets.rawFiles[id].slice());
  const relocatedEvolutions = (extendsActiveTail ? [] : oldFormPersonalIds).map((id) => evolutions.rawFiles[id].slice());
  const basePersonal = personal.rawFiles[speciesId].slice();
  const baseLearnset = learnsets.rawFiles[speciesId].slice();

  const personalCopies = [...relocatedPersonal, basePersonal];
  const learnsetCopies = [...relocatedLearnsets, baseLearnset];
  const evolutionCopies = [...relocatedEvolutions, emptyEvolutionRecord(project, evolutions, speciesId)];

  personalCopies.forEach((bytes) => appendFile(project, personal, "personal", bytes));
  const paddedLearnsetEntries = padStoreToIndex(project, learnsets, "learnsets", appendPersonalId, emptyLearnsetRecord);
  learnsetCopies.forEach((bytes) => appendFile(project, learnsets, "learnsets", bytes));
  const paddedEvolutionEntries = padStoreToIndex(project, evolutions, "evolutions", appendPersonalId, () =>
    emptyEvolutionRecord(project, evolutions, speciesId),
  );
  evolutionCopies.forEach((bytes) => appendFile(project, evolutions, "evolutions", bytes));
  // Relocated forms keep their own names; the new form starts with the base name.
  appendPokemonFormNames(project, pokemonNameBankId, appendPersonalId, [...(extendsActiveTail ? [] : oldFormPersonalIds), speciesId]);

  for (let id = appendPersonalId; id < appendPersonalId + personalCopies.length; id += 1) clearNestedFormMetadata(project, id, newFormCount);

  // Retail Gen 5 sprite archives end with five reserved palette members. When
  // forms are appended, Frost groups those members and the following 15 slots
  // as a complete sprite. Populate the gap with matching donor members so that
  // compatibility editors do not try to parse empty animation/palette data.
  spritePaddingCopies.forEach((bytes) => appendFile(project, sprites, "pokemon_sprites", bytes));
  spriteCopies.flat().forEach((bytes) => appendFile(project, sprites, "pokemon_sprites", bytes));

  iconCopies.forEach((pair, index) => {
    const targetSpriteId = spriteStartId + index;
    const targetMaleIndex = iconHeaderCount + targetSpriteId * 2;
    while (icons.rawFiles.length < targetMaleIndex) appendFile(project, icons, "pokemon_icons", new Uint8Array());
    setStoreFile(project, icons, "pokemon_icons", targetMaleIndex, pair.male);
    setStoreFile(project, icons, "pokemon_icons", targetMaleIndex + 1, pair.female);
  });

  paletteCopies.forEach((pair, index) => {
    const targetSpriteId = spriteStartId + index;
    setPokemonIconPaletteAssignment(project, targetSpriteId, "male", pair.male);
    setPokemonIconPaletteAssignment(project, targetSpriteId, "female", pair.female);
  });

  // Evolutions into a relocated form (a target naming its personal record) follow it.
  if (!extendsActiveTail && oldFirstPersonalId > 0 && oldFormPersonalIds.length) {
    remapEvolutionTargets(project, new Map(oldFormPersonalIds.map((id, index) => [id, appendPersonalId + index])));
  }
  updatePokemonField(project, speciesId, "personal", "form_id", String(personalStartId));
  updatePokemonField(project, speciesId, "personal", "form", String(formSpriteOffset));
  updatePokemonField(project, speciesId, "personal", "num_forms", String(newFormCount));
  syncAlternateFormCounts(project, personalStartId, newFormCount);

  const subject = pokemonSpeciesLabel(project, speciesId);
  recordGenericChange(
    project,
    "personal",
    `Form ${oldFormCount} was added as personal file ${newPersonalId}; its base learnset and empty evolution record were generated.`,
    subject,
    { key: `pokemon-add-form:${speciesId}:${newPersonalId}` },
  );
  recordGenericChange(project, "pokemon_sprites", `Form ${oldFormCount} graphics were copied to sprite ${lastSpriteId}.`, subject, {
    key: `pokemon-add-form-sprite:${speciesId}:${lastSpriteId}`,
  });
  recordGenericChange(project, "pokemon_icons", `Form ${oldFormCount} icon was copied to sprite ${lastSpriteId}.`, subject, {
    key: `pokemon-add-form-icon:${speciesId}:${lastSpriteId}`,
  });

  return {
    speciesId,
    formIndex: oldFormCount,
    personalId: newPersonalId,
    spriteId: lastSpriteId,
    relocatedForms,
    paddedLearnsetEntries,
    paddedEvolutionEntries,
  };
}

function remapEvolutionTargets(project: ProjectState, moved: Map<number, number>): void {
  const store = project.narcs.evolutions;
  if (!store) return;
  for (let id = 0; id < store.rawFiles.length; id++) {
    if (!store.rawFiles[id]?.length) continue;
    const record = decodeRecord(project, "evolutions", id);
    if (!record.raw) continue;
    let changed = false;
    for (const field of Object.keys(record.raw)) {
      if (!field.startsWith("target_")) continue;
      const next = moved.get(Number(record.raw[field]));
      if (next === undefined) continue;
      record.raw[field] = next;
      if (record.readable) record.readable[field] = pokemonSpeciesLabel(project, next);
      changed = true;
    }
    if (changed) markDirty(project, "evolutions", id);
  }
}

function requirePokemonNameBankId(project: ProjectState): number {
  const mappings = project.session.baseRom === "BW2" ? BW2_MESSAGE_BANKS : BW_MESSAGE_BANKS;
  const mapping = mappings.find(([, name]) => name === "pokedex");
  if (!mapping || typeof mapping[0] !== "number") throw new Error("The Pokemon name message bank is not available for this ROM.");
  return mapping[0];
}

/** Names personal entries firstPersonalId.. after `sources` (one personal ID each: a relocated form's old entry, or the species). */
function appendPokemonFormNames(project: ProjectState, bankId: number, firstPersonalId: number, sources: number[]): void {
  const count = sources.length;
  const bank = getTextBank(project, "message_texts", bankId);
  const parsed = bank.map((entry) => ({ entry, id: parseTextEntryId(entry[0]) }));
  const numEntries = Math.max(0, ...parsed.map(({ id }) => id.entry + 1));
  const requiredEntries = firstPersonalId + count;
  if (numEntries < requiredEntries) addTextEntries(project, "message_texts", bankId, requiredEntries - numEntries);

  const expanded = getTextBank(project, "message_texts", bankId);
  const textOf = new Map(expanded.map((entry) => {
    const id = parseTextEntryId(entry[0]);
    return [`${id.entry}:${id.block}`, entry[1]] as const;
  }));
  const species = sources[count - 1]!;
  for (const entry of expanded) {
    const id = parseTextEntryId(entry[0]);
    if (id.entry < firstPersonalId || id.entry >= requiredEntries) continue;
    const source = sources[id.entry - firstPersonalId]!;
    entry[1] = textOf.get(`${source}:${id.block}`) ?? textOf.get(`${species}:${id.block}`) ?? textOf.get(`${species}:0`) ?? "";
  }
  commitTextBank(project, "message_texts", bankId);
  recordGenericChange(project, "message_texts", `Copied the base Pokemon name to personal entries ${firstPersonalId}-${requiredEntries - 1}.`, `Text Bank ${bankId}`, {
    key: `pokemon-form-names:${firstPersonalId}:${requiredEntries - 1}`,
  });
}

export function repairAppendedPokemonFormNames(project: ProjectState): boolean {
  if (project.session.baseRom !== "BW2" || !project.narcs.personal || !project.narcs.message_texts) return false;
  const forms = getPokemonPersonalIds(project)
    .filter((personalId) => personalId >= firstAppendedFormRecord(project))
    .map((personalId) => ({ personalId, owner: findPokemonPersonalFormOwner(project, personalId) }))
    .filter((form): form is { personalId: number; owner: NonNullable<typeof form.owner> } => Boolean(form.owner));
  if (forms.length === 0) return false;

  const bankId = requirePokemonNameBankId(project);
  const bank = getTextBank(project, "message_texts", bankId);
  const numEntries = Math.max(0, ...bank.map((entry) => parseTextEntryId(entry[0]).entry + 1));
  const requiredEntries = Math.max(...forms.map(({ personalId }) => personalId + 1));
  let changed = false;
  if (numEntries < requiredEntries) {
    addTextEntries(project, "message_texts", bankId, requiredEntries - numEntries);
    changed = true;
  }

  const expanded = getTextBank(project, "message_texts", bankId);
  const entriesByKey = new Map(expanded.map((entry) => {
    const id = parseTextEntryId(entry[0]);
    return [`${id.block}:${id.entry}`, entry] as const;
  }));
  for (const { personalId, owner } of forms) {
    for (const target of expanded.filter((entry) => parseTextEntryId(entry[0]).entry === personalId)) {
      const targetId = parseTextEntryId(target[0]);
      const source = entriesByKey.get(`${targetId.block}:${owner.speciesId}`) ?? entriesByKey.get(`0:${owner.speciesId}`);
      if (!source || target[1] === source[1]) continue;
      target[1] = source[1];
      changed = true;
    }
  }
  if (!changed) return false;
  commitTextBank(project, "message_texts", bankId);
  recordGenericChange(project, "message_texts", "Repaired names for appended Pokemon form entries.", `Text Bank ${bankId}`, {
    key: "pokemon-form-names:repair",
  });
  return true;
}

function requiredStore(project: ProjectState, name: NarcName): NarcStore {
  const store = project.narcs[name];
  if (!store) throw new Error(`${name} must be loaded before adding a form.`);
  return store;
}

function snapshotIconPair(store: NarcStore, headerCount: number, spriteId: number, fallback?: IconPair): IconPair {
  const start = headerCount + spriteId * 2;
  const male = store.rawFiles[start];
  const female = store.rawFiles[start + 1];
  if (!male && fallback) return cloneIconPair(fallback);
  if (!male) return { male: new Uint8Array(), female: new Uint8Array() };
  return { male: male.slice(), female: female?.slice() ?? new Uint8Array() };
}

function cloneIconPair(pair: IconPair): IconPair {
  return { male: pair.male.slice(), female: pair.female.slice() };
}

function snapshotIconPalettePair(project: ProjectState, sourceSpriteId: number): IconPalettePair {
  const male = getPokemonIconPaletteAssignment(project, sourceSpriteId, "male");
  const female = getPokemonIconPaletteAssignment(project, sourceSpriteId, "female");
  if (!male.editable || !female.editable) throw new Error(`Icon palette assignment for sprite ${sourceSpriteId} is not available.`);
  return { male: male.paletteId, female: female.paletteId };
}

function appendFile(project: ProjectState, store: NarcStore, name: NarcName, source: FileSnapshot | (() => FileSnapshot)): number {
  const id = store.rawFiles.length;
  const bytes = typeof source === "function" ? source() : source.slice();
  store.rawFiles.push(bytes);
  store.fileCount = store.rawFiles.length;
  store.records.delete(id);
  markDirty(project, name, id);
  return id;
}

function removeFormFiles(project: ProjectState, store: NarcStore, name: NarcName, firstRemovedId: number, count: number): void {
  // Empty interior slots retain every other personal/sprite ID, including IDs
  // referenced by scripts and ROM-specific code that Pokeweb cannot rewrite.
  // Empty personal members are skipped by isPokemonPersonalRecord on reload.
  if (firstRemovedId + count === store.rawFiles.length) store.rawFiles.splice(firstRemovedId, count);
  else for (let id = firstRemovedId; id < firstRemovedId + count; id += 1) store.rawFiles[id] = new Uint8Array();
  store.fileCount = store.rawFiles.length;
  for (let id = firstRemovedId; id < firstRemovedId + count; id += 1) {
    store.records.delete(id);
    store.dirty.delete(id);
  }
  markDirty(project, name, firstRemovedId);
}

function removePokemonFormName(project: ProjectState, bankId: number, personalId: number): void {
  const bank = getTextBank(project, "message_texts", bankId);
  const entryCount = Math.max(0, ...bank.map((entry) => parseTextEntryId(entry[0]).entry + 1));
  if (entryCount === personalId + 1) {
    deleteLastTextEntries(project, "message_texts", bankId, 1);
    return;
  }
  for (const entry of bank) {
    if (parseTextEntryId(entry[0]).entry === personalId) entry[1] = "";
  }
  commitTextBank(project, "message_texts", bankId);
}

function clearEvolutionTargets(project: ProjectState, targetPersonalId: number): number {
  const store = requiredStore(project, "evolutions");
  const slotCount = evolutionSlotCount(project);
  let cleared = 0;
  for (let id = 0; id < store.rawFiles.length; id += 1) {
    const record = decodeRecord(project, "evolutions", id);
    if (!record.raw || !record.readable) continue;
    let changed = false;
    for (let slot = 0; slot < slotCount; slot += 1) {
      if (Number(record.raw[`target_${slot}`] ?? 0) !== targetPersonalId) continue;
      record.raw[`method_${slot}`] = 0;
      record.raw[`param_${slot}`] = 0;
      record.raw[`target_${slot}`] = 0;
      record.readable[`method_${slot}`] = 0;
      record.readable[`param_${slot}`] = 0;
      record.readable[`target_${slot}`] = 0;
      cleared += 1;
      changed = true;
    }
    if (changed) markDirty(project, "evolutions", id);
  }
  if (cleared > 0) {
    recordGenericChange(
      project,
      "evolutions",
      `Cleared ${cleared} evolution target${cleared === 1 ? "" : "s"} that referenced deleted personal file ${targetPersonalId}.`,
      `Pokemon #${targetPersonalId}`,
      { key: `pokemon-delete-form-evolution-targets:${targetPersonalId}` },
    );
  }
  return cleared;
}

function setStoreFile(project: ProjectState, store: NarcStore, name: NarcName, id: number, source: Uint8Array): void {
  store.rawFiles[id] = source.slice();
  store.fileCount = Math.max(store.fileCount, id + 1);
  store.records.delete(id);
  markDirty(project, name, id);
}

function padStoreToIndex(
  project: ProjectState,
  store: NarcStore,
  name: NarcName,
  targetIndex: number,
  makeFiller: () => Uint8Array,
): number {
  let count = 0;
  while (store.rawFiles.length < targetIndex) {
    appendFile(project, store, name, makeFiller);
    count += 1;
  }
  if (store.rawFiles.length > targetIndex) {
    throw new Error(`${name} already extends beyond the new personal block at ${targetIndex}.`);
  }
  return count;
}

export function emptyLearnsetRecord(): Uint8Array {
  return Uint8Array.of(0xff, 0xff, 0xff, 0xff);
}

export function emptyEvolutionRecord(project: ProjectState, store: NarcStore, speciesId: number): Uint8Array {
  const sourceLength = store.rawFiles[speciesId]?.length ?? 0;
  const expectedLength = evolutionSlotCount(project) * 6;
  return new Uint8Array(Math.max(sourceLength, expectedLength));
}

function clearNestedFormMetadata(project: ProjectState, personalId: number, formCount: number): void {
  const record = decodeRecord(project, "personal", personalId);
  if (!record.raw || !record.readable) throw new Error(`Unable to initialize form personal record ${personalId}.`);
  record.raw.form_id = 0;
  record.raw.form = 0;
  record.raw.num_forms = formCount;
  record.readable.form_id = 0;
  record.readable.form = 0;
  record.readable.num_forms = formCount;
  markDirty(project, "personal", personalId);
}

function syncAlternateFormCounts(project: ProjectState, firstPersonalId: number, formCount: number): void {
  // Vanilla child records retain the species' total form count while their
  // form pointers stay zero. Frost uses that count to recognize their sprites.
  for (let id = firstPersonalId; id < firstPersonalId + formCount - 1; id += 1) {
    const record = decodeRecord(project, "personal", id);
    if (!record.raw || !record.readable) throw new Error(`Unable to update form personal record ${id}.`);
    if (record.raw.num_forms === formCount) continue;
    record.raw.num_forms = formCount;
    record.readable.num_forms = formCount;
    markDirty(project, "personal", id);
  }
}
