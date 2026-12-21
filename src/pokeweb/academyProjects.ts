import type { LessonBindings } from "./academyExamples";

export const projectPresets: Record<number, Record<string, string>> = {
  105: {fresh:"One Potion", none:"No Potions", egg:"Egg in party"},
  106: {fresh:"Left column", right:"Right column"},
  107: {fresh:"Game difficulty", easy:"Easy team", normal:"Normal team", challenge:"Challenge team", claimed:"Already completed"},
  108: {fresh:"Random Egg", roll4:"Roll 4", roll5:"Roll 5", roll7:"Roll 7", roll8:"Roll 8", full:"Full party", claimed:"Already collected"},
  109: {fresh:"Two Potions", short:"One Potion left", stones:"999 of each stone"},
  110: {fresh:"Water in slot two", dry:"No Water type", noSurf:"No Surf", claimed:"Already collected"},
  111: {fresh:"Neither completed", first:"First quest done", second:"Second quest done", both:"Both quests done", crossed:"Past the checkpoint"},
  112: {fresh:"First trade", alternate:"Alternate trade", invalid:"Wrong species", claimed:"Already traded"},
  113: {fresh:"Unown last", absent:"No Unown", transformed:"Already transformed"},
  114: {fresh:"Clinic", annex:"Annex"},
  115: {fresh:"New challenge", claimed:"Prize collected"},
  116: {fresh:"First stop", midway:"Second stop", last:"Last stop", complete:"Route complete", pcFull:"Full PC"},
};

export const projectTexts: Record<number,string[]> = {
  105:["Pick a Pokémon.","Eggs cannot train.","VAR(258, 1) has VAR(259, 0) Hidden Power.\\nTrain Attack for one Potion?","Bring a Potion first.","Attack training complete!","Maybe next time."],
  106:["Welcome to the left path!","Welcome to the right path!"],
  107:["You already earned your prize.","Victory! Take this Potion.","Make room for a Potion.","Easy team","Normal team","Challenge team"],
  108:["Your Egg is already with you.","Make room in your party.","You received a VAR(257, 0) Egg!"],
  109:["Welcome to the stone exchange.","Browse stones","Check price","Leave","Each stone costs two Potions.","Which stone?","Fire Stone","Water Stone","Two Potions for VAR(265, 0)?","You need two Potions.","Make room in your Bag.","Enjoy your stone!","A fiery stone. Costs two Potions.","A blue stone. Costs two Potions."],
  110:["Bring a Pokémon with Surf.","Bring a Water type too.","You passed! Take a Potion.","You passed this test already.","Make room for a Potion."],
  111:["The lighthouse is still dark.","The lost Egg is still missing.","All quests complete!","Cross and end both quests?","You crossed the checkpoint.","You can still finish your quests."],
  112:["Trade VAR(257, 0) for VAR(257, 1)?","That Pokémon doesn’t match.","Thanks for the trade!","We already traded.","Another time, then."],
  113:["Bring Unown to the shrine.","Unown is already in ! form.","Unown transformed into ! form!"],
  114:["Clinic services","Heal party","Where am I?","Exit","Your party is healthy.","Annex services","This is the annex.","This is the clinic.","Healing is only available at the clinic."],
  115:["Pick your challenge.","One practice fight","Two rounds","Quit","Party healed! Continue?","Good practice!","You won both rounds!","You already took the prize.","Your run ends here.","Make room for a Potion."],
  116:["Stop VAR(513, 0) of 3. Choose a habitat.","Forest","Lake","Leave","VAR(257, 0) went to the PC!","The PC is full. Try again.","All three stops complete!","Reset your route progress?","Route reset.","Roll an encounter","Reset progress","Meadow · Stop 1","Hills · Stop 2","Marsh · Stop 3"],
};

