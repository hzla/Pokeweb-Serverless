import { publicAsset } from "../assetUrl";
import { BATTLE_TYPES } from "../pokeweb/constants";
import { bw2PickerFrame, normalizeSpriteSearch, spritePickerLabel, spriteSearchFilter } from "../pokeweb/overworldSpriteSearch";
import { overworldSpriteIds, spriteDirectionOffset, spriteSlugForOverworldSprite, type OverworldScene } from "../pokeweb/overworldModel";
import { availableHiddenItemSlot, canExpandHiddenItemTable, placeHiddenItem, replaceHiddenItemReward, type HiddenItemReward, type HiddenItemTable } from "../pokeweb/hiddenItemModel";
import { pokemonOverworldSpriteLabels, pokemonOverworldSpritePreview } from "../pokeweb/pokemonOverworldSprites";
import {
  addItemBallNpc,
  addTrainerNpcs,
  buildTrainerOverworldIndex,
  checkItemFlag,
  checkTrainerScript,
  inItemFlagBlock,
  DEFAULT_TRAINER_SIGHT,
  ITEM_BALL_SPRITE,
  readGroundItemScripts,
  replaceItemBallReward,
  suggestItemFlag,
  usedEventFlags,
  MAX_SHORTCUT_TRAINER_ID,
  suggestedTrainerSprite,
  TRAINER_PAIR_SCRIPT_BASE,
  TRAINER_SCRIPT_BASE,
  type GroundItemEntry,
  type TrainerOverworldIndex,
} from "../pokeweb/overworldShortcutModel";
import { getPokemonIconImage } from "../pokeweb/pokemonSpriteModel";
import { decodeRecord, type ProjectState } from "../pokeweb/projectStore";
import { getTrainerCount, getTrainerRecord, type TrainerRecord } from "../pokeweb/trainerModel";
import { escapeHtml } from "./dom";
import { renderPartyIcon, trainerDisplayName } from "./trainerDetail";
import { installPicker } from "./trainerInteractions";

const FACINGS = [
  { value: 0, label: "Up" },
  { value: 1, label: "Down" },
  { value: 2, label: "Left" },
  { value: 3, label: "Right" },
] as const;

type ShortcutChoice = { id: number; label: string };

/** Keeps the displayed choice tied to its ID when multiple rows have the same label. */
function installShortcutPicker(
  field: HTMLElement,
  choices: () => ShortcutChoice[],
  current: ShortcutChoice | undefined,
  onPick: (choice: ShortcutChoice) => boolean,
): void {
  let options: ShortcutChoice[] | undefined;
  field.textContent = current?.label ?? "";
  const picker = installPicker(field, () => {
    options = choices();
    return options.map(({ id, label }) => `${label} (${id})`);
  });
  field.addEventListener("focus", () => {
    picker?.open();
    window.setTimeout(() => {
      if (document.activeElement !== field) return;
      const range = document.createRange();
      range.selectNodeContents(field);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }, 0);
  });
  field.addEventListener("keydown", (event) => {
    if (picker?.handleKey(event)) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      if (event.key === "Escape") field.textContent = current?.label ?? "";
      field.blur();
    }
  });
  field.addEventListener("blur", () => {
    picker?.close();
    const picked = field.dataset.commitValue;
    const query = field.textContent?.trim() ?? "";
    delete field.dataset.commitValue;
    delete field.dataset.commitLabel;
    if (picked || query !== (current?.label ?? "")) {
      const id = /\((\d+)\)$/u.exec(picked ?? "")?.[1] ?? /^#?(\d+)$/u.exec(query)?.[1];
      const matches = options?.filter((option) => id !== undefined ? option.id === Number(id) : option.label.toLowerCase() === query.toLowerCase());
      const choice = matches?.length === 1 ? matches[0] : undefined;
      if (choice && onPick(choice)) current = choice;
    }
    field.textContent = current?.label ?? "";
  });
}

