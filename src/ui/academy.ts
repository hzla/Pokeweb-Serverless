import { describeLevelRule, lessonLevelScripts, missingLevelRule } from "../pokeweb/academyLevelScripts";
import { renderLevelScriptEditor } from "./levelScriptEditor";
import { installPokemonOverworldSprites, pokemonOverworldSpritesStatus, preparePokemonOverworldSprites } from "../pokeweb/pokemonOverworldSprites";
import { scriptGlobals } from "../pokeweb/bw2ScriptGlobals";
import { macroExample } from "../pokeweb/bw2ScriptReference";
import { labPresets } from "../pokeweb/academyLabs";
import { labGuide } from "./academyLabGuide";
import { academyScriptSyntax } from "../pokeweb/academyScriptSyntax";
import { projectPresets } from "../pokeweb/academyProjects";
import "../styles/academy.css";
import {academySpeciesName, textRepairs, guardLessons,stationary,trainerPlacements,visiblePickups,hiddenPickups,partnerPresets} from "../pokeweb/academyAdvanced";
import { escapeHtml as esc } from "./dom";
import { lessonExample } from "../pokeweb/academyExamples";
import { lessonById, lessonNumber, nextLesson, scriptLessons, units, type ScriptLesson } from "../pokeweb/scriptLessons";
import {
  checkLesson,
  encounterSpecies,
  encounterSolution,
  composeSource,
  lessonSource,
  lastLessonEntry,
  freeTile,
  newActor,
  openLesson,
  spawnFor,
  triggerFits,
  type LessonSession,
  type Point,
} from "../pokeweb/academySession";
import { buildLessonTest, presets, scenarios } from "../pokeweb/academyBuild";
import { openTestBattleEmulator } from "../pokeweb/testBattleEmulatorLauncher";
import type { ProjectState } from "../pokeweb/projectStore";
import { Bw2ScriptCompileError } from "../pokeweb/bw2ScriptCompiler";
import { buildBw2ScriptSourceContext } from "../pokeweb/bw2ScriptContextModel";
import { bw2ScriptMessageReference } from "../pokeweb/bw2ScriptTextModel";
import { bw2RomScriptConstants } from "../pokeweb/bw2ScriptCompiler/scriptConstants";
import { bw2ScriptCommandHelp, bw2MovementCommandHelp } from "../pokeweb/bw2ScriptCommandHelp";
import { installBw2ScriptCodeEditor, type Bw2ScriptCodeEditor } from "./bw2ScriptCodeEditor";
import { installBw2DialoguePreview } from "./bw2DialoguePreview";
import { installBw2MapPreview, type Bw2MapPreview } from "./bw2MapPreview";
import { FACING_OPTIONS, NPC_FIELD_DEFS, renderFieldControl, renderFieldGroup, renderNpc, renderSpritePreview, type SidebarField } from "./overworldEditor";
import { openSpritePicker } from "./overworldShortcuts";
import { renderLessonToc } from "./academyToc";
import { formatAcademyCopy, plainAcademyCopy } from "./academyCopy";
import { spriteSlugForOverworldSprite } from "../pokeweb/overworldModel";

const msg = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Whether the lesson column is collapsed to its step rail; one setting for every lesson and ROM. */
const GUIDE_KEY = "pokeweb.academy.guide";
/** Allowed ranges of the Overworld tab's number fields; the rest take 0–65535. */
const FIELD_LIMITS: Record<string, [number, number]> = {
  sight: [0, 15],
  limitX: [0, 255],
  limitY: [0, 255],
  quantity: [0, 999],
  width: [1, 10],
  height: [1, 10],
};
/** A button with a data-act; by default the editor's small hexagonal button. */
const button = (name: string, label: string, cls = "btn sm -default") =>
  `<button type="button" data-act="${name}" class="${cls}">${label}</button>`;
const REVIEW_LESSON = "review-lesson-";

function renderLessonPrerequisites(lesson: ScriptLesson): string {
  if (!lesson.prerequisites.length) return "";
  const links = lesson.prerequisites.map((id) => {
    const earlier = lessonById(id);
    return `<li>${button(REVIEW_LESSON + id, formatAcademyCopy(`${lessonNumber(id)} · ${earlier.title}`), "ac-review-link")}</li>`;
  });
  return `<details class="ac-prerequisites"><summary>Builds on</summary><ul>${links.join("")}</ul></details>`;
}
/** A folder tab in an .md-tabs row; show() and showWarpMap() set aria-selected. */
const tab = (name: string, label: string) =>
  `<button type="button" role="tab" data-act="${name}" class="uv-tab" aria-selected="false">${label}</button>`;
const options = (values: [string | number, string][], selected: string | number) =>
  values
    .map(([key, text]) => `<option value="${esc(String(key))}" ${key === selected ? "selected" : ""}>${esc(text)}</option>`)
    .join("");
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function guide({ lesson }: LessonSession) {
  return [lesson.setup, lesson.task, lesson.challenge];
}

const relatedMacros: Record<number, string[]> = {
  5: ["show_info"],
  10: ["give_item_wait", "receive_item", "receive_item_wait"],
  11: ["give_item_unchecked", "give_item_unchecked_wait"],
  40: ["say_cry"],
  44: ["say_and_close", "say_and_close_all", "say_no_wait"],
  45: ["move_together"],
  47: ["pan_camera", "return_camera"],
  54: ["open_shop", "prompt_save", "disconnect"],
  56: ["give_musical_prop", "give_funfest_item"],
  70: ["start_companion_following", "stop_companion_following"],
  71: ["explain_team_restriction"],
  104: ["start_companion_following", "stop_companion_following"],
  129: ["open_shop", "give_item_once"],
};

function relatedExamples(id: number) {
  const names = relatedMacros[id];
  if (!names) return "";
  return `<details><summary>Related macros</summary>${names.map(name => {
    const { source, description, global } = macroExample(name);
    return `<pre>${esc(source)}</pre><p>${global ? "Global " + global + " · " : ""}${esc(description)}</p>`;
  }).join("")}</details>`;
}

function hint(s: LessonSession) {
  const { lesson: l, example: e, room: r } = s;
  if (s.draft.levels) return l.id === 134 ? "Work is the ID assigned to stage. Fire when is the value you're checking it against."
    : l.id === 135 ? "Both rules use the same work. Change Fire when and Script ID for the second visit."
    : "Look for the entry that sets or clears the guard's flag. That one needs to run before the NPCs load.";
  if(s.trace)return s.trace.label+" → "+s.trace.value;
  if(textRepairs[l.id])return textRepairs[l.id];
  if (l.id === 133) return `Virizion → SPECIES_VIRIZION\nSnivy (patch) → SPECIES_SNIVY\nScript → ${r.entry}\nEvent flag → ${s.bindings.flag}\n\nif encounter_result == 0\n  set_flag ${s.bindings.flag}\n  actor_delete ${s.bindings.actor}\nend`;
  if(l.id===58)return "NPC "+(s.bindings.actor+1)+" → Entry "+(r.entry+1);
  if(l.id===66)return "Event flag → 0";
  if (l.id===67) return "Sight range → 1 · Facing → Down";
  if (l.id===4) return "Movement → Look around in place\nMove limit X → 1\nMove limit Y → 1";
  if (l.id===18) return "Event flag → " + s.bindings.flag;
  if (l.id===24) return "W → 2 tiles";
  if (l.id===36) return "Sight range → 3";
  if (l.id===22) return `Zone ${r.door.targetZone}, warp ${r.door.targetWarpId}`;
  if (l.id===23) return `Zone ${r.zone} → ${s.second.zone}, warp ${s.second.door.index}\nZone ${s.second.zone} → ${r.zone}, warp ${r.door.index}`;
  if([77,78].includes(l.id))return l.task;
  if(l.id===65)return "The second NPC needs its own flag. Use "+s.bindings.spare+" in both places.";

  if (l.id === 3) return `say message: ${s.base}\nNPC script → ${r.entry}`;
  if (l.id === 46)
    return "play_sound 1351\n\nOptional experiment\nfield_set_weather 12, 3\nbgm_play 1038\nsleep 60\nfield_set_weather 0, 3\nbgm_change_map";
  if (l.id === 27) return e.travel;
  if (e.change) return e.change;
  return guide(s).slice(0, 2).join("\n");
}