export function projectExample(id: number, b: LessonBindings) {
  const m = (index:number) => b.messages[0] + index;
  const say = (index:number) => "say " + m(index);
  const ask = (index:number) => "player_choice = ask " + m(index);
  const menu = (question:number, options:number[], cancel:number) =>
    `player_choice = choose message: ${m(question)}, options: [${options.map(m).join(", ")}], cancel: ${m(cancel)}`;
  const flag = b.flag, spare = b.spare ?? flag + 1;
  const indent = (s:string) => s.split("\n").map(line => "  " + line).join("\n");
  const [easy,normal,hard] = b.teams ?? [5,6,7];
  const [tradeA,tradeB] = b.trades ?? [26,29];
  const works:Record<string, number> = {};
  const constants:Record<string,number> = {};
  let body = "", extra = "", change = "", initial = "";
  function edit(correct:string, broken:string) { change=correct; initial=broken; }
  function slots(...names:string[]) { names.forEach((name,i) => works[name]=0x8020+i); }
  function helper(name:string,code:string) { extra += `\n\ndef ${name}\n${indent(code)}\n  return\nend`; }
  const award = (win:number,full:number) => `has_space = item_check_space ITEM_POTION, 1
if has_space
  give_item ITEM_POTION, 1
  set_flag ${flag}
  ${say(win)}
else
  ${say(full)}
end`;
  switch(id) {
    case 105:
      slots("confirmed","party_slot","is_egg","power_type","player_choice","has_payment","paid");
      body = `${say(0)}
call_poke_select 0, confirmed, party_slot, 0
if confirmed
  poke_party_is_egg is_egg, party_slot
  if is_egg
    ${say(1)}
  else
    poke_party_get_hidden_power_type power_type, party_slot
    word_set_poke_type_name 0, power_type
    word_set_party_poke_name 1, party_slot
    ${ask(2)}
    if player_choice == ANSWER_YES
      has_payment = item_check_count ITEM_POTION, 1
      if has_payment
        item_sub ITEM_POTION, 1, paid
        if paid
          poke_party_set_iv party_slot, IV_ATTACK, 31
          ${say(4)}
        end
      else
        ${say(3)}
      end
    else
      ${say(5)}
    end
  end
end`;
      edit("party_slot, IV_ATTACK, 31","party_slot, IV_DEFENSE, 31");
      break;
    case 106: {
      slots("player_x","player_z","direction");
      constants.RIGHT_COLUMN = (b.globalX ?? b.x) + 1;
      const route = (name:string, index:number) => `move_actor ${b.actor}, :${name}
say ${m(index)}, actor: ${b.actor}
move_actor ${b.actor}, :return_${name}`;
      extra += "\n\nmovement :look_north do\n  face_up 1\nend";
      body = `player_get_g_pos player_x, player_z
player_get_dir direction
if direction != DIR_UP
  move_actor ACTOR_PLAYER, :look_north
end
if player_x == RIGHT_COLUMN
${indent(route("far",1))}
else
${indent(route("near",0))}
end`;
      for (const [name,n] of [["far",2],["near",1]]) {
        extra += `\n\nmovement :${name} do\n  walk_right ${n}\n  face_down 1\nend\n\nmovement :return_${name} do\n  walk_left ${n}\n  face_down 1\nend`;
      }
      edit("player_x == RIGHT_COLUMN","player_x > RIGHT_COLUMN");
      break;
    }
    case 107:
      slots("difficulty","battle_won","has_space");
      works.practice_mode=b.stage;
      Object.assign(constants,{EASY_TEAM:easy,NORMAL_TEAM:normal,CHALLENGE_TEAM:hard});
      body = `if flag_set?(${flag})
  ${say(0)}
else
  difficulty = game_get_difficulty
  if practice_mode > 0
    difficulty = practice_mode
    difficulty -= 1
  end
  if difficulty == DIFFICULTY_EASY
    ${say(3)}
    call_trainer_battle EASY_TEAM, 0, 0
  elsif difficulty == DIFFICULTY_NORMAL
    ${say(4)}
    call_trainer_battle NORMAL_TEAM, 0, 0
  else
    ${say(5)}
    call_trainer_battle CHALLENGE_TEAM, 0, 0
  end
  battle_won = trainer_battle_is_victory
  if battle_won
    call_trainer_battle_end
    academy_reward
  else
    call_trainer_lose
  end
end`;
      helper("academy_reward",award(1,2));
      edit("call_trainer_battle CHALLENGE_TEAM","call_trainer_battle NORMAL_TEAM");break;
    case 108:
      slots("roll","egg_added","party_count");
      works.practice_roll=b.stage;
      body = `if flag_set?(${flag})
  ${say(0)}
else
  party_count = poke_party_get_count PARTY_COUNT_ALL
  if party_count < 6
    roll = random 10
    if practice_roll > 0
      roll = practice_roll
    end
    if roll < 5
      egg_added = poke_party_add_egg SPECIES_SNIVY, 0
      word_set_poke_species 0, SPECIES_SNIVY
    elsif roll < 8
      egg_added = poke_party_add_egg SPECIES_TEPIG, 0
      word_set_poke_species 0, SPECIES_TEPIG
    else
      egg_added = poke_party_add_egg SPECIES_OSHAWOTT, 0
      word_set_poke_species 0, SPECIES_OSHAWOTT
    end
    if egg_added
      set_flag ${flag}
      ${say(2)}
    end
  else
    ${say(1)}
  end
end`;
      edit("elsif roll < 8","elsif roll < 7");break;
    case 109:
      slots("player_choice","stone","price","has_payment","has_space","received","paid");
      body = `${menu(0,[1,2],3)}
if player_choice == 1
  ${say(5)}
  list_menu_init_top_right 31, 5, 0, 1, player_choice
  list_menu_add ${m(6)}, ${m(12)}, 1
  list_menu_add ${m(7)}, ${m(13)}, 2
  list_menu_add ${m(3)}, NO_HINT, CANCEL
  list_menu_show
  if player_choice == 1
    stone = ITEM_FIRE_STONE
    price = 2
    exchange_stone
  elsif player_choice == 2
    stone = ITEM_WATER_STONE
    price = 2
    exchange_stone
  end
elsif player_choice == 2
  ${say(4)}
end`;
      helper("exchange_stone",`word_set_item_name 0, stone
${ask(8)}
if player_choice == ANSWER_YES
  has_payment = item_check_count ITEM_POTION, price
  if has_payment
    has_space = item_check_space stone, 1
    if has_space
      item_add stone, 1, received
      if received
        item_sub ITEM_POTION, price, paid
        ${say(11)}
      end
    else
      ${say(10)}
    end
  else
    ${say(9)}
  end
end`);
      edit("price = 2","price = 1");break;
    case 110:
      slots("surf_slot","party_count","party_slot","is_egg","first_type","second_type","has_water","has_space");
      body = `if flag_set?(${flag})
  ${say(3)}
else
  poke_party_has_move_any surf_slot, MOVE_SURF
  if surf_slot == 6
    ${say(0)}
  else
    check_types
    if has_water
      academy_reward
    else
      ${say(1)}
    end
  end
end`;
      helper("check_types",`party_count = poke_party_get_count PARTY_COUNT_ALL
party_slot = 0
has_water = 0
while party_slot < party_count
  poke_party_is_egg is_egg, party_slot
  if is_egg == 0
    poke_party_get_types first_type, second_type, party_slot
    if first_type == TYPE_WATER
      has_water = 1
    elsif second_type == TYPE_WATER
      has_water = 1
    end
  end
  party_slot += 1
end`);
      helper("academy_reward",award(2,4));
      edit("elsif second_type == TYPE_WATER","elsif first_type == TYPE_WATER");break;
    case 111:
      slots("unfinished","player_choice");
      works.crossed=b.stage;
      Object.assign(constants,{LIGHTHOUSE_DONE:flag,EGG_FOUND:spare});
      body = `if crossed
  ${say(4)}
else
  unfinished = 0
  unless flag_set?(LIGHTHOUSE_DONE)
    ${say(0)}
    unfinished += 1
  end
  unless flag_set?(EGG_FOUND)
    ${say(1)}
    unfinished += 1
  end
  if unfinished == 0
    ${say(2)}
  end
  ${ask(3)}
  if player_choice == ANSWER_YES
    crossed = 1
    ${say(4)}
  else
    ${say(5)}
  end
end`;
      edit("unless flag_set?(EGG_FOUND)","unless flag_set?(LIGHTHOUSE_DONE)");break;
    case 112: {
      slots("trade_id","player_choice","confirmed","party_slot","trade_result");
      works.alternate_offer=b.stage;
      const offer = (i:number, trade:number) => `trade_id = ${trade}
word_set_poke_species 0, ${b.offers?.[i][0] ?? [587,530][i]}
word_set_poke_species 1, ${b.offers?.[i][1] ?? [526,424][i]}`;
      body = `if flag_set?(${flag})
  ${say(3)}
else
  if alternate_offer
${indent(indent(offer(1,tradeB)))}
  else
${indent(indent(offer(0,tradeA)))}
  end
  ${ask(0)}
  if player_choice == ANSWER_YES
    call_poke_select 0, confirmed, party_slot, 0
    if confirmed
      field_trade_check trade_result, trade_id, party_slot
      if trade_result == 0
        field_trade_start trade_id, party_slot
        set_flag ${flag}
        ${say(2)}
      else
        ${say(1)}
      end
    end
  else
    ${say(4)}
  end
end`;
      edit("trade_result == 0","trade_result == 1");break;
    }
    case 113:
      slots("found","party_slot","current_form");
      body = `poke_party_find SPECIES_UNOWN, found, party_slot
if found
  poke_party_get_forme current_form, party_slot
  if current_form == 26
    ${say(1)}
  else
    fade_out_black_q
    fade_wait
    poke_party_set_forme party_slot, 26
    fade_in_black_q
    fade_wait
    ${say(2)}
  end
else
  ${say(0)}
end`;
      edit("party_slot, 26","party_slot, 27");break;
    case 114:
      slots("zone","player_choice");
      constants.CLINIC=b.zone ?? 323;
      constants.ANNEX=b.destination.zone;
      body = `field_get_zone_id zone
if zone == CLINIC
  ${menu(0,[1,2],3)}
  if player_choice == 1
    heal_here
  elsif player_choice == 2
    ${say(7)}
  end
else
  ${menu(5,[2],3)}
  if player_choice == 1
    ${say(6)}
  end
end`;
      helper("heal_here",`field_get_zone_id zone
if zone == CLINIC
  poke_party_recover_all
  ${say(4)}
else
  ${say(8)}
end`);
      edit("if zone == CLINIC\n    poke_party_recover_all","if zone == ANNEX\n    poke_party_recover_all");break;
    case 115:
      slots("player_choice","battle_won","has_space");
      Object.assign(constants,{FIRST_TEAM:easy,FINAL_TEAM:normal});
      body = `if flag_set?(${flag})
  ${say(7)}
else
  ${menu(0,[1,2],3)}
  if player_choice == 1
    first_round
    if battle_won
      ${say(5)}
    end
  elsif player_choice == 2
    first_round
    if battle_won
      ${ask(4)}
      if player_choice == ANSWER_YES
        call_trainer_battle FINAL_TEAM, 0, TRAINER_BATTLE_CONTINUE_ON_LOSS
        settle_round
        if battle_won
          academy_reward
        end
      else
        ${say(8)}
      end
    end
  end
end`;
      helper("first_round","call_trainer_battle FIRST_TEAM, 0, TRAINER_BATTLE_CONTINUE_ON_LOSS\nsettle_round");
      helper("settle_round",`battle_won = trainer_battle_is_victory
call_trainer_battle_end
poke_party_recover_all
if battle_won == 0
  ${say(8)}
end`);
      helper("academy_reward",award(6,9));
      edit("call_trainer_battle FINAL_TEAM","call_trainer_battle FIRST_TEAM");break;
    case 116:
      slots("player_choice","stop_number","roll","species","deposited");
      works.route_index=b.stage;
      body = `if route_index >= 3
  ${say(6)}
  reset_route
else
  if route_index == 0
    ${menu(11,[9,10],3)}
  elsif route_index == 1
    ${menu(12,[9,10],3)}
  else
    ${menu(13,[9,10],3)}
  end
  if player_choice == 1
    roll_encounter
  elsif player_choice == 2
    reset_route
  end
end`;
      helper("reset_route",`${ask(7)}
if player_choice == ANSWER_YES
  route_index = 0
  ${say(8)}
end`);
      helper("roll_encounter",`stop_number = route_index
stop_number += 1
word_set_number 0, stop_number, 1
${menu(0,[1,2],3)}
if player_choice == 1
  roll = random 2
  if roll == 0
    if route_index == 0
      species = SPECIES_SNIVY
    elsif route_index == 1
      species = SPECIES_EEVEE
    else
      species = SPECIES_FOONGUS
    end
  else
    species = SPECIES_TEPIG
  end
  deposit_encounter
elsif player_choice == 2
  roll = random 2
  if roll == 0
    if route_index == 0
      species = SPECIES_POLIWAG
    elsif route_index == 1
      species = SPECIES_PSYDUCK
    else
      species = SPECIES_WOOPER
    end
  else
    species = SPECIES_OSHAWOTT
  end
  deposit_encounter
end`);
      helper("deposit_encounter",`box_add deposited, species, 0, 10
if deposited
  route_index += 1
  word_set_poke_species 0, species
  ${say(4)}
else
  ${say(5)}
end`);
      edit("route_index += 1","route_index += 2");break;
    default: throw Error("Unknown Academy project.");
  }
  const solution = `script :academy_${b.entry}, entry: ${b.entry} do\n  lock\n${indent(body)}\n  finish_interaction\nend${extra}`;
  const start = solution.replace(change,initial);
  const values = {ITEM_POTION:17,ITEM_FIRE_STONE:82,ITEM_WATER_STONE:84,MOVE_SURF:57,
    SPECIES_UNOWN:201,SPECIES_EEVEE:133,SPECIES_FOONGUS:590,SPECIES_PSYDUCK:54,SPECIES_WOOPER:194,SPECIES_SNIVY:495,SPECIES_TEPIG:498,SPECIES_OSHAWOTT:501,SPECIES_POLIWAG:60,...constants};
  const definitions = [
    ...(id===106?["movement_alignment 2"]:[]),
    ...Object.entries(values).filter(([name])=>solution.includes(name)||start.includes(name)).map(([name,n])=>`${name} = ${n}`),
    ...Object.entries(works).map(([name,n])=>`work :${name}, 0x${n.toString(16)}`),
  ].join("\n");
  return {start, solution, change, initial, definitions, travel:""};
}