export function installTrainerReferencePicker(
  project: ProjectState,
  field: HTMLElement,
  trainerId: number,
  onPick: (trainerId: number) => boolean,
): void {
  const choiceFor = (id: number): ShortcutChoice | undefined => {
    try {
      const trainer = decodeRecord(project, "trdata", id).raw;
      if (!trainer) return undefined;
      const trainerClass = project.texts.banks.tr_classes?.[trainer.class] ?? "";
      const name = project.texts.banks.tr_names?.[id]?.trim() || `Trainer ${id}`;
      return { id, label: `${trainerClass} ${name}`.trim() };
    } catch {
      return undefined;
    }
  };
  installShortcutPicker(field, () => {
    const choices: ShortcutChoice[] = [];
    const count = Math.min(getTrainerCount(project), MAX_SHORTCUT_TRAINER_ID + 1);
    for (let id = 1; id < count; id += 1) {
      const choice = choiceFor(id);
      if (choice) choices.push(choice);
    }
    return choices;
  }, choiceFor(trainerId), (choice) => onPick(choice.id));
}

/** Opens a modal dialog inside host (so the editor's scoped styles reach it) and removes it once closed. */
function openDialog(host: HTMLElement, className: string, title: string, body: string): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = `ow-dialog ${className}`;
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `
    <header class="ow-dialog-head">
      <h2>${escapeHtml(title)}</h2>
      <button class="btn sm -ghost" type="button" data-dialog-close aria-label="Close">&times;</button>
    </header>
    ${body}`;
  dialog.querySelectorAll<HTMLButtonElement>("[data-dialog-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  // Inside the editor, so its scoped styles reach the dialog; showModal still lifts it above the page.
  (host.closest("#overworld-editor") ?? host.querySelector("#overworld-editor") ?? host).append(dialog);
  dialog.showModal();
  return dialog;
}

// ---------- Sprites ----------

/** An overworld sprite's down-facing frame, cut from its sheet once the image loads. */
export function spriteFrameHtml(spriteId: number, className = "", project?: ProjectState): string {
  const preview = project && pokemonOverworldSpritePreview(project, spriteId, 1);
  if (preview) return `<span class="ow-sprite-frame ${className}"><img src="${preview}" alt=""></span>`;
  const src = publicAsset(`images/overworlds/${spriteSlugForOverworldSprite(spriteId)}.png`);
  return `<span class="ow-sprite-frame ${className}"><img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async" data-sprite-frame="${project?.session.baseRom === "BW2" ? spriteId : ""}" onerror="this.hidden=true;this.parentElement?.classList.add('-missing')"></span>`;
}

/** Positions each sheet in [data-sprite-frame] on its down-facing frame. Frames are square: as tall as the sheet is wide. */
export function fitSpriteFrames(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>("img[data-sprite-frame]").forEach((image) => {
    const apply = () => {
      const frameCount = Math.max(1, Math.round(image.naturalHeight / Math.max(1, image.naturalWidth)));
      const offset = spriteDirectionOffset(frameCount, 1);
      const override = image.dataset.spriteFrame ? bw2PickerFrame(Number(image.dataset.spriteFrame), frameCount) : undefined;
      const frame = override ?? (offset === "f" ? 0 : offset);
      image.style.top = `${-frame * 100}%`;
    };
    if (image.complete && image.naturalHeight > 0) apply();
    else image.addEventListener("load", apply, { once: true });
  });
}

export type SpritePickerOptions = {
  current: number;
  /** Names to show beside a sprite id, such as the trainer class that wears it. */
  labels?: Map<number, string>;
  onPick: (spriteId: number) => void;
};