export function renderAcademy(project: ProjectState, root: HTMLElement, exit: () => void) {
  const key = "pokeweb.academy.v1." + project.romInfo.idCode + "." + project.romInfo.fileName + "." + project.romInfo.size;
  const saved = read(key),
    completed = new Set<number>(Array.isArray(saved?.completed) ? saved.completed : []);
  let current = scriptLessons.find((l) => l.id === saved?.current) ?? scriptLessons[0];
  let epoch = 0,
    clearView: (() => void) | undefined;
  const save = () => write(key, { current: current.id, completed: [...completed] });
  const clear = () => {
    epoch++;
    clearView?.();
    clearView = undefined;
    root.onclick = null;
  };
  const top = (inCatalog = false) =>
    `<header class="ac-bar">${inCatalog ? "" : button("course", "All lessons")}<span class="ac-spacer"></span><span class="ac-progress"><span class="ac-gauge" role="progressbar" aria-label="Lessons done" aria-valuemin="0" aria-valuemax="${scriptLessons.length}" aria-valuenow="${completed.size}"><span style="width:${(100 * completed.size) / scriptLessons.length}%"></span></span>${completed.size} / ${scriptLessons.length} done</span></header>`;
  function catalog() {
    clear();
    root.innerHTML = `<section class="academy">${top(true)}<main class="ac-library ac-toc-scroll"><div class="ac-title"><div><h1>Learn Scripting</h1><p>Build an interaction, then play it in a private copy of your ROM.</p></div>${button("resume", "Continue with lesson " + lessonNumber(current.id), "btn -primary")}</div><div class="ac-toc-host"></div></main></section>`;
    renderLessonToc(root.querySelector<HTMLElement>(".ac-toc-host")!, {
      current: current.id,
      completed,
      onOpen: (id) => void open(lessonById(id)),
    });
    root.onclick = (event) => {
      const action = (event.target as HTMLElement).closest("button")?.dataset.act;
      if (action === "exit") exit();
      else if (action === "resume") void open(current);
    };
  }
  async function open(l: ScriptLesson) {
    clear();
    current = l;
    save();
    const request = epoch;
    root.innerHTML = `<section class="academy">${top()}<div class="ac-library">Preparing a practice copy…</div></section>`;
    root.onclick = (event) => {
      const a = (event.target as HTMLElement).closest("button")?.dataset.act;
      if (a === "exit") exit();
      if (a === "course") catalog();
      if (a?.startsWith(REVIEW_LESSON)) void open(lessonById(Number(a.slice(REVIEW_LESSON.length))));
    };
    try {
      const session = await openLesson(project, l.id);
      if (request !== epoch) return;
      clearView = workspace(root, session, top(), key, (action) => {
        if (action === "exit") exit();
        else if (action === "course") catalog();
        else if (action === "next" || action === "skip") {
          // Next lesson is always open; only a lesson that passed its checks counts as done.
          if (action === "next") completed.add(l.id);
          save();
          const next = nextLesson(l.id);
          if (next) void open(next);
          else catalog();
        } else void open(lessonById(Number(action)));
      });
    } catch (error) {
      if (request !== epoch) return;
      const sample = lessonExample(l.id, {
        entry: 3,
        actor: 3,
        other: 1,
        flag: 1200,
        stage: 0x41ae,
        messages: [2, 3, 4, 5, 6, 7, 8],
        destination: { zone: 128, x: 10, y: 8 },
        x: 5,
        y: 7,
      });
      const example = [8, 9, 22, 23, 36,51,52,53,67,69,77,78,98,117].includes(l.id) ? "" : [sample.definitions, sample.solution].join("\n");
      root.innerHTML = `<section class="academy">${top()}<article class="ac-library"><h1 class="ac-prose">${formatAcademyCopy(l.title)}</h1><p class="ac-prose">${formatAcademyCopy(l.concept)}</p>${renderLessonPrerequisites(l)}<p class="ac-error">${esc(msg(error))}</p>${example ? '<p class="ac-muted">Example with sample IDs</p><pre>'+esc(example)+'</pre>' : ""}${button("course", "Choose another lesson")}</article></section>`;
    }
  }
  void open(current);
  return clear;
}

