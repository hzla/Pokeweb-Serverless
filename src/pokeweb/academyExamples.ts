import { labExample, labTexts } from "./academyLabs";
import { projectExample, projectTexts } from "./academyProjects";
import { academySpeciesDefinitions, advancedExample, advancedTexts } from "./academyAdvanced";
// Playable fragments inserted into a verified, local field script. Substitute IDs
// from the practice room, including the actual message numbers allocated there.
export type LessonBindings = {
  originalName?: string; destinationActor?: number;
  globalX?: number; zone?: number; teams?: number[]; trades?: number[]; offers?: number[][];
  duo?:number; spare?:number; starters?:number[]; rematch?:number;
  entry: number;
  actor: number;
  other: number;
  flag: number;
  stage: number;
  messages: number[];
  destination: { zone: number; x: number; y: number };
  x: number;
  y: number;
};
export function exampleTexts(id: number): string[] {
  if (id === 133) return [];
  if (labTexts[id]) return labTexts[id];
  if (projectTexts[id]) return projectTexts[id];
  if(id>50)return advancedTexts(id);
  if (id === 32) return ["Pick a partner!", "Snivy", "Tepig", "Oshawott", "Cancel", "Your team is full!", "Take good care of it!"];
  if ([29, 30, 31].includes(id)) return ["A new friend for you!", "Your team is full!", "How is your partner?"];
  if (id === 12) return ["Here is a Potion!", "Enjoy your gift!", "Already got one!"];
  if (id === 11)
    return ["Here is a Potion!", "Enjoy your gift!", "Already got one!", "Come back later.", "Make room in your Bag."];
  if ([13, 21].includes(id))
    return ["Would you like a gift?", "Enjoy your gift!", "Already got one!", "Come back later.", "Make room in your Bag."];
  if ([27, 28, 50].includes(id))
    return ["Ready for a trip?", "Maybe next time!", "You need a badge.", "Meet the guardian!", "Welcome back!"];
  if ([38, 39, 42].includes(id)) return ["Ready to battle?", "You won!", "Come back soon.", "You need a badge."];
  if ([33, 34, 35].includes(id)) return ["Need a rest?", "Your team is ready!", "Not this time."];
  if (id === 14) return ["Do you like rain?", "Me too!", "I prefer sun, too."];
  if ([16, 19].includes(id)) return ["You can pass!", "Bring a badge."];
  if (id === 17) return ["Thank you!", "Bring more Potions."];
  if (id === 5) return ["Route 19 ahead."];
  if ([24, 25, 26, 48].includes(id)) return ["Welcome to our town!"];
  return ["Hello, Trainer!", "Welcome back!", "See you soon!"];
}
const indent = (body: string) =>
  body
    .split("\n")
    .map((line) => "  " + line)
    .join("\n");