/** A grid of every overworld sprite, facing down; clicking one picks it. */
export function openSpritePicker(host: HTMLElement, project: ProjectState, options: SpritePickerOptions): void {
  const pokemon = pokemonOverworldSpriteLabels(project);
  const bw2 = project.session.baseRom === "BW2";
  const ids = [...new Set([...overworldSpriteIds(), ...pokemon.keys()])];
  const dialog = openDialog(
    host,
    "-sprites",
    "Choose a sprite",
    `<div class="ow-dialog-tools">
      <input class="ow-input" type="search" data-sprite-search placeholder="${bw2 ? "Search by name, tag or ID" : "Search by name or ID"}" aria-label="Search sprites" autocomplete="off" spellcheck="false">
      <span class="ow-muted" data-sprite-count></span>
    </div>
    <div class="ow-sprite-grid" role="listbox" aria-label="Sprites">
      ${ids
        .map((id) => {
          const name = spritePickerLabel(id, bw2, pokemon.get(id) ?? options.labels?.get(id));
          const title = name ? `${id}: ${name}` : String(id);
          const preview = pokemon.has(id) ? `<span class="ow-sprite-frame" data-pokemon-sprite="${id}"></span>` : spriteFrameHtml(id, "", project);
          const caption = pokemon.get(id)?.split(" (")[0] ?? String(id);
          return `<button class="ow-sprite-cell${id === options.current ? " is-current" : ""}" type="button" role="option" aria-label="${escapeHtml(title)}" aria-selected="${id === options.current}" data-sprite-id="${id}" data-search="${escapeHtml(bw2 ? normalizeSpriteSearch(title.replace(":", " ")) : `${id} ${name}`.toLowerCase())}" title="${escapeHtml(title)}">${preview}<span class="ow-sprite-id">${escapeHtml(caption)}</span></button>`;
        })
        .join("")}
    </div>`,
  );
  fitSpriteFrames(dialog);
  if (pokemon.size) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const holder = entry.target as HTMLElement;
        const src = pokemonOverworldSpritePreview(project, Number(holder.dataset.pokemonSprite), 1);
        if (src) {
          const image = new Image();
          image.src = src;
          image.alt = "";
          holder.append(image);
        }
        observer.unobserve(holder);
      }
    }, { root: dialog.querySelector(".ow-sprite-grid") });
    dialog.querySelectorAll("[data-pokemon-sprite]").forEach(holder => observer.observe(holder));
    dialog.addEventListener("close", () => observer.disconnect(), { once: true });
  }
  const search = dialog.querySelector<HTMLInputElement>("[data-sprite-search]")!;
  const count = dialog.querySelector<HTMLElement>("[data-sprite-count]")!;
  const cells = [...dialog.querySelectorAll<HTMLButtonElement>(".ow-sprite-cell")];
  const filter = () => {
    const matches = spriteSearchFilter(search.value, bw2);
    let shown = 0;
    for (const cell of cells) {
      const id = cell.dataset.spriteId ?? "";
      const match = matches(id, cell.dataset.search ?? "");
      cell.hidden = !match;
      if (match) shown += 1;
    }
    count.textContent = `${shown} sprite${shown === 1 ? "" : "s"}`;
  };
  search.addEventListener("input", filter);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const first = cells.find((cell) => !cell.hidden);
    first?.click();
  });
  dialog.querySelector(".ow-sprite-grid")?.addEventListener("click", (event) => {
    const cell = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-sprite-id]");
    if (!cell) return;
    options.onPick(Number(cell.dataset.spriteId));
    dialog.close();
  });
  filter();
  dialog.querySelector(".is-current")?.scrollIntoView({ block: "center" });
  search.focus();
}

/** Trainer class names by the sprite they wear on the maps, for the sprite grid's labels and search. */
export function spriteClassLabels(project: ProjectState, index: TrainerOverworldIndex): Map<number, string> {
  const classNames = project.texts.banks.tr_classes ?? [];
  const labels = new Map<number, string[]>();
  for (const [trainerClass, sprite] of index.spriteByClass) {
    const name = String(classNames[trainerClass] ?? "").trim();
    if (!name) continue;
    labels.set(sprite, [...(labels.get(sprite) ?? []), name]);
  }
  return new Map([...labels].map(([sprite, names]) => [sprite, [...new Set(names)].join(", ")]));
}

// ---------- Trainers ----------

export type TrainerShortcutOptions = {
  overworldId: number;
  position: { x: number; y: number };
  /** Overworld labels by id, to say where a trainer already stands. */
  overworldLabel: (overworldId: number) => string;
  onPlaced: (npcIndexes: number[]) => void;
};