function workspace(root: HTMLElement, s: LessonSession, bar: string, key: string, navigate: (action: string) => void) {
  const { lesson: l, room: r, bindings: b, example: e } = s,
    id = l.id;
  const start = structuredClone(s.draft);
  const destination = [114,130,131].includes(id) ? s.second : s.warpDestination;
  const originalDraftKey = key + "." + id;
  const roomSignature = [r.zone, r.file, r.bank, r.entry, r.speaker.message, b, r.messages];
  const signature = JSON.stringify([...roomSignature, start.code]);
  const originalDraft = read(originalDraftKey);
  const updateDialogue = (code: string) => {
    let renamed = code.replace(/^(\s*)talk(?=\s+message:|\s*\()/gm, "$1say");
    if (id === 44) renamed = renamed.replace(
      /^([ \t]*)msg_actor_ex 1024, (\d+), (\d+), 0, 0\r?\n\1wait_last\r?\n\1msg_win_close_all$/gm,
      "$1say $2, actor: $3",
    );
    if ([16, 19, 28, 42].includes(id)) {
      renamed = renamed
        .replace(/^([ \t]*)trainer_card_has_badge has_badge, (\d+)$/gm, "$1has_badge = trainer_card_has_badge $2")
        .replace(/^([ \t]*if has_badge) == 1$/gm, "$1");
    }
    if (id === 17 || id === 21) {
      renamed = renamed
        .replace(/^([ \t]*)item_check_count 17, (\d+), has_items$/gm, "$1has_items = item_check_count ITEM_POTION, $2")
        .replace(/^([ \t]*item_sub )17(?=,)/gm, "$1ITEM_POTION")
        .replace(/^([ \t]*if has_items) == 1$/gm, "$1");
    }
    if ([10, 11, 12, 13, 21, 42, 54, 55, 56, 65, 73, 75, 79, 80, 89, 100].includes(id)) {
      const items: Record<string, string> = { 4: "ITEM_POKE_BALL", 17: "ITEM_POTION", 18: "ITEM_ANTIDOTE" };
      renamed = renamed
        .replace(/^([ \t]*)item_check_space (4|17|18), (\d+), has_space$/gm, "$1has_space = item_check_space $2, $3")
        .replace(/\b(item_check_space |give_item item: |word_set_item_name 0, )(4|17|18)(?=,|\r?$)/gm,
          (_, command, item) => command + items[item])
        .replace(/^([ \t]*if has_space) == 1$/gm, "$1");
    }
    if ([29, 30, 31, 32, 37, 40, 41, 50, 57, 81, 82, 83, 84, 85, 87].includes(id)) {
      const giftWork = id === 32 ? "choice" : "gift_species";
      renamed = renamed
        .replace(/^([ \t]*)(poke_party_add(?:_egg)?) gift_added, /gm, "$1gift_added = $2 ")
        .replace(/(gift_added = poke_party_add )0x8020(?=,)/g, "$1" + giftWork)
        .replace(/\b(poke_party_add(?:_egg)? |pv_play |call_wild_battle_ex |word_set_poke_species 0, |gift_species = )(\d+)(?=,|\r?$)/gm,
          (_, command, id) => command + academySpeciesName(Number(id)));
      if (id === 32) renamed = renamed
        .replace(/\blist_menu_init_tr\b/g, "list_menu_init_top_right")
        .replace(/^( *list_menu_add \d+, 65535, )(495|498|501)$/gm,
          (_, command, id) => command + academySpeciesName(Number(id)))
        .replace(/^( *list_menu_add \d+, 65535, )(?:64507|65534)$/gm, "$1CANCEL")
        .replace(/^( *if choice != )(?:64507|65534)$/gm, "$1CANCEL");
    }
    if (id === 91) {
      return renamed.replace(
        /^([ \t]*)message_actor 1024, (\d+), 0, 0\n\1list_menu_init_tr 31, 5, 0, 1, 0x8020\n\1list_menu_add (\d+), 65535, 1\n\1list_menu_add (\d+), 65535, ([12])\n\1list_menu_add (\d+), 65535, 64507\n\1list_menu_show\n\1msg_win_close_all$/gm,
        (_, indent, question, first, second, result, cancel) =>
          indent + "choice = choose message: " + question + ", options: [" + first + (result === "2" ? ", " + second : "") + "], cancel: " + cancel,
      );
    }
    if (id !== 14) return renamed;
    return renamed.replace(
      /^([ \t]*)face_player\n\1message_actor 1024, (\d+), 0, 0\n\1yes_no_win player_choice\n\1msg_win_close_all$/gm,
      "$1player_choice = ask message: $2",
    );
  };
  let previousSource: string | undefined;
  try {
    const previousSignature = JSON.parse(originalDraft?.signature ?? "null");
    if (Array.isArray(previousSignature) && JSON.stringify(previousSignature.slice(0, -1)) === JSON.stringify(roomSignature)) {
      const source = previousSignature.at(-1);
      if (typeof source === "string") previousSource = academyScriptSyntax(updateDialogue(source));
    }
  } catch {
    // An invalid signature cannot identify a draft for this room.
  }
  const renamedWork = previousSource !== undefined && /\banswer\b/.test(previousSource) && !/\banswer\b/.test(start.code);
  // Keep edited drafts from the earlier examples in their original storage slot.
  const changedExample = previousSource !== undefined && previousSource !== start.code &&
    [11, 13, 45, 47, 48, 65, 73, 75, 79, 80, 100].includes(id);
  const draftKey = renamedWork ? originalDraftKey + ".named-work" : changedExample ? originalDraftKey + ".macros" : originalDraftKey;
  let saved = draftKey === originalDraftKey ? originalDraft : read(draftKey);
  if ((renamedWork || changedExample) && !saved && typeof originalDraft.draft?.code === "string" && academyScriptSyntax(updateDialogue(originalDraft.draft.code)) === previousSource) {
    saved = { signature, draft: { ...originalDraft.draft, code: start.code } };
  }
  if (id < 117 && !renamedWork && previousSource === start.code && typeof saved?.draft?.code === "string") {
    saved = { signature, draft: { ...saved.draft, code: academyScriptSyntax(updateDialogue(saved.draft.code)) } };
  }
  if (id === 23 && saved?.signature === signature && typeof saved.draft?.reciprocal === "boolean") {
    const { reciprocal, ...oldDraft } = saved.draft;
    const connected = reciprocal && oldDraft.target === s.second.zone && oldDraft.slot === s.second.door.index;
    saved = { signature, draft: { ...oldDraft,
      returnTarget: connected ? r.zone : -1,
      returnSlot: connected ? r.door.index : -1,
    } };
  }
  if (saved?.signature === signature && saved.draft && saved.draft.height === undefined) {
    saved = { signature, draft: { ...saved.draft, height: 1 } };
  }
  if (
    saved?.signature === signature &&
    Array.isArray(saved.draft?.texts) &&
    saved.draft.texts.every(
      (pair: unknown) =>
        Array.isArray(pair) && Number.isInteger(pair[0]) && pair[0] >= 0 && pair[0] < 16384 && typeof pair[1] === "string",
    ) &&
    (!start.levels || (Array.isArray(saved.draft.levels) && saved.draft.levels.every((row: Record<string, number>) =>
      row && [1, 2, 3, 4].includes(row.type) && Number.isInteger(row.entry) &&
      (row.type !== 1 || (Number.isInteger(row.work) && Number.isInteger(row.value)))))) &&
    Array.isArray(saved.draft.actors) &&
    saved.draft.actors.length <= 12 &&
    saved.draft.actors.length >= start.actors.length &&
    saved.draft.actors.every(
      (a: Record<string, unknown>) => a && Object.keys(newActor(r.spot, 0)).every((k) => Number.isInteger(a[k])),
    ) &&
    Number.isInteger(saved.draft.point?.x) &&
    Number.isInteger(saved.draft.point.y) &&
    scenarios(id).includes(saved.draft.preset) &&
    Object.keys(start).every((k) => typeof saved.draft[k] === typeof start[k as keyof typeof start])
  ) {
    const texts = [...start.texts];
    for (const [i, value] of saved.draft.texts) texts[i] = value;
    if (Array.from(texts).every((t) => typeof t === "string")) s.draft = { ...saved.draft, texts };
  }
  const d = s.draft;
  let timer: ReturnType<typeof setTimeout> | undefined,
    stopped = false,
    checked = false,
    played = false,
    version = 0,
    testing = false;
  let message = s.existing || (id === 3 && !d.texts[s.base]) ? r.speaker.message : Math.min(s.base, d.texts.length - 1);
  let panel = textRepairs[id]||id===52?"text":s.door || s.pickup || [134, 135, 2, 4, 6, 18, 24, 36,51,58,66,67,69,94,133].includes(id) ? "world" : id === 3 && !d.added ? "text" : "code";
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const steps = guide(s);
  const patch = id === 133 ? pokemonOverworldSpritesStatus(s.p) : undefined;
  const note=id===57?"Grass "+b.starters![0]+" · Fire "+b.starters![1]+" · Water "+b.starters![2]:
  id===5?"Sign styles · :info, :town, :post, :road":
  id===65?"Pickup flags "+b.flag+" and "+b.spare:
  id===74?"Rematch trainer "+b.rematch:
  b.duo?"Doubles team "+b.duo+" · "+(s.p.texts.banks.tr_names?.[b.duo]??""):
  id===76?"Introduction → Message "+s.base:
  guardLessons.includes(id)?"Origin ("+b.x+", "+b.y+") · Stage 1 → Entry "+(r.entry+1):"";
  const showFields = !!d.levels || !!s.trace || [4,18,22,23,24,36,58,66,67,77,78].includes(id) || !!textRepairs[id];
  const useSteps = s.existing && id!==125;
  const solution = d.levels ? lessonLevelScripts(id, b).map(describeLevelRule).join("\n") : showFields ? hint(s) : useSteps ? steps.join("\n") : e.solution;
  root.innerHTML = `<section class="academy ow-scope${read(GUIDE_KEY) === "collapsed" ? " is-collapsed" : ""}">${bar}
  <p class="ac-step-strip" id="ac-step-strip" aria-live="polite"></p>
  <div class="ac-grid">
    <div class="ac-toc-drawer" role="dialog" aria-label="Lessons" hidden>
      <div class="ac-toc-drawer-head"><h2>Lessons</h2><button type="button" data-act="lessons-close" class="btn sm -default">Close</button></div>
      <div class="ac-toc-scroll"><div class="ac-toc-host"></div></div>
    </div>
    <aside class="ac-guide">
      <nav class="ac-rail" aria-label="Lesson steps">
        <button type="button" data-act="guide-show" class="btn sm -default" title="Show lesson" aria-label="Show lesson">&rsaquo;</button>
        ${steps.map((step, i) => `<button type="button" data-act="step${i}" class="ac-rail-step" title="${esc(plainAcademyCopy(step))}" aria-label="Step ${i + 1}: ${esc(plainAcademyCopy(step))}">${i + 1}</button>`).join("")}
      </nav>
      <div class="ac-guide-head"><button type="button" data-act="lessons" class="ac-go" aria-haspopup="dialog" aria-expanded="false" title="Find a lesson"><span>${lessonNumber(id)} · ${formatAcademyCopy(l.title)}</span></button><button type="button" data-act="guide-hide" class="btn sm -default" title="Hide lesson" aria-label="Hide lesson">&lsaquo;</button></div>
      <p class="ac-muted ac-unit-name">Unit ${l.unit} · ${esc(units[l.unit])}</p>
      <h1 class="ac-prose">${formatAcademyCopy(l.title)}</h1><p class="ac-prose">${formatAcademyCopy(l.concept)}</p>
      ${renderLessonPrerequisites(l)}
      ${labGuide(s)}
      ${note?'<p class="ac-note">'+esc(note)+'</p>':""}
      ${s.trace?`<div class="ac-trace"><h3>ROM data</h3><pre>${esc(s.trace.detail)}</pre><label>${esc(s.trace.label)} <input id="ac-response" type="number" min="0" step="1" value="${d.response===-1?"":Number(d.response)}"></label></div>`:""}
      <ol>${steps.map((step, i) => `<li>${button("step" + i, `<b>${i + 1}</b><span class="ac-prose">${formatAcademyCopy(step)}</span>`, "ac-step")}</li>`).join("")}</ol>
      ${id === 1 ? "" : `<details><summary>Hint</summary><pre>${formatAcademyCopy(hint(s))}</pre></details>
      ${id === 32 ? `<details><summary>Menu parameters</summary>
        <pre>list_menu_init_top_right 31, 5, 0, 1, 0x8020</pre>
        <dl class="ac-trigger-settings">
          <dt>31, 5</dt><dd>X and Y in 8-pixel tiles. The menu’s top-right corner sits at this point.</dd>
          <dt>0</dt><dd>Highlight the first option.</dd>
          <dt>1</dt><dd>Allow cancellation with B.</dd>
          <dt>0x8020</dt><dd>Store the selected row’s value in <code>choice</code>.</dd>
        </dl>
        <pre>list_menu_add ${b.messages[4]}, NO_HINT, CANCEL</pre>
        <p>The first number is the ID of the text entry for that option. For example, to rename Cancel you can just edit entry ${b.messages[4]} under <code>Texts</code>.</p>
        <p><code>NO_HINT</code> is 65535. You can replace it with a text entry ID or put the hint directly in double quotes. <code>CANCEL</code> is <code>65534</code>, the value returned by B. Both paths skip the gift.</p>
      </details>` : ""}
      ${id === 104 ? `<details><summary>How the partner is chosen</summary>
        <p>The level script runs entry ${r.entry} before loading the NPCs. Whichever NPC shows up will run entry ${r.entry + 1} when you talk to them.</p>
        <p><code>trainer_card_get_sex</code> returns 0 for Nate and 1 for Rosa. If you picked Nate we hide Nate and clear Rosa’s spawn flag so she shows up.</p>
        <p>We add <code>starter_pokemon_type</code> to the first trainer ID for that partner. For example, picking the Fire starter adds 1 to Rosa’s first ID of 363 so she’ll use team 364.</p>
      </details>` : ""}
      ${id === 133 ? `<details id="ac-sprite-patch" ${patch === "ready" && d.actors[0] && !encounterSpecies(s) && d.code.includes("SPECIES_SNIVY") ? "open" : ""}><summary>Pokémon Overworld Sprites patch</summary>
        <p>Snivy doesn't have an NPC sprite in vanilla BW2. In your project go to <b>Code Injection → Minor Features/Add-ons → Pokémon Overworld Sprites</b> and click <b>Apply Patch</b>.</p>
        <p>Search for Snivy in the sprite picker. Pick a regular sprite and use <code>SPECIES_SNIVY</code> in both commands. Snivy's species ID is 495, but its sprite ID depends on your ROM.</p>
        <p>When adding this to your own map, use a free event flag and change <code>actor_delete</code> to use the new NPC's Object ID.</p>
        <div id="ac-sprite-status">${s.spriteError ? esc(s.spriteError) : patch === "unsupported" ? "The patch requires US Black 2 or White 2 revision 0. You can still use Virizion." :
          patch === "installed" ? "Installed · You can use Snivy in this lesson." : button("practice-sprites", "Apply to practice copy only")}</div>
      </details>` : ""}
      ${relatedExamples(id)}
      <details><summary>Show solution</summary><pre id="ac-solution">${showFields || useSteps ? formatAcademyCopy(solution) : esc(solution)}</pre>${!useSteps && (!showFields || textRepairs[id]) ? button("solution", "Use example") : ""}</details>`}
    </aside>
    <section class="ac-center">
      ${
        s.mapOnly
          ? `<div class="ac-tools"><strong>Overworld ${r.scene.overworldId}</strong><span>·</span><span>${s.door ? "Warp " + r.door.index : s.pickup ? (visiblePickups.includes(id) ? "Item ball" : "Hidden item") : id===69?"Trainer pair · "+b.duo:"Trainer 5 · Global script 3005"}</span></div>`
          : `<div class="ac-tools"><strong>Script ${r.file}</strong><span>·</span><span>Entry ${s.existing ? r.speaker.script : r.entry}</span><span class="ac-spacer"></span>${button("copy", "Copy code")}</div>
      <div class="ac-tabs md-tabs" role="tablist" aria-label="Lesson files">${tab("code", "Script")}${tab("text", "Texts")}${tab("world", "Overworld")}${tab("whole", "Full file")}</div>`
      }
      <div class="ac-pane" data-pane="code"><div id="ac-add-entry">${button("entry", "Add entry", "btn -primary")}</div><div id="ac-code"></div><div id="ac-help"></div></div>
      <div class="ac-pane" data-pane="text"><div class="ac-row"><label>Bank ${r.bank} · Message <select id="ac-message"></select></label>${button("newtext", "Add message")}</div><textarea id="ac-text" aria-label="Message text" rows="6" spellcheck="true"></textarea><p>Use <code>\\n</code> for a line break and <code>\\r\\n</code> for a new page.</p><details><summary>Original text</summary><p id="ac-before"></p></details></div>
      <div class="ac-pane" data-pane="world" id="ac-world"></div>
      <div class="ac-pane" data-pane="whole"><p class="ac-muted">You can edit the current entry under Script.</p><pre id="ac-full"></pre></div>
    </section>
    <aside class="ac-right">
      ${destination ? `<div class="ac-tabs md-tabs ac-warp-map-tabs" role="tablist" aria-label="Warp maps">${tab("origin-map", "Zone " + r.zone)}${tab("destination-map", "Zone " + destination.zone)}</div>` : ""}
      <div class="ac-location" id="ac-map-location"><strong>${esc(r.scene.locationName)}</strong> · Zone ${r.zone} · Overworld ${r.scene.overworldId}</div>
      <div class="bw2-script-map" id="ac-map"></div>
      ${destination ? '<div class="bw2-script-map" id="ac-destination-map" hidden></div>' : ""}
      <div class="ac-map-key"><span class="ac-key -target">Interaction</span><span class="ac-key -player">Player</span><span class="ac-spacer"></span><span id="ac-coords"></span></div>
      <div class="ac-tools" ${s.mapOnly ? "hidden" : ""}><strong id="ac-caption"></strong><span class="ac-spacer"></span>${button("text", "Edit text")}</div>
      <div id="ac-dialogue" ${s.mapOnly ? "hidden" : ""}></div><div id="ac-flow"></div>
    </aside>
  </div>
  <div class="ac-feedback" role="status" aria-live="polite"></div>
  <footer class="ac-footer">${button("reset", "Reset lesson", "btn -default")}${button("check", "Check my work", "btn -default")}<span class="ac-spacer"></span>
    <select id="ac-state" aria-label="Test save">${options(
      scenarios(id).map((k) => [k, labPresets[id]?.[k] ?? projectPresets[id]?.[k] ?? presets[k]]),
      d.preset,
    )}</select>
    ${button("test", "Test in game", "btn -primary")}${button("next", !nextLesson(id) ? "Finish course" : "Next lesson", "btn -default")}</footer>
  </section>`;
  const status = (value: string, error = false) => {
    const el = q(".ac-feedback");
    el.innerHTML = formatAcademyCopy(value);
    el.classList.toggle("ac-error", error);
  };
  const response=q<HTMLInputElement>("#ac-response");
  if(response)response.oninput=()=>{d.response=response.value===""?-1:response.valueAsNumber;changed();map.redraw?.();};
  function persist() {
    const texts = d.texts.flatMap((value, i) => (value === start.texts[i] ? [] : [[i, value]]));
    if (!write(draftKey, { signature, draft: { ...d, texts } }))
      status("Browser storage unavailable. Keep this tab open to retain practice.", true);
  }
  function changed() {
    checked = false;
    played = false;
    version++;
    clearTimeout(timer);
    // eslint-disable-next-line no-restricted-globals -- debounce: save the draft once typing pauses
    timer = setTimeout(persist, 400);
    status("");
    if (id===128) updateRoute();
    updateNext();
  }
  const path = q<HTMLSelectElement>("#ac-path");
  function updateRoute() {
    const route = q("#ac-route");
    try {
      checkLesson(s);
    } catch (error) {
      route.innerHTML=formatAcademyCopy(msg(error));
      return;
    }
    const prize=d.preset==="claimed"?"already claimed":d.preset==="stack"?"Bag full":"Potion + set flag";
    const outcomes:Record<string,string>={prize:"1 → "+prize,rules:"2 → rules",cancel:"64507 → Cancel",back:"65534 → B"};
    route.textContent=(path.value==="no"?"No (1) → close → goodbye":"Yes (0) → close → menu\n"+outcomes[path.value])+"\nfinish_interaction → movement restored";
  }
  if(path) { path.onchange=updateRoute; updateRoute(); }
  function updateNext() {
    let step = 1;
    if (d.code === start.code && e.change && id !== 3 && !s.existing && !checked && !played) step = 0;
    if (id === 1 && panel !== "text" && d.texts[r.speaker.message] === r.messages[r.speaker.message]) step = 0;
    if (((id === 2 || id === 6) && !d.actors.length) || (s.pickup && !d.linked)) step = 0;
    if (id === 23) {
      if (d.target !== s.second.zone || d.slot !== s.second.door.index) step = 0;
      else if (d.returnTarget !== r.zone || d.returnSlot !== r.door.index) step = 1;
      else step = 2;
    }
    if (id === 3) step = !d.texts[s.base]?.trim() ? 0 : d.added && d.code !== start.code ? 2 : 1;
    if (id === 133) {
      const species = encounterSpecies(s);
      const ready = d.added && !d.code.includes("SPECIES_ZAPDOS") && d.code.includes("set_flag " + b.flag);
      step = !species || d.actors[0].flag !== b.flag ? 0 : ready ? 2 : 1;
      q("#ac-solution").textContent = encounterSolution(s);
      steps[1] = l.task.replace("SPECIES_VIRIZION", academySpeciesName(species ?? 640));
      q('[data-act="step1"] .ac-prose').innerHTML = formatAcademyCopy(steps[1]);
      const rail = q('.ac-rail-step[data-act="step1"]');
      rail.title = plainAcademyCopy(steps[1]);
      rail.setAttribute("aria-label", "Step 2: " + rail.title);
    }
    if (d.levels) {
      const missing = missingLevelRule(id, b, d.levels);
      step = !missing && d.levels.length === lessonLevelScripts(id, b).length ? 2 :
        id === 134 ? Number(!!q(".ow-level-form")) : id === 136 ? Number(panel === "world") : Number(!!d.levels.length);
    }
    if(s.trace&&d.response===-1)step=0;
    if (checked) step = 2;
    root.querySelectorAll<HTMLButtonElement>(".ac-step, .ac-rail-step").forEach((el) => {
      const i = Number(el.dataset.act!.slice(4));
      el.setAttribute("aria-current", i === step ? "step" : "false");
      el.classList.toggle("is-done", i < step);
    });
    q("#ac-step-strip").innerHTML = `Step ${step + 1} of ${steps.length} · ${formatAcademyCopy(steps[step])}`;
  }
  // The maps keep their zoom when their column resizes; after a layout change, frame them again.
  // The lesson picker: the same table of contents as the All lessons page, in a panel over the lesson column.
  const drawer = q(".ac-toc-drawer");
  function openLessons() {
    drawer.hidden = false;
    q('[data-act="lessons"]').setAttribute("aria-expanded", "true");
    const saved = read(key);
    renderLessonToc(q(".ac-toc-drawer .ac-toc-host"), {
      current: id,
      completed: new Set<number>(Array.isArray(saved?.completed) ? saved.completed : []),
      onOpen: (lesson) => navigate(String(lesson)),
      focusSearch: true,
    });
  }
  function closeLessons(refocus = true) {
    if (drawer.hidden) return;
    drawer.hidden = true;
    const opener = q('[data-act="lessons"]');
    opener.setAttribute("aria-expanded", "false");
    if (refocus) opener.focus();
  }
  drawer.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeLessons();
  });
  const refit = () =>
    root.querySelectorAll<HTMLButtonElement>('.bw2-script-map:not([hidden]) [data-map-action="fit"]').forEach((fit) => fit.click());
  function setGuide(collapsed: boolean) {
    q(".academy").classList.toggle("is-collapsed", collapsed);
    write(GUIDE_KEY, collapsed ? "collapsed" : "open");
    refit();
  }
  function syncAddedEntries() {
    if (!s.existing || s.mapOnly) return;
    const {code,added} = lessonSource(s);
    if (code !== d.code) {
      editor.setValue(code);
      status("Added " + added.map(a=>a.name+" (entry "+a.entry+")").join(", ") + ". Choose the entry in Overworld.");
    }
  }
  function show(name: string) {
    if (name !== "code") syncAddedEntries();
    panel = name;
    root.querySelectorAll<HTMLElement>(".ac-chain button").forEach(btn=>btn.setAttribute("aria-current",String(btn.dataset.act===name)));
    // On the Overworld tab the page takes the Overworlds editor's shape: an inspector column beside a large map.
    const section = q(".academy");
    if (section.classList.contains("is-world") !== (name === "world")) {
      section.classList.toggle("is-world", name === "world");
      refit();
    }
    root.querySelectorAll<HTMLElement>("[data-pane]").forEach((el) => (el.hidden = el.dataset.pane !== name));
    root
      .querySelectorAll<HTMLElement>(".ac-tabs:not(.ac-warp-map-tabs) .uv-tab")
      .forEach((el) => el.setAttribute("aria-selected", String(el.dataset.act === name)));
    if (name === "whole") {
      const full=q("#ac-full");
      full.textContent=d.added ? composeSource(s) : r.source;
      if (id===125 && lessonSource(s).added.length) {
        const source=full.textContent;
        const start=source.lastIndexOf("\nscript :")+1;
        const mark=document.createElement("mark");
        mark.textContent=source.slice(start);
        full.replaceChildren(source.slice(0,start),mark);
        mark.scrollIntoView({block:"nearest"});
      }
    }
    if (name === "code") editor.refreshLayout?.();
    if (name === "world") drawWorld();
    updateNext();
  }
  const preview = installBw2DialoguePreview(
    s.p,
    q("#ac-dialogue"),
    () => d.texts[message] ?? "",
    () => ({}),
  );
  const selector = q<HTMLSelectElement>("#ac-message"),
    area = q<HTMLTextAreaElement>("#ac-text");
  function displayText(n: number) {
    if (n < 0 || n >= d.texts.length) return;
    message = n;
    selector.innerHTML = options(
      d.texts.map((v, i) => [i, i + " · " + v.slice(0, 20)]),
      n,
    );
    area.value = d.texts[n];
    q("#ac-before").textContent = r.messages[n] ?? "New message";
    q("#ac-caption").textContent = "Message " + n;
    preview.refresh();
  }
  selector.onchange = () => displayText(Number(selector.value));
  area.oninput = () => {
    d.texts[message] = area.value.replace(/\n/g, "\\n");
    selector.selectedOptions[0].textContent = message + " · " + d.texts[message].slice(0, 20);
    preview.refresh();
    changed();
  };
  let editor: Bw2ScriptCodeEditor;
  const help = q("#ac-help");
  let helpText = e.definitions && !s.existing ? e.definitions : "Click a command for help.";
  // Under the code: help for the command at the cursor and, on a line that prints a message, that message's text.
  function renderHelp(n?: number) {
    const message =
      n === undefined
        ? ""
        : n < d.texts.length
          ? `<div class="ac-help-message"><span class="ac-muted">Message ${n}</span><span class="ac-help-text">${esc(d.texts[n] || "(empty)")}</span>${button("edit-message" + n, "Edit message " + n)}</div>`
          : `<div class="ac-help-message"><span class="ac-muted">Message ${n} isn’t in this text bank yet. Add it in Texts.</span></div>`;
    help.innerHTML = `<div>${esc(helpText)}</div>${message}`;
  }
  let scriptContext = buildBw2ScriptSourceContext(d.code);
  editor = installBw2ScriptCodeEditor(
    q("#ac-code"),
    d.code,
    (code) => {
      d.code = code;
      scriptContext = buildBw2ScriptSourceContext(d.code);
      if (id === 12 || id === 56) flow();
      changed();
    },
    (cursor) => {
      const command = bw2ScriptCommandHelp(cursor.word) ?? bw2MovementCommandHelp(cursor.word);
      if (command) helpText = command.name + " · " + command.description;
      const ref = cursor.text.match(/(?:message:\s*|\b(?:say|announce)\s*\(?\s*)(\d+)|(?:message_actor|msg_actor_ex)\s+(?:1024|CURRENT_TEXT_BANK),\s*(\d+)|(?:msg_system|list_menu_add)\s+(\d+)/);
      const call = scriptContext.callAt(cursor.line);
      const n = bw2ScriptMessageReference(call, scriptContext.constantBindings, undefined, cursor)?.entryId
        ?? (ref ? Number(ref[1] ?? ref[2] ?? ref[3]) : undefined);
      if (n !== undefined) displayText(n);
      renderHelp(n);
    },
    {
      bindingSource: () => composeSource(s),
      romConstants: bw2RomScriptConstants(s.p.texts.banks),
      verifiedGlobals: scriptGlobals(s.p, r.file).verified,
      bindingPosition: (position) => {
        return { ...position, line: lessonSource(s).fileLine(position.line) };
      },
      label: "Lesson script",
    },
  );
  renderHelp();
  function entryState() {
    q("#ac-add-entry").hidden = d.added;
    q("#ac-code").hidden = !d.added;
  }
  entryState();
  displayText(message);
  preview.show();
  updateNext();

  function drawWorld() {
    const a = d.actors[d.selected];
    if (d.levels) {
      const world = q("#ac-world");
      renderLevelScriptEditor(world, {
        file: r.file, level: r.level, rows: d.levels, bw2: true,
        save(rows) {
          if (rows.some(row => row.entry < r.entry || row.entry > lastLessonEntry(s)))
            throw Error("Choose one of the practice entries shown under Script.");
          d.levels = rows;
          changed();
          flow();
          map.redraw?.();
        },
        open(entry) {
          show("code");
          const line = d.code.split("\n").findIndex(text => new RegExp("entry:\\s*" + entry + "\\s+do").test(text));
          if (line >= 0) editor.focusError({ line: line + 1, column: 1 });
        },
      });
      return;
    }
    // The Overworlds editor's own inspector rows and groups, keyed by this lesson's field names. A negative value is
    // unset and shows as an empty field.
    const row = (key: string, label: string, value: number, more: Partial<SidebarField> = {}) => {
      const html = renderFieldControl({ key, label, group: "identity", ...more }, value, false);
      return value < 0 ? html.replace('value="-1"', 'value=""') : html;
    };
    const textRow = (label: string, value: string) =>
      `<div class="ow-row"><span class="ow-label">${esc(label)}</span><span class="ac-row-value">${value}</span></div>`;
    const npcLabel = (key: string) => NPC_FIELD_DEFS[key]?.label ?? key;
    let html = "";
    if (s.door) {
      const warpGroup = (room: LessonSession["room"], zoneField: string, warpField: string, zone: number, warp: number) =>
        renderFieldGroup(
          `Warp ${room.door.index} · ${room.scene.locationName}, zone ${room.zone}`,
          `${row(zoneField, "Zone", zone)}${row(warpField, "Warp", warp)}
          <p class="ow-muted">Originally zone ${room.door.targetZone}, warp ${room.door.targetWarpId}.</p>`,
          "destination",
        );
      html += warpGroup(r, "target", "slot", d.target, d.slot);
      if (id === 23) html += warpGroup(s.second, "returnTarget", "returnSlot", d.returnTarget ?? -1, d.returnSlot ?? -1);
      else if (destination)
        html += renderFieldGroup(
          "Connected warp",
          `<p class="ow-muted">Zone ${destination.zone} · Overworld ${destination.scene.overworldId} · Warp ${destination.door.index}. Its destination is zone ${destination.door.targetZone}, warp ${destination.door.targetWarpId}.</p>
          <div>${button("destination-map", "View zone " + destination.zone)}</div>`,
        );
    } else if (s.pickup) {
      const items = [4, 17, 18, 19, 20, 21, 22].map((n) => ({ value: n, label: s.p.texts.banks.items?.[n] || "Item " + n }));
      html += renderFieldGroup(
        visiblePickups.includes(id) ? "Item ball" : "Hidden item",
        `${row("item", "Item", d.item, { options: items })}${row("quantity", "Quantity", d.quantity)}
        ${row("pickupFlag", hiddenPickups.includes(id) ? "Collection flag" : npcLabel("overworld_flag"), b.flag, { editable: false })}`,
      );
      html += `<div class="ow-block"><div>${button("place", d.linked ? "Pickup placed" : "Place pickup", d.linked ? "btn sm -default -active" : "btn -primary")}</div>
        <p class="ow-muted">${d.linked ? `Placed at tile ${d.point.x}, ${d.point.y}.` : `Goes on tile ${d.point.x}, ${d.point.y}. Pick another tile on the map to move it.`}</p></div>`;
    } else if (s.trigger || stationary.includes(id) || id === 98 || id === 26 || id === 5) {
      if (s.trigger) {
        const variable = "0x" + b.stage.toString(16).toUpperCase();
        const current = d.preset === "stage1" ? 1 : d.preset === "stage2" ? 2 : 0;
        html += renderFieldGroup(
          "Event",
          `${textRow("Script", "Entry " + r.entry)}${textRow("Fires when", "Entering from any direction")}
          ${textRow("Variable", `<code>${variable}</code> (${b.stage})`)}${textRow("Value", `0 required · ${current} in this test save`)}`,
        );
        html += renderFieldGroup(
          "Position",
          `${row("triggerX", "X", d.point.x, { editable: false })}${row("triggerY", "Y", d.point.y, { editable: false })}
          ${row("width", "W", d.width, { editable: id!==106 })}${row("height", "H", d.height, { editable: id!==106 })}`,
          "position",
        );
      } else
        html += renderFieldGroup(
          id !== 5 ? "Level script" : "Furniture",
          `${textRow("Script", "Entry " + r.entry)}${id !== 5 ? `<p class="ow-muted">Runs when work 0x${b.stage.toString(16).toUpperCase()} equals 0.</p>` : ""}`,
        );
    } else if ([1, 51, 52, 53, 117].includes(id)) {
      html += renderFieldGroup(
        "NPCs on this map",
        r.speakers.map((n) => `<div>${button("speak" + n.message, `NPC ${n.npc.overworldId} → Script ${n.script} → Message ${n.message}`)}</div>`).join(""),
      );
    } else {
      // The NPC picker also offers Add NPC in placement exercises.
      const adds = [2, 6].includes(id) || (id === 133 && !a);
      const trainer = trainerPlacements.includes(id) || (id===127 && ["sight","defeated"].includes(d.preset));
      if (d.actors.length || adds)
        html += `<div class="ow-block ow-pick">${
          d.actors.length
            ? `<div class="ow-pick-row">${button("actor-prev", "&lsaquo;")}<select class="ow-select" data-actor-select aria-label="Selected NPC">${d.actors
                .map((x, i) => `<option value="${i}" ${i === d.selected ? "selected" : ""}>${b.actor + i}: Sprite ${x.sprite}${trainer ? "" : " · entry " + x.script}</option>`)
                .join("")}</select>${button("actor-next", "&rsaquo;")}</div>`
            : ""
        }${adds ? `<div class="ow-pick-actions">${button("add", "Add NPC")}</div><p class="ow-muted">Click a tile to choose where to add the NPC.</p>` : ""}</div>`;
      if (a) {
        const added = lessonSource(s).added;
        const scripts = [
          { value: 0, label: "No script" },
          ...Array.from({ length: lastLessonEntry(s) }, (_, i) => ({ value: i + 1, label: added.find(a=>a.entry===i+1)?.name ?? "Entry" })),
        ];
        const spriteRow = row("sprite", npcLabel("overworld_sprite"), a.sprite)
          .replace("</label>", `${renderSpritePreview(s.p, { spriteId: a.sprite, direction: a.direction, spriteSlug: spriteSlugForOverworldSprite(a.sprite) })}</label>`)
          .replace('class="ow-row', 'class="ow-row -sprite');
        html += renderFieldGroup(
          "Identity",
          spriteRow + (trainer ? "" : row("script", npcLabel("script_id"), a.script, { options: scripts }) + row("flag", npcLabel("overworld_flag"), a.flag)),
          "identity",
        );
        html += renderFieldGroup(
          "Behaviour",
          row("direction", npcLabel("direction"), a.direction, { options: FACING_OPTIONS }) +
            (trainer
              ? row("sight", npcLabel("sight"), d.sight)
              : row("movement", npcLabel("movement_permissions"), a.movement, { options: NPC_FIELD_DEFS.movement_permissions.options }) +
                row("limitX", npcLabel("horizontal_leash"), a.limitX) +
                row("limitY", npcLabel("vertical_leash"), a.limitY)),
          "behaviour",
        );
        html += renderFieldGroup("Position", row("x", "X", a.x) + row("y", "Y", a.y), "position");
        if (id === 2 || id === 4)
          html += `<p class="ow-muted ac-world-note">Movement sets the NPC’s idle behavior. Move limit X and Y set how far it can wander from its starting tile.</p>`;
      }
    }
    q("#ac-world").innerHTML = html;
    q("#ac-world").onchange = (event) => {
      const field = event.target as HTMLInputElement;
      if (field.matches("[data-actor-select]")) {
        d.selected = Number(field.value);
        changed();
        flow();
        map.redraw?.();
        drawWorld();
        return;
      }
      const k = field.dataset.fieldKey;
      if (k) {
        const value = Number(field.value.trim());
        const [min, max] = FIELD_LIMITS[k] ?? [0, 65535];
        if (!field.value.trim() || !Number.isInteger(value) || value < min || value > max) {
          status(`Enter a whole number from ${min} to ${max}.`, true);
          drawWorld();
          return;
        }
        if (s.trigger && (k === "width" || k === "height") &&
            !triggerFits(r.scene, d.point, k === "width" ? value : d.width, k === "height" ? value : d.height)) {
          status("Keep the entire trigger on open floor.", true);
          drawWorld();
          return;
        }
        if (a && Object.hasOwn(a, k)) Object.assign(a, { [k]: value });
        else Object.assign(d, { [k]: value });
      }
      if (k === "script") {
        const speaker = r.speakers.find((sp) => sp.script === a.script);
        if (speaker) displayText(speaker.message);
        else if (s.existing) {
          const block = lessonSource(s).added.find(b=>b.entry===a.script);
          const message = block && d.code.split("\n").slice(block.line,block.end).join("\n").match(/^\s*say\s+(?:message:\s*)?(\d+)/m);
          if (message) displayText(Number(message[1]));
        } else if (a.script === r.entry) displayText(s.base);
      }
      changed();
      flow();
      map.redraw?.();
      if (k === "sprite" || k === "x" || k === "y") drawWorld();
    };
  }
  function pickTile(x: number, y: number) {
    const speaker = r.speakers.find((t) => t.npc.x === x && t.npc.y === y);
    if (speaker && !s.mapOnly) {
      if (id === 1) {
        d.point = { x, y };
        changed();
        flow();
        map.redraw?.();
      }
      displayText(speaker.message);
      show("text");
      return;
    }
    if (d.levels || s.sign || s.door || [26,1,51,52,53,117,94,98,101,106].includes(id)) {
      show("world");
      return;
    }
    const actor = d.actors.findIndex((a) => a.x === x && a.y === y);
    if (actor >= 0) {
      d.selected = actor;
      show("world");
      flow();
      map.redraw?.();
      return;
    }
    if (s.trigger ? !triggerFits(r.scene, { x, y }, d.width, d.height) : !freeTile(r.scene, { x, y })) {
      status(s.trigger ? "Keep the entire trigger on open floor." : "Choose a clear floor tile.", true);
      return;
    }
    d.point = { x, y };
    if (d.actors.length && ![2, 6].includes(id)) Object.assign(d.actors[d.selected], d.point);
    changed();
    show("world");
    map.redraw?.();
  }
  const map = installBw2MapPreview(s.p, q("#ac-map"), {
    choices: [
      {
        header: r.scene.header,
        headerRowId: r.scene.headerRowId,
        zoneId: r.zone,
        label: r.scene.locationName,
        overworldId: r.scene.overworldId,
      },
    ],
    emptyMessage: "No map",
    practice: {
      center: start.point,
      pick: pickTile,
      drag: s.trigger && id!==106 ? (x, y) => {
        const dx = x - d.point.x, dy = y - d.point.y;
        if (dx < 0 || dy < 0 || dx >= d.width || dy >= d.height) return;
        return (tileX, tileY, dropped) => {
          const point = { x: tileX - dx, y: tileY - dy };
          if (!triggerFits(r.scene, point, d.width, d.height)) {
            if (dropped) status("Keep the entire trigger on open floor.", true);
            return;
          }
          if (point.x === d.point.x && point.y === d.point.y) return;
          d.point = point;
          changed();
          if (panel !== "world" || dropped) show("world");
          else drawWorld();
          map.redraw?.();
        };
      } : undefined,
      markers: (screen) => {
        function marker(pos: Point, label: string, kind: string, width = 1, height = 1) {
          const pt = screen(pos.x, pos.y);
          return `<span class="ac-marker ${kind}" style="left:${pt.x}px;top:${pt.y}px;width:${pt.tileSize * width}px;height:${pt.tileSize * height}px">${label}</span>`;
        }
        const previewActor = id === 104 ? partnerPresets[d.preset].actorIndex
          : id===126 && d.preset==="first" ? 1 : id===126 && d.preset==="second" ? 0 : undefined;
        const guardGone = d.levels?.some(row => row.type === 2 && row.entry === r.entry + 1) && (id === 136 || id === 137) && d.preset === "stage1";
        const caught = guardGone || id === 133 && d.preset === "claimed" && d.actors[0]?.flag === b.flag;
        const active = s.trigger ? d.point : d.actors[previewActor ?? d.selected] ?? d.point;
        let html = d.actors
          .map((a, i) =>
            caught || (previewActor !== undefined && i !== previewActor) || (id===126 && d.preset==="claimed") ? "" : renderNpc(
              s.p,
              {
                ...a,
                kind: "npc",
                index: r.scene.npcs.length + i,
                overworldId: b.actor + i,
                spriteId: a.sprite,
                spriteSlug: spriteSlugForOverworldSprite(a.sprite),
                z: 0,
              },
              screen,
              false,
            ),
          )
          .join("");
        if (s.pickup && d.linked && visiblePickups.includes(id))
          html += renderNpc(
            s.p,
            {
              ...d.point,
              kind: "npc",
              index: r.scene.npcs.length,
              overworldId: b.actor,
              spriteId: 110,
              spriteSlug: spriteSlugForOverworldSprite(110),
              z: 0,
              direction: 0,
            },
            screen,
            false,
          );
        if (!caught && (id!==126 || d.preset!=="claimed")) html += marker(
          active,
          s.trigger ? "T" : s.door ? "W" : id === 5 ? "S" : hiddenPickups.includes(id) && d.linked ? "H" : "",
          s.trigger && id!==106 ? "ac-target ac-trigger-drag" : hiddenPickups.includes(id) && d.linked ? "ac-target ac-hidden-pickup" : "ac-target",
          s.trigger ? d.width : 1,
          s.trigger ? d.height : 1,
        );
        if ([2, 6].includes(id) && d.actors.length) html += marker(d.point, "+", "ac-target");
        try {
          const pos = spawnFor(s);
          if(pos.zoneId===r.zone) html += marker(
            { x: pos.tileX - r.scene.translateX, y: pos.tileZ - r.scene.translateY },
            { up: "↑", down: "↓", left: "←", right: "→" }[pos.facing],
            "ac-player",
          );
        } catch {
          /* Report an invalid spawn at test time. */
        }
        const coords = [2, 6].includes(id) ? d.point : active;
        q("#ac-coords").textContent = coords.x + ", " + coords.y;
        return html;
      },
    },
  });
  let destinationMap: Bw2MapPreview | undefined;
  function showWarpMap(showDestination: boolean) {
    if (!destination) return;
    const originHost = q("#ac-map"), destinationHost = q("#ac-destination-map");
    originHost.hidden = showDestination;
    destinationHost.hidden = !showDestination;
    const endpoint = showDestination ? destination : r;
    q("#ac-map-location").textContent = `${endpoint.scene.locationName} · Zone ${endpoint.zone} · Overworld ${endpoint.scene.overworldId}`;
    q("#ac-coords").textContent = endpoint.door.x + ", " + endpoint.door.y;
    q(".ac-warp-map-tabs [data-act=origin-map]").setAttribute("aria-selected", String(!showDestination));
    q(".ac-warp-map-tabs [data-act=destination-map]").setAttribute("aria-selected", String(showDestination));
    if (showDestination && !destinationMap) {
      destinationMap = installBw2MapPreview(s.p, destinationHost, {
        choices: [{ header: endpoint.scene.header, headerRowId: endpoint.scene.headerRowId, zoneId: endpoint.zone,
          label: endpoint.scene.locationName, overworldId: endpoint.scene.overworldId }],
        emptyMessage: "No destination map",
        practice: {
          center: [114,130,131].includes(id) ? s.second.spot : endpoint.door,
          pick: () => {},
          markers: (screen) => {
            const pt = screen(endpoint.door.x, endpoint.door.y);
            const spot=screen(s.second.spot.x,s.second.spot.y+Number(id===131));
            const service=[114,130,131].includes(id) ? `<span class="ac-marker ac-target" style="left:${spot.x}px;top:${spot.y}px;width:${spot.tileSize}px;height:${spot.tileSize}px">NPC</span>` : "";
            return service + `<span class="ac-marker ac-target" style="left:${pt.x}px;top:${pt.y}px;width:${pt.tileSize}px;height:${pt.tileSize}px">W</span>`;
          },
        },
      });
    }
  }
  showWarpMap([114,130].includes(id) && d.preset==="annex");
  function flow() {
    const box = q("#ac-flow");
    if (d.levels) {
      const stage = d.preset === "stage1" ? 1 : d.preset === "stage2" ? 2 : 0;
      const selected = d.levels.filter(row => row.type === 1 && row.work === b.stage && row.value === stage);
      const spawn = d.levels.filter(row => row.type === 2);
      const entries = [...spawn, ...selected].map(row => "Entry " + row.entry);
      box.textContent = "Work 0x" + b.stage.toString(16).toUpperCase() + " = " + stage + " → " + (entries.join(" → ") || "No matching entry");
      return;
    }
    if (id === 133) {
      const npc = d.actors[0];
      box.textContent = npc ? `NPC ${b.actor} · ${npc.script ? "Entry " + npc.script : "No script"} · ${npc.flag ? "Flag " + npc.flag : "No flag"}` : "Pick a tile for your encounter.";
      return;
    }
    if (id===127) {
      box.textContent=["sight","defeated"].includes(d.preset)?"Sight → global script 3005 → trainer 5":"Talk → entry "+r.entry+" → trainer 5";
      return;
    }
    if (id===131) {
      box.textContent=`Ticket ${["both","ticket"].includes(d.preset)?"✓":"✗"} · Flag ${b.flag} = ${Number(["both","enabled"].includes(d.preset))} · Stage 0`;
      return;
    }
    if (id===130) {
      box.textContent=`Zone ${r.zone} · entry ${r.entry} ↔ Zone ${s.second.zone} · entry ${s.second.entry}`;
      return;
    }
    if (id===126) {
      box.textContent=[b.flag,b.spare].map((f,i)=>`Flag ${f} · ${d.preset==="claimed"||d.preset===["first","second"][i]?"hidden":"visible"}`).join(" / ");
      return;
    }
    if(id===98){box.textContent="Start → "+(d.response===s.second.zone?s.second.scene.locationName:r.scene.locationName);return;}
    if (id === 104) {
      const { player, starter, partner, trainer } = partnerPresets[d.preset];
      box.textContent = `${player} · ${starter} starter → ${partner} appears · Expected ally team ${trainer}`;
      return;
    }
    if(id===57){box.textContent="Starter → "+presets[d.preset]+" → Rival → Slot 0";return;}
    if(id===62||trainerPlacements.includes(id)){box.textContent="Trainer "+(id===69?b.duo:5)+" · "+presets[d.preset];return;}
    if(stationary.includes(id)){box.textContent="Stage 0 → Entry "+r.entry;return;}
    if (id === 12 || id === 56) {
      const claimed = d.preset === "claimed";
      const line = d.code.split("\n").findIndex(text => text.includes("give_item_once")) + 1;
      const call = scriptContext.callAt(line);
      const links = call?.name === "give_item_once" ? call.args.slice(3).map((arg, i) => {
        if (arg.kind !== "number") return "";
        const label = ["Before", "After", "Repeat"][i];
        return button("speak" + arg.value, label + " → " + arg.value, "btn sm -default" + (claimed === (i === 2) ? " -active" : ""));
      }) : [];
      box.innerHTML = `<strong>Flag ${b.flag} · ${claimed ? "On" : "Off"}</strong><div class="ac-branches">${links.join("")}</div>`;
      return;
    }
    if ([11, 13].includes(id)) {
      const index = d.preset === "claimed" ? 2 : d.preset === "stack" ? 4 : 1;
      box.innerHTML = `<strong>Flag ${b.flag} · ${index === 2 ? "On" : "Off"}</strong><div class="ac-branches">${[
        "Gift",
        "Repeat",
        "Bag full",
      ]
        .map((label, i) => {
          const n = [1, 2, 4][i];
          return button("speak" + b.messages[n], label + " → " + b.messages[n], "btn sm -default" + (index === n ? " -active" : ""));
        })
        .join("")}</div>`;
      return;
    }
    if (id === 1) {
      const selected = r.speakers.find((sp) => sp.npc.x === d.point.x && sp.npc.y === d.point.y) ?? r.speaker;
      box.textContent = `NPC ${selected.npc.overworldId} → Entry ${selected.script} → Message ${selected.message}`;
      return;
    }
    if (s.door) {
      const destination = (zone = -1, warp = -1) => `Zone ${zone < 0 ? "?" : zone} · Warp ${warp < 0 ? "?" : warp}`;
      const forward = `${destination(r.zone, r.door.index)} → ${destination(d.target, d.slot)}`;
      box.textContent = id === 23
        ? forward + "\n" + `${destination(s.second.zone, s.second.door.index)} → ${destination(d.returnTarget, d.returnSlot)}`
        : forward;
      return;
    }
    if (id === 5) {
      box.textContent = "Sign → Entry " + r.entry;
      return;
    }
    box.textContent = scenarios(id).includes("claimed")
      ? `Flag ${id === 36 ? "trainer" : b.flag} · ${d.preset === "claimed" ? "On → completed" : "Off → first interaction"}`
      : s.trigger || id === 26
        ? `Work 0x${b.stage.toString(16).toUpperCase()} = 0 → Entry ${r.entry}`
        : `NPC ${d.actors.length ? b.actor + d.selected : r.speaker.npc.overworldId} → Entry ${d.actors[d.selected]?.script ?? (s.existing ? r.speaker.script : r.entry)}`;
  }
  flow();
  show(panel);
  q<HTMLSelectElement>("#ac-state").onchange = (event) => {
    d.preset = (event.target as HTMLSelectElement).value;
    if ((s.trigger || id===127) && panel === "world") drawWorld();
    if (d.levels || id === 104 || id===106 || id===126 || id===133) map.redraw?.();
    if (id===128) updateRoute();
    if ([114,130].includes(id)) showWarpMap(d.preset==="annex");
    played = false;
    version++;
    persist();
    flow();
    updateNext();
    status("");
  };
  const test = q<HTMLButtonElement>('[data-act="test"]');
  async function play() {
    if (testing) return;
    testing = true;
    test.disabled = true;
    const snapshot = version;
    let emulator: ReturnType<typeof openTestBattleEmulator> | undefined;
    try {
      emulator = openTestBattleEmulator({ mode: "field", reuseAcademyTab: true });
      status("Building a temporary test ROM…");
      const result = await buildLessonTest(s);
      if (stopped || version !== snapshot) {
        emulator.close();
        if (!stopped) status("Changes detected. Test again to use the latest draft.");
        return;
      }
      await emulator.launch({
        romName: "practice.nds",
        saveName: "practice.dsv",
        trainerId: 0,
        testLabel: plainAcademyCopy(l.title),
        romBytes: result.romBytes,
        saveBytes: result.saveBytes,
      });
      if (stopped || version !== snapshot) return;
      played = true;
      status(
        (result.menuSkip ? "" : "Choose Continue. ") +
          (d.levels ? "Check what happens when you enter the room. " : id === 133 && d.preset === "claimed"
            ? "Check that the Pokémon is gone. "
            : id === 26
            ? "Watch the arrival cutscene. "
            : s.trigger || s.door
              ? "Step forward. "
              : id <= 3
                ? ""
                : "Interact with the marked event. ") +
          "Return here to check your work.",
      );
      updateNext();
    } catch (error) {
      emulator?.close();
      if (!stopped) report(error);
    } finally {
      testing = false;
      test.disabled = false;
    }
  }
  function report(error: unknown) {
    if (error instanceof Bw2ScriptCompileError) {
      show("code");
      editor.setError(error.position);
      editor.focusError(error.position);
    }
    status(msg(error), true);
  }
  root.onclick = (event) => {
    if (!drawer.hidden && !(event.target as HTMLElement).closest('.ac-toc-drawer, [data-act="lessons"]')) closeLessons(false);
    if ((event.target as HTMLElement).closest("[data-sprite-picker]")) {
      const actor = d.actors[d.selected];
      if (actor)
        openSpritePicker(q(".academy"), s.p, {
          current: actor.sprite,
          onPick: (sprite) => {
            actor.sprite = sprite;
            changed();
            flow();
            map.redraw?.();
            drawWorld();
          },
        });
      return;
    }
    const action = (event.target as HTMLElement).closest("button")?.dataset.act;
    if (!action) {
      if (d.levels) updateNext();
      return;
    }
    if (["check","test","copy"].includes(action)) syncAddedEntries();
    if (action === "practice-sprites" && id === 133) {
      const install = q<HTMLButtonElement>('[data-act="practice-sprites"]');
      if (testing || install.disabled) return;
      test.disabled = true;
      install.disabled = true;
      install.textContent = "Loading sprites…";
      void installPokemonOverworldSprites(s.p).then(() => preparePokemonOverworldSprites(s.p)).then(() => {
        if (stopped) return;
        q("#ac-sprite-status").textContent = "Installed in practice only. Search for Snivy in the sprite picker.";
        changed();
        show("world");
        map.redraw?.();
      }).catch(error => {
        if (stopped) return;
        install.disabled = false;
        install.textContent = "Try again";
        status(msg(error), true);
      }).finally(() => { test.disabled = false; });
      return;
    }
    if (action === "lessons") {
      openLessons();
      return;
    }
    if (action === "lessons-close") {
      closeLessons();
      return;
    }
    if (action.startsWith("edit-message")) {
      displayText(Number(action.slice(12)));
      show("text");
      area.focus();
      return;
    }
    if (action === "guide-hide" || action === "guide-show") {
      setGuide(action === "guide-hide");
      return;
    }
    if (action === "course" || action === "exit") {
      navigate(action);
      return;
    }
    if (action.startsWith(REVIEW_LESSON)) {
      navigate(action.slice(REVIEW_LESSON.length));
      return;
    }
    if (["world", "text", "code", "whole"].includes(action)) {
      show(action);
      return;
    }
    if (action === "origin-map" || action === "destination-map") {
      showWarpMap(action === "destination-map");
      return;
    }
    if (action.startsWith("step")) {
      const n = Number(action.slice(4));
      if (d.levels) {
        if (n === 2) test.focus();
        else if (n === 0 && id === 136) show("code");
        else if (panel !== "world") show("world");
        return;
      }
      if (id===117) {
        if(n===1)response.focus();
        else show(n===0?"world":"text");
        return;
      }
      if (id === 133) {
        show(n === 1 ? "code" : "world");
        if (n === 1 && !d.added) q('[data-act="entry"]').focus();
        if (n === 2 && d.actors[0]?.script === r.entry) test.focus();
        return;
      }
      if(id===132 && n===0){show("whole");return;}
      if (id===125 && n===2) { show("world"); return; }
      if (id===5 && n===0) { displayText(s.base); show("text"); area.focus(); return; }
      if ((id===61 || id===25) && n===0) { show("world"); return; }
      if ([76,86,91,92].includes(id) && n===0) { displayText(s.base); show("text"); return; }
      if (id===59 && n===0) { show("whole"); return; }
      if (id === 3) {
        show(["text", "code", "world"][n]);
        return;
      }
      if (id === 23 && n < 2) {
        show("world");
        showWarpMap(n === 1);
        q<HTMLInputElement>(n === 0 ? '[data-field="target"]' : '[data-field="returnTarget"]').focus();
        return;
      }
      if (n === 2) {
        test.focus();
        return;
      }
      if(s.trace){
        if(n===1)response.focus();
        else if(id===51||id===69||id===94)show("world");else if(!s.mapOnly)show(id===52||id===53?"text":"code");
        return;
      }
      if(textRepairs[id]){displayText(s.base);show("text");area.focus();return;}
      if([58,66,67].includes(id)){show("world");return;}
      if (id === 1) {
        displayText(r.speaker.message);
        show("text");
        return;
      }
      if (s.door || s.pickup || [2, 4, 6, 24, 36].includes(id) || (id === 18 && n === 1)) {
        show("world");
        return;
      }
      show("code");
      const target = id === 11 && n === 0 ? "flag_set?" : e.initial.split("\n")[0];
      if (target && d.code.includes(target))
        editor.focusError({ line: d.code.slice(0, d.code.indexOf(target)).split("\n").length, column: 1 });
      return;
    }
    if (action === "test") {
      if(d.levels||id===98||id===69||id===133){try{checkLesson(s);}catch(error){report(error);return;}}
      void play();
      return;
    }
    if (action === "next") {
      navigate(checked ? "next" : "skip");
      return;
    }
    if (action === "check") {
      try {
        checkLesson(s);
        checked = true;
        updateNext();
        status(
          played
            ? "Checks passed. Confirm the behavior in the emulator before continuing."
            : "Checks passed. Test in game to see the result.",
        );
      } catch (error) {
        report(error);
      }
      return;
    }
    if (action === "copy" && !s.mapOnly) {
      if (id === 133 && !d.added) {
        show("code");
        status("Click Add entry to start the encounter script.");
        return;
      }
      if (!navigator.clipboard) {
        status("Select the script and copy it manually.", true);
        return;
      }
      void navigator.clipboard.writeText([s.existing ? "" : e.definitions, d.code].filter(Boolean).join("\n\n")).then(
        () => status("Copied script."),
        () => status("Select the script and copy it manually.", true),
      );
      return;
    }
    if (action === "reset") {
      if (!window.confirm("Reset this practice lesson and discard its edits?")) return;
      Object.assign(d, structuredClone(start));
      persist();
      navigate(String(id));
      return;
    }
    if (action === "newtext") {
      d.texts.push("");
      displayText(d.texts.length - 1);
      area.focus();
    }
    if (action === "entry") {
      d.added = true;
      entryState();
      changed();
      editor.refreshLayout?.();
    }
    if (action === "solution") {
      if(textRepairs[id]){displayText(s.base);show("text");area.value=textRepairs[id];area.dispatchEvent(new Event("input"));return;}
      d.added = true;
      entryState();
      editor.setValue(id === 133 ? encounterSolution(s) : e.solution);
      if (id === 133) changed();
      show("code");
      if (id === 3 && !d.texts[s.base]) status("Add your greeting in Texts and link the NPC in Overworld.");
      return;
    }
    if (action === "add") {
      if (d.actors.some((a) => a.x === d.point.x && a.y === d.point.y)) {
        status("Pick a different tile for the next NPC.", true);
        return;
      }
      if (d.actors.length >= 12) {
        status("This practice room is limited to 12 new NPCs.", true);
        return;
      }
      d.selected = d.actors.push(newActor(d.point, 0)) - 1;
    }
    if (action === "actor-prev" || action === "actor-next")
      d.selected = (d.selected + (action === "actor-next" ? 1 : -1) + d.actors.length) % d.actors.length;
    if (action.startsWith("speak")) {
      const index = Number(action.slice(5)),
        speaker = r.speakers.find((sp) => sp.message === index);
      if (speaker && id === 1) {
        pickTile(speaker.npc.x, speaker.npc.y);
        return;
      }
      displayText(index);
      show("text");
      return;
    }
    if (action === "place") d.linked = true;
    changed();
    flow();
    map.redraw?.();
    if (panel === "world") drawWorld();
  };
  return () => {
    stopped = true;
    clearTimeout(timer);
    persist();
    map.destroy();
    destinationMap?.destroy();
    preview.destroy();
    editor.destroy();
  };
}