export function lessonExample(id: number, b: LessonBindings) {
  if (labTexts[id]) return labExample(id,b);
  if (projectTexts[id]) return projectExample(id,b);
  if(id>50 && id!==133)return advancedExample(id,b);
  const { entry, actor, other, flag, stage, messages: m, destination: d } = b;
  const talk = (i: number) => `say message: ${m[i]}`;
  const message = (i: number) => `announce ${m[i]}`;
  const ask = `player_choice = ask message: ${m[0]}`;
  const reply = (i: number, speaker: number) => `say_and_close ${m[i]}, actor: ${speaker}`;
  const choose = (condition: string, yes: string, no?: string) =>
    `if ${condition}\n${indent(yes)}${no ? "\nelse\n" + indent(no) : ""}\nend`;
  const onYes = (yes: string, no: string) => ask + "\n" + choose("player_choice == ANSWER_YES", yes, no);
  const badge = (yes: string, no: string) => "has_badge = trainer_card_has_badge 1\n" + choose("has_badge", yes, no);
  const remember = `set_flag ${flag}`,
    seen = `flag_set?(${flag})`;
  const award = (n: number) =>
    `has_space = item_check_space ITEM_POTION, ${n}\n` +
    choose("has_space", `give_item_unchecked item: ITEM_POTION, quantity: ${n}\n${remember}\n${talk(1)}`, talk(4));
  const shift = (zone: number, x: number, y: number) =>
    `warp_to zone: ${zone}, x: ${x}, z: ${y}`;
  const travel = shift(d.zone, d.x, d.y);
  const trainer = (win: string) =>
    "call_trainer_battle 5, 0, 0\nbattle_won = trainer_battle_is_victory\n" +
    choose("battle_won == 1", "call_trainer_battle_end\n" + win, "call_trainer_lose");
  const wild = (species: string, level: number) =>
    `pv_play ${species}, 0\npv_wait\ncall_wild_battle_ex ${species}, ${level}, 0, WILD_BATTLE_LEGENDARY_RETRY\nwild_battle_is_victory battle_won\n` +
    choose("battle_won == 1", "call_wild_battle_end", "call_wild_lose");
  const heal = "poke_party_recover_all";
  let body = talk(0),
    extra = "",
    change = "",
    initial = "",
    starterBody: string | undefined;
  function edit(solution: string, start = "# Add your command here") {
    change = solution;
    initial = start;
  }
  switch (id) {
    case 3:
      edit(talk(0), "say message: 0");
      break;
    case 5:
      body = `read_sign message: ${m[0]}, style: :road`;
      edit(":road", ":info");
      break;
    case 7:
      body += "\ngive_item item: ITEM_POKE_BALL, quantity: 50";
      edit("quantity: 50", "quantity: 10");
      break;
    case 10:
      body += "\ngive_item item: ITEM_POTION, quantity: 1";
      edit("give_item item: ITEM_POTION, quantity: 1");
      break;
    case 11:
      body = choose(seen, talk(2), talk(0) + "\n" + award(1));
      edit(remember);
      break;
    case 12:
      body = `give_item_once ITEM_POTION, 1, flag: ${flag},\n  before_msg: ${m[0]}, after_msg: ${m[1]}, repeat_msg: ${m[2]}`;
      edit(`repeat_msg: ${m[2]}`, `repeat_msg: ${m[0]}`);
      break;
    case 13:
      body = choose(seen, talk(2), onYes(award(2), talk(3)));
      edit(award(2), award(1));
      starterBody = choose(seen, talk(2), onYes(award(1), talk(3)));
      break;
    case 14:
      body = onYes(talk(1), talk(2));
      edit(talk(2), talk(1));
      break;
    case 15:
      body = choose(seen, talk(1), talk(0) + "\n" + remember);
      edit(remember);
      break;
    case 16:
      body = badge(talk(0), talk(1));
      break;
    case 17:
      body = "has_items = item_check_count ITEM_POTION, 2\n" + choose("has_items", "item_sub ITEM_POTION, 2, 0x8010\n" + talk(0), talk(1));
      edit("ITEM_POTION, 2", "ITEM_POTION, 1");
      break;
    case 18:
      body += `\n${remember}\nactor_delete ${actor}`;
      break;
    case 19:
      body = badge(talk(0) + `\n${remember}\nactor_delete ${actor}`, talk(1));
      break;
    case 20:
      body = choose("stage == 0", talk(0) + "\nstage = 1", choose("stage == 1", talk(1) + "\nstage = 2", talk(2)));
      edit("stage = 2", "stage = 1");
      break;
    case 21:
      body = choose(
        seen,
        talk(2),
        choose(
          "stage == 0",
          talk(0) + "\nstage = 1",
          "has_items = item_check_count ITEM_POTION, 2\n" +
            choose("has_items", "give_item item: ITEM_POKE_BALL, quantity: 1\n" + remember + "\n" + talk(1), talk(3)),
        ),
      );
      edit("ITEM_POTION, 2", "ITEM_POTION, 1");
      break;
    case 24:
      body = message(0);
      break;
    case 25:
    case 26:
      body = message(0) + "\nstage = 1";
      edit("stage = 1", "stage = 0");
      break;
    case 27:
      body = onYes(travel, talk(1));
      edit(travel, talk(0));
      starterBody = onYes(talk(0), talk(1));
      break;
    case 28:
      body = badge(travel, talk(2));
      break;
    case 29:
    case 30:
    case 31:
    case 32: {
      const add =
        id === 31
          ? "gift_added = poke_party_add_egg SPECIES_MANAPHY, 0"
          : `gift_added = poke_party_add ${id === 32 ? "choice" : "SPECIES_TEPIG"}, 0, ${id === 30 ? 15 : 10}`;
      const give =
        "poke_party_get_count party_count, PARTY_COUNT_ALL\n" +
        choose(
          "party_count < 6",
          add + "\n" + choose("gift_added == 1", remember + "\n" + talk(id === 32 ? 6 : 2)),
          talk(id === 32 ? 5 : 1),
        );
      const menu =
        `list_menu_init_top_right 31, 5, 0, 1, 0x8020\nlist_menu_add ${m[1]}, NO_HINT, SPECIES_SNIVY\nlist_menu_add ${m[2]}, NO_HINT, SPECIES_TEPIG\nlist_menu_add ${m[3]}, NO_HINT, SPECIES_OSHAWOTT\nlist_menu_add ${m[4]}, NO_HINT, CANCEL\nlist_menu_show\n` +
        choose("choice != CANCEL", "pv_play 0x8020, 0\npv_wait\ncall_pokemon_preview 0x8020, 0, 0, 0\n" + give);
      body = choose(seen, talk(id === 32 ? 6 : 2), talk(0) + "\n" + (id === 32 ? menu : give));
      if (id === 29) edit("SPECIES_TEPIG", "SPECIES_SNIVY");
      else if (id === 31) edit("SPECIES_MANAPHY", "SPECIES_HAPPINY");
      else edit(add, add.replace(/\d+$/, "5"));
      break;
    }
    case 33:
      body = heal + "\n" + talk(1);
      edit(heal);
      break;
    case 34:
      body = "game_get_difficulty difficulty\n" + choose("difficulty == DIFFICULTY_CHALLENGE", heal + "\n" + message(1), message(2));
      edit("difficulty == DIFFICULTY_CHALLENGE", "difficulty == DIFFICULTY_EASY");
      break;
    case 35:
      body = onYes(heal + "\n" + talk(1), talk(2));
      edit(heal);
      break;
    case 37:
      body = wild("SPECIES_VIRIZION", 80);
      edit("SPECIES_VIRIZION, 80", "SPECIES_VIRIZION, 45");
      break;
    case 38:
      body = onYes(trainer(talk(1)), talk(2));
      edit("battle 5,", "battle 4,");
      break;
    case 39:
      body = choose(seen, talk(2), trainer(remember + "\n" + talk(1)));
      edit(remember);
      break;
    case 40:
      body = wild("SPECIES_ZAPDOS", 70);
      edit("SPECIES_ZAPDOS,", "SPECIES_ARTICUNO,");
      break;
    case 41:
      body =
        wild("SPECIES_ZAPDOS", 70) +
        "\nwild_battle_get_result encounter_result\n" +
        choose("encounter_result == 0", remember + `\nactor_delete ${actor}`, message(2));
      edit(remember);
      break;
    case 133:
      body = wild("SPECIES_VIRIZION", 45) + "\nwild_battle_get_result encounter_result\n" +
        choose("encounter_result == 0", remember + `\nactor_delete ${actor}`);
      edit(remember, "# Set the NPC's event flag here");
      starterBody = body.replaceAll("SPECIES_VIRIZION", "SPECIES_ZAPDOS").replace(remember, initial);
      break;
    case 42:
      body = choose(seen, talk(2), badge(trainer(remember + "\ngive_item item: ITEM_POTION, quantity: 1\n" + talk(1)), talk(3)));
      break;
    case 43:
      body = `move_actor ${actor}, :path\n${talk(0)}`;
      extra = "movement :path do\n  walk_left 1\n  walk_right 1\nend";
      edit("walk_left 1", "face_left 1");
      break;
    case 44:
      body = `say ${m[0]}, actor: ${actor}\nsay ${m[1]}, actor: ${other}`;
      edit(`say ${m[1]}, actor: ${other}`, `say ${m[1]}, actor: ${actor}`);
      break;
    case 45:
      body = `move_together ${actor}, :react, ACTOR_PLAYER, :react\n${talk(0)}`;
      extra = "movement :react do\n  exclamation 1\nend";
      edit(`move_together ${actor}, :react, ACTOR_PLAYER, :react`, `move_actor ${actor}, :react`);
      break;
    case 46:
      body = "fade_out_black_q\nfade_wait\nplay_sound 1351\nsleep 15\nfade_in_black_q\nfade_wait\n" + talk(0);
      edit("play_sound 1351", "play_sound 1350");
      break;
    case 47:
      body = `pan_camera 9688, 0, 708608, ${b.x * 65536}, 0, ${b.y * 65536}, 30\n${talk(0)}\nreturn_camera 60`;
      edit("return_camera 60", "return_camera 30");
      break;
    case 48:
      body = `move_actor ${other}, :react\n${reply(0, other)}\nstage = 1`;
      extra = "movement :react do\n  exclamation 2\nend";
      edit("exclamation 2", "exclamation 1");
      break;
    case 49:
      body = "rtc_get_week_day weekday\n" + choose("weekday == 0", talk(2), "greet");
      extra = `def greet\n  random random_roll, 3\n${indent(choose("random_roll == 0", talk(0), talk(1)))}\n  return\nend`;
      edit("random_roll, 3", "random_roll, 2");
      break;
    case 50:
      body = choose(
        seen,
        talk(4),
        choose(
          "stage == 0",
          onYes(trainer("stage = 1\n" + travel), talk(1)),
          wild("SPECIES_MEW", 70) + "\nwild_battle_get_result encounter_result\n" + choose("encounter_result == 0", remember),
        ),
      );
      edit("SPECIES_MEW, 70", "SPECIES_MEW, 50");
      break;
  }
  if ([16, 19, 28, 42].includes(id)) edit("has_badge = trainer_card_has_badge 1", "has_badge = trainer_card_has_badge 0");
  const wrap = (body: string) =>
    `script :practice_${entry}, entry: ${entry} do\n  lock\n${indent(body)}\n  finish_interaction\nend` +
    (extra ? "\n\n" + extra : "");
  const solution = wrap(body);
  const start = starterBody ? wrap(starterBody) : change ? solution.replaceAll(change, initial) : solution;
  const workDefinitions = [
    ["player_choice", 0x8012],
    ["has_badge", 0x8011],
    ["has_space", 0x8010],
    ["has_items", 0x8010],
    ["battle_won", 0x8010],
    ["encounter_result", 0x8011],
    ["party_count", 0x8010],
    ["gift_added", 0x8011],
    ["difficulty", 0x8010],
    ["weekday", 0x8010],
    ["random_roll", 0x8011],
    ["stage", stage],
    ["choice", 0x8020],
  ]
    .filter(([name]) => new RegExp("\\b" + name + "\\b").test(solution))
    .map(([name, value]) => `work :${name}, 0x${value.toString(16)}`)
    .join("\n");
  const itemDefinitions = Object.entries({ ITEM_POKE_BALL: 4, ITEM_MASTER_BALL: 1, ITEM_POTION: 17 })
    .filter(([name]) => solution.includes(name) || (id === 7 && name === "ITEM_MASTER_BALL"))
    .map(([name, value]) => name + " = " + value)
    .join("\n");
  const definitions = [itemDefinitions, academySpeciesDefinitions(solution + "\n" + start + (id === 133 ? "\nSPECIES_SNIVY" : "")), workDefinitions].filter(Boolean).join("\n");
  return { start, solution, definitions, change, initial, travel };
}