/** "+ Trainer": pick a trainer, check its party, and place it as an NPC that battles on sight. */
export function openTrainerShortcut(host: HTMLElement, project: ProjectState, options: TrainerShortcutOptions): void {
  const index = buildTrainerOverworldIndex(project);
  const count = Math.min(getTrainerCount(project), MAX_SHORTCUT_TRAINER_ID + 1);
  const trainers: TrainerRecord[] = [];
  for (let id = 1; id < count; id += 1) {
    try {
      trainers.push(getTrainerRecord(project, id, { includeTexts: false }));
    } catch {
      // A damaged trainer record can't be placed; leave it out of the list.
    }
  }
  const optionLabel = (trainer: TrainerRecord) => `${String(trainer.readable.class ?? "").trim()} ${trainerDisplayName(trainer)}`.trim();
  const byId = new Map(trainers.map((trainer) => [trainer.id, trainer]));

  const state = { trainer: undefined as TrainerRecord | undefined, sprite: 1, partnerSprite: 1, direction: 1, sight: DEFAULT_TRAINER_SIGHT, pair: false };

  const dialog = openDialog(
    host,
    "-trainer",
    "Place a trainer",
    `<form class="ow-dialog-body" method="dialog">
      <div class="ow-row">
        <span class="ow-label">Trainer</span>
        <div class="ow-file-picker"><div contenteditable="true" spellcheck="false" data-trainer-picker aria-label="Trainer"></div></div>
      </div>
      <div class="ow-trainer-card" data-trainer-card hidden></div>
      <div class="ow-dialog-grid">
        <label class="ow-row">
          <span class="ow-label">Facing</span>
          <select class="ow-input" data-trainer-facing>${FACINGS.map((facing) => `<option value="${facing.value}" ${facing.value === state.direction ? "selected" : ""}>${facing.label}</option>`).join("")}</select>
        </label>
        <label class="ow-row">
          <span class="ow-label">Sight range</span>
          <input class="ow-input" data-trainer-sight type="number" min="0" max="15" step="1" value="${state.sight}">
        </label>
      </div>
      <fieldset class="ow-trainer-pair" data-trainer-pair hidden>
        <legend class="ow-label">Doubles battle</legend>
        <label><input type="radio" name="ow-trainer-pair" value="single" checked> One NPC</label>
        <label><input type="radio" name="ow-trainer-pair" value="pair"> A pair of NPCs</label>
        <span class="ow-trainer-partner" data-trainer-partner hidden>
          <span class="ow-muted">Partner</span>
          <button class="ow-sprite-button" type="button" data-pick-sprite="partner" title="Choose the partner's sprite" aria-label="Choose the partner's sprite"></button>
        </span>
      </fieldset>
      <p class="ow-muted ow-dialog-note" data-trainer-note></p>
      <footer class="ow-dialog-actions">
        <button class="btn sm -ghost" type="button" data-dialog-close>Cancel</button>
        <button class="btn sm -default" type="submit" data-trainer-place disabled>Place trainer</button>
      </footer>
    </form>`,
  );

  const picker = dialog.querySelector<HTMLElement>("[data-trainer-picker]")!;
  const card = dialog.querySelector<HTMLElement>("[data-trainer-card]")!;
  const facing = dialog.querySelector<HTMLSelectElement>("[data-trainer-facing]")!;
  const sight = dialog.querySelector<HTMLInputElement>("[data-trainer-sight]")!;
  const pairBox = dialog.querySelector<HTMLFieldSetElement>("[data-trainer-pair]")!;
  const partner = dialog.querySelector<HTMLElement>("[data-trainer-partner]")!;
  const partnerButton = partner.querySelector<HTMLButtonElement>("[data-pick-sprite]")!;
  const note = dialog.querySelector<HTMLElement>("[data-trainer-note]")!;
  const place = dialog.querySelector<HTMLButtonElement>("[data-trainer-place]")!;
  const labels = spriteClassLabels(project, index);

  const pickSprite = (which: "trainer" | "partner") =>
    openSpritePicker(host, project, {
      current: which === "trainer" ? state.sprite : state.partnerSprite,
      labels,
      onPick: (spriteId) => {
        if (which === "trainer") {
          if (state.partnerSprite === state.sprite) state.partnerSprite = spriteId;
          state.sprite = spriteId;
        } else {
          state.partnerSprite = spriteId;
        }
        render();
      },
    });

  const render = () => {
    const trainer = state.trainer;
    place.disabled = !trainer;
    card.hidden = !trainer;
    const doubles = Number(trainer?.raw.battle_type_1 ?? 0) === 1;
    pairBox.hidden = !doubles;
    if (!doubles) state.pair = false;
    partner.hidden = !state.pair;
    partnerButton.innerHTML = spriteFrameHtml(state.partnerSprite, "", project);
    if (!trainer) {
      note.textContent = "Type a trainer's name, class or id.";
      return;
    }
    const battle = BATTLE_TYPES[Number(trainer.raw.battle_type_1 ?? 0)] ?? "Singles";
    const placed = index.placements.get(trainer.id) ?? [];
    const placedText = placed.length
      ? `Already on ${[...new Set(placed.map((placement) => options.overworldLabel(placement.overworldId)))].slice(0, 3).join(", ")}${placed.length > 3 ? "…" : ""}.`
      : "";
    card.innerHTML = `
      <button class="ow-sprite-button -large" type="button" data-pick-sprite="trainer" title="Choose a sprite" aria-label="Choose a sprite">${spriteFrameHtml(state.sprite, "", project)}</button>
      <div class="ow-trainer-main">
        <div class="ow-trainer-name">${escapeHtml(optionLabel(trainer))} <span class="ow-muted">#${trainer.id}</span></div>
        <div class="ow-muted">${escapeHtml(battle)} · sprite ${state.sprite}</div>
        <div class="ow-trainer-party trainer-poks">${
          trainer.party.length
            ? trainer.party.map((pok) => `<span class="ow-trainer-mon">${renderPartyIcon(project, pok, "ow-trainer-icon")}<span>Lv ${pok.level}</span></span>`).join("")
            : `<span class="ow-muted">No Pokémon</span>`
        }</div>
        ${placedText ? `<div class="ow-trainer-placed">${escapeHtml(placedText)}</div>` : ""}
      </div>`;
    card.querySelector<HTMLButtonElement>("[data-pick-sprite]")?.addEventListener("click", () => pickSprite("trainer"));
    fitSpriteFrames(dialog);
    hydratePartyIcons(project, card);
    const scriptCheck = checkTrainerScript(project, trainer.id);
    if (!scriptCheck.ok) {
      place.disabled = true;
      note.textContent = scriptCheck.reason;
      return;
    }
    const where = `at ${options.position.x}, ${options.position.y}`;
    const expands = scriptCheck.expands ? " The trainer script table is expanded to include this trainer." : "";
    note.textContent = state.pair
      ? `Places two NPCs ${where} that battle the player together on sight, with scripts ${TRAINER_SCRIPT_BASE + trainer.id} and ${TRAINER_PAIR_SCRIPT_BASE + trainer.id}.${expands}`
      : `Places an NPC ${where} that battles the player on sight, with script ${TRAINER_SCRIPT_BASE + trainer.id}.${expands}`;
  };

  installShortcutPicker(picker, () => trainers.map((trainer) => ({ id: trainer.id, label: optionLabel(trainer) })), undefined, ({ id }) => {
    const trainer = byId.get(id)!;
    state.trainer = trainer;
    const sprite = suggestedTrainerSprite(project, index, Number(trainer.raw.class ?? 0));
    if (sprite !== undefined) {
      state.sprite = sprite;
      state.partnerSprite = sprite;
    }
    render();
    return true;
  });

  facing.addEventListener("change", () => {
    state.direction = Number(facing.value);
  });
  sight.addEventListener("change", () => {
    state.sight = Math.max(0, Math.min(15, Math.trunc(Number(sight.value) || 0)));
    sight.value = String(state.sight);
  });
  pairBox.addEventListener("change", () => {
    state.pair = pairBox.querySelector<HTMLInputElement>("input[value='pair']")?.checked ?? false;
    render();
  });
  partnerButton.addEventListener("click", () => pickSprite("partner"));
  dialog.querySelector("form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state.trainer) return;
    try {
      const indexes = addTrainerNpcs(project, options.overworldId, {
        trainerId: state.trainer.id,
        sprite: state.sprite,
        direction: state.direction,
        sight: state.sight,
        x: options.position.x,
        y: options.position.y,
        pair: state.pair ? { sprite: state.partnerSprite } : undefined,
      });
      dialog.close();
      options.onPlaced(indexes);
    } catch (error) {
      note.textContent = error instanceof Error ? error.message : String(error);
    }
  });

  render();
  picker.focus();
}

// ---------- Items ----------

type PlaceItemShortcut = {
  overworldId: number;
  position: { x: number; y: number };
  onPlaced: (npcIndex: number) => void;
};

type EditItemShortcut = {
  overworldId: number;
  npcIndex: number;
  entry: GroundItemEntry;
  onEdited: () => void;
};

type PlaceHiddenItemShortcut = PlaceItemShortcut & { hidden: true; scene: OverworldScene; table: HiddenItemTable };
type EditHiddenItemShortcut = Omit<EditItemShortcut, "npcIndex" | "entry"> & { hidden: true; furnitureIndex: number; entry: HiddenItemReward };

function itemIconSrc(itemName: string): string {
  return publicAsset(`images/item_sprites/${itemName.normalize("NFKD").replace(/[^a-zA-Z0-9]/gu, "").toLowerCase()}.png`);
}

/** Places or edits an item ball or native hidden pickup. */
export function openItemShortcut(host: HTMLElement, project: ProjectState, options: PlaceItemShortcut | EditItemShortcut | PlaceHiddenItemShortcut | EditHiddenItemShortcut): void {
  const edit = "entry" in options ? options : undefined;
  const hidden = "hidden" in options;
  const hiddenPlacement = "table" in options ? options : undefined;
  const hiddenSlot = hiddenPlacement && availableHiddenItemSlot(project);
  const expandHidden = hiddenPlacement && canExpandHiddenItemTable(project, hiddenPlacement.table);
  const itemNames = project.texts.banks.items ?? [];
  const itemCount = Math.max(itemNames.length, edit ? project.narcs.items?.fileCount ?? 0 : 0);
  const items: ShortcutChoice[] = [];
  for (let id = 1; id < itemCount; id += 1) {
    const label = itemNames[id]?.trim();
    if (label && label !== "???" && label !== "-----") items.push({ id, label });
    else if (edit && id < (project.narcs.items?.fileCount ?? 0)) items.push({ id, label: `Item ${id}` });
  }
  const current = edit && (items.find((item) => item.id === edit.entry.itemId) ?? { id: edit.entry.itemId, label: `Item ${edit.entry.itemId}` });
  const scriptFile = hidden ? undefined : readGroundItemScripts(project);
  const used = edit || hidden ? new Map<number, string>() : usedEventFlags(project);
  const maxQuantity = Math.max(999, edit?.entry.quantity ?? 0);
  const state = {
    item: current,
    quantity: edit?.entry.quantity ?? 1,
    flag: edit || hidden ? 0 : suggestItemFlag(project, used) ?? 0,
    sprite: ITEM_BALL_SPRITE,
  };

  const dialog = openDialog(
    host,
    "-item",
    hidden ? (edit ? "Edit hidden item" : "Place a hidden item") : (edit ? "Edit item ball" : "Place an item ball"),
    `<form class="ow-dialog-body" method="dialog">
      <div class="ow-row">
        <span class="ow-label">Item</span>
        <div class="ow-file-picker"><div contenteditable="true" spellcheck="false" data-item-picker aria-label="Item"></div></div>
      </div>
      <div class="ow-item-card">
        ${edit || hidden ? "" : '<button class="ow-sprite-button -large" type="button" data-pick-sprite title="Choose the ball\'s sprite" aria-label="Choose the ball\'s sprite"></button>'}
        <img class="ow-item-icon" data-item-icon alt="" hidden>
        <div class="ow-trainer-main">
          <div class="ow-trainer-name" data-item-name>No item chosen</div>
          <div class="ow-muted" data-item-script></div>
        </div>
      </div>
      <div class="ow-dialog-grid">
        <label class="ow-row">
          <span class="ow-label">Quantity</span>
          <input class="ow-input" data-item-quantity type="number" min="1" max="${maxQuantity}" step="1" value="${state.quantity}" required>
        </label>
        ${edit || hidden ? "" : `<label class="ow-row">
          <span class="ow-label">Event flag</span>
          <input class="ow-input" data-item-flag type="number" min="1" max="16383" step="1" value="${state.flag || ""}">
        </label>`}
        ${hiddenPlacement ? (["x", "y"] as const).map((axis) => `<label class="ow-row">
          <span class="ow-label">${axis.toUpperCase()}</span>
          <input class="ow-input" data-hidden-item-${axis} type="number" min="0" max="${(axis === "x" ? hiddenPlacement.scene.width : hiddenPlacement.scene.height) - 1}" step="1" value="${hiddenPlacement.position[axis]}" required>
        </label>`).join("") : ""}
        ${hiddenPlacement ? `<label class="ow-row">
          <span class="ow-label">Height</span>
          <input class="ow-input" data-hidden-item-height type="number" min="-2147483648" max="2147483647" step="1" value="0" required>
        </label>` : ""}
      </div>
      <p class="ow-dialog-note" data-item-flag-note role="status" ${edit || hidden ? "hidden" : ""}></p>
      <footer class="ow-dialog-actions">
        <button class="btn sm -ghost" type="button" data-dialog-close>Cancel</button>
        <button class="btn sm -default" type="submit" data-item-place disabled>${edit ? "Save item" : "Place item"}</button>
      </footer>
    </form>`,
  );

  const picker = dialog.querySelector<HTMLElement>("[data-item-picker]")!;
  const icon = dialog.querySelector<HTMLImageElement>("[data-item-icon]")!;
  const name = dialog.querySelector<HTMLElement>("[data-item-name]")!;
  const scriptLine = dialog.querySelector<HTMLElement>("[data-item-script]")!;
  const quantity = dialog.querySelector<HTMLInputElement>("[data-item-quantity]")!;
  const flag = dialog.querySelector<HTMLInputElement>("[data-item-flag]");
  const flagNote = dialog.querySelector<HTMLElement>("[data-item-flag-note]")!;
  const place = dialog.querySelector<HTMLButtonElement>("[data-item-place]")!;
  const spriteButton = dialog.querySelector<HTMLButtonElement>("[data-pick-sprite]");
  const x = dialog.querySelector<HTMLInputElement>("[data-hidden-item-x]");
  const y = dialog.querySelector<HTMLInputElement>("[data-hidden-item-y]");
  const height = dialog.querySelector<HTMLInputElement>("[data-hidden-item-height]");
  icon.addEventListener("error", () => {
    icon.hidden = true;
  });

  const render = () => {
    if (spriteButton) {
      spriteButton.innerHTML = spriteFrameHtml(state.sprite, "", project);
      fitSpriteFrames(spriteButton);
    }
    const item = state.item;
    name.textContent = item ? `${item.label}${state.quantity > 1 ? ` ×${state.quantity}` : ""}` : "No item chosen";
    if (item) {
      icon.hidden = false;
      icon.src = itemIconSrc(item.label);
    } else {
      icon.hidden = true;
    }
    const unchanged = edit && item?.id === edit.entry.itemId && state.quantity === edit.entry.quantity;
    if (hidden) {
      const slot = edit?.entry ?? hiddenSlot;
      scriptLine.textContent = slot ? `Hidden pickup · script ${slot.scriptId}` : expandHidden ? "New hidden pickup" : "All 255 hidden item slots are in use.";
      const validPosition = [x, y, height].every((input) => !input || input.validity.valid);
      place.disabled = !item || (!slot && !expandHidden) || !quantity.validity.valid || Boolean(unchanged) || !validPosition;
      return;
    }
    let scriptOk = Boolean(scriptFile);
    if (!scriptFile) {
      scriptLine.textContent = "The item ball script file isn't in the usual format.";
    } else if (item) {
      const shared = unchanged ? edit.entry : scriptFile.entries.find((entry) => entry.itemId === item.id && entry.quantity === state.quantity);
      if (shared) {
        scriptLine.textContent = `Uses item ball script ${shared.scriptId}.`;
      } else if (scriptFile.freeSlots > 0) {
        scriptLine.textContent = `Adds item ball script ${7000 + 800 - scriptFile.freeSlots} (${scriptFile.freeSlots} free).`;
      } else {
        scriptLine.textContent = "The item ball scripts are full (7000-7799). Pick an item and quantity that already has one.";
        scriptOk = false;
      }
    } else {
      scriptLine.textContent = "Type an item's name or id.";
    }
    if (edit) {
      flagNote.hidden = true;
      place.disabled = !item || !scriptOk || !quantity.validity.valid || Boolean(unchanged);
      return;
    }
    const check = checkItemFlag(project, state.flag, used);
    if (!state.flag) flagNote.textContent = "Every flag the item could use is taken. Enter one yourself.";
    else if (!check.ok) flagNote.textContent = check.reason ?? "";
    else flagNote.textContent = inItemFlagBlock(project, state.flag)
      ? `Flag ${state.flag} is free: no script, NPC or patch uses it, and it's in the block the game's own item balls use. Picking up the item sets it, which keeps the ball hidden.`
      : `Flag ${state.flag} is free: no script, NPC or patch uses it. It's outside the item ball block, so check the Flag reference if you've added events that set flags from code.`;
    flagNote.classList.toggle("-bad", Boolean(state.flag) && !check.ok);
    place.disabled = !item || !scriptOk || !check.ok;
  };

  installShortcutPicker(picker, () => items, current, (item) => {
    state.item = item;
    render();
    return true;
  });
  quantity.addEventListener("input", () => {
    state.quantity = Math.max(1, Math.min(maxQuantity, Math.trunc(Number(quantity.value) || 1)));
    render();
  });
  quantity.addEventListener("change", () => {
    quantity.value = String(state.quantity);
    render();
  });
  flag?.addEventListener("input", () => {
    state.flag = Math.trunc(Number(flag.value) || 0);
    render();
  });
  x?.addEventListener("input", render);
  y?.addEventListener("input", render);
  height?.addEventListener("input", render);
  spriteButton?.addEventListener("click", () =>
    openSpritePicker(host, project, {
      current: state.sprite,
      onPick: (spriteId) => {
        state.sprite = spriteId;
        render();
      },
    }),
  );
  dialog.querySelector("form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state.item || place.disabled) return;
    try {
      if ("entry" in options) {
        const changed = "hidden" in options
          ? replaceHiddenItemReward(project, options.overworldId, options.furnitureIndex, state.item.id, state.quantity)
          : replaceItemBallReward(project, options.overworldId, options.npcIndex, state.item.id, state.quantity);
        dialog.close();
        if (changed) options.onEdited();
        return;
      }
      if ("table" in options) {
        const index = placeHiddenItem(project, options.table, options.scene, {
          x: Number(x!.value), y: Number(y!.value), height: Number(height!.value), itemId: state.item.id, quantity: state.quantity,
        });
        dialog.close();
        options.onPlaced(index);
        return;
      }
      const result = addItemBallNpc(project, options.overworldId, {
        itemId: state.item.id,
        quantity: state.quantity,
        flag: state.flag,
        sprite: state.sprite,
        x: options.position.x,
        y: options.position.y,
      });
      dialog.close();
      options.onPlaced(result.npcIndex);
    } catch (error) {
      flagNote.textContent = error instanceof Error ? error.message : String(error);
      flagNote.hidden = false;
      flagNote.classList.add("-bad");
    }
  });

  render();
  picker.focus();
}

/** Draws party icons from the ROM, or the bundled image when the ROM has none. */
function hydratePartyIcons(project: ProjectState, root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(".wild").forEach((preview) => {
    const canvas = preview.querySelector<HTMLCanvasElement>("canvas.trainer-pokemon-rom-icon");
    const fallback = () => {
      const image = preview.querySelector<HTMLImageElement>("img[data-trainer-image-src]");
      if (!image) return;
      image.src = image.dataset.trainerImageSrc!;
      delete image.dataset.trainerImageSrc;
    };
    const spriteId = Number(canvas?.dataset.trainerPokemonSpriteId);
    const variant = canvas?.dataset.trainerPokemonIconVariant;
    if (!canvas || !Number.isInteger(spriteId) || (variant !== "male" && variant !== "female")) {
      fallback();
      return;
    }
    void Promise.resolve()
      .then(() => getPokemonIconImage(project, spriteId, variant))
      .then((image) => {
        if (!image || !canvas.isConnected) {
          fallback();
          return;
        }
        const frameHeight = Math.min(image.width, image.height);
        canvas.width = image.width;
        canvas.height = frameHeight;
        canvas.getContext("2d")?.putImageData(new ImageData(image.pixels.slice(0, image.width * frameHeight * 4), image.width, frameHeight), 0, 0);
        canvas.hidden = false;
        canvas.classList.add("-loaded");
        preview.querySelector<HTMLImageElement>("img[data-trainer-image-src]")?.remove();
      })
      .catch(() => fallback());
  });
}
