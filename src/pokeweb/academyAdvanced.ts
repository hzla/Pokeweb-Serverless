import type { LessonBindings } from "./academyExamples";

const practiceSpecies = {
  SPECIES_POLIWAG: 60,
  SPECIES_ARTICUNO: 144,
  SPECIES_ZAPDOS: 145,
  SPECIES_MEW: 151,
  SPECIES_HAPPINY: 440,
  SPECIES_MANAPHY: 490,
  SPECIES_SNIVY: 495,
  SPECIES_TEPIG: 498,
  SPECIES_OSHAWOTT: 501,
  SPECIES_VIRIZION: 640,
};

export function academySpeciesName(id: number): string {
  return Object.entries(practiceSpecies).find(([, value]) => value === id)?.[0] ?? String(id);
}

export function academySpeciesDefinitions(code: string) {
  return Object.entries(practiceSpecies)
    .filter(([name]) => new RegExp("\\b" + name + "\\b").test(code))
    .map(([name, id]) => name + " = " + id)
    .join("\n");
}


export const textRepairs:Record<number,string>={
 87:"My partner is VAR(257, 0)!",
 90:"VAR(65280, 2)ReadyVAR(65280, 0)VAR(48642, 30)\\r\\nLet’s go!"
};
export function advancedTexts(id:number) {
 if(id===56)return ["Take this Potion!", "Good luck!"];
 if(id===134)return ["Welcome to the village!"];
 if(id===135)return ["Come back later. We're still setting up.", "We're open now!"];
 if(id===136)return ["I'm on guard duty today."];
 if(id===137)return ["I'm just about to leave.", "My shift is over. See you around!"];
 if(id===104)return ["Ready? We’ll battle together!", "Nice teamwork!"];
 if(id===103)return ["Tepig joined your party!", "Tepig was sent to the PC!", "Make room for Tepig and come back.", "Tepig is already yours!"];
 if(id===57)return ["Your friend is the one with\\nthe VAR(257, 0), isn't he?"];
 if(id===58)return ["Welcome to the bakery!","Welcome to the library!"];
 if(id===62)return ["We haven't battled yet.","You already won!"];
 if(id===64||id===99)return ["You may pass.","Come back later."];
 if(id===65)return ["A Potion!","Already collected.","A Poké Ball!","Make room in your Bag."];
 if(id>=67&&id<=76||id===80)return ["Ready for a battle?","Good match!","Bring 2 ready Pokémon.","Come back for a rematch.","Make room in your Bag.", "You already won!", ""];
 if(id===81||id===82)return ["Take good care of it!","Your team is full.","You already received a gift."];
 if(id===83||id===84||id===85)return ["It is still here!"];
 if(id===86)return ["Hello, VAR(256, 0)!\\nHave you seen VAR(256, 1)?"];
 if(id===87)return ["My partner is VAR(257, 1)!"];
 if(id===88)return ["Your VAR(257, 0) is called VAR(258, 1)!"];
 if(id===89)return ["Item: VAR(265, 0) ×VAR(513, 2)\\nMove: VAR(263, 1)"];
 if(id===90)return ["VAR(65280, 2)Ready\\r\\nLet’s go!"];
 if(id===91)return ["Choose a path.","Forest","Beach","Cancel","Watch for trees!","Look for shells!"];
 if(id===92)return ["VAR(256, 0), is VAR(258, 1) your lead?\\r\\nWhat a fine VAR(257, 2)!"];
 if(id===96||id===97||id===100)return ["Welcome!","Here is a long explanation.","You're ready!","Welcome back!","Make room in your Bag."];
 if(id===95||id===102)return ["I'll step aside.","The path is clear."];
 if(id===98)return ["You made it back to the first room!"];
 if(id===94||id===101)return ["Welcome to the village!"];
 if(id===79)return ["All yours!","Already claimed.","Make room in your Bag."];
 return ["Hello, Trainer!","Welcome back!","See you soon!"];
}
export const battlePrizes = [73, 75, 80];
export const advancedFlags=[56,60,61,63,65,66,73,74,75,77,79,80,81,82,84,85,103,107,108,110,111,112,115];
export const advancedStages=[134,135,136,137,59,64,94,95,96,97,98,99,100,101,102,106,107,108,111,112,116];
export const onLoad=[26,94,95,98,101,102,104];

const partnerStarters = ["Grass", "Fire", "Water"] as const;
const partnerTeamBase = { Rosa: 363, Nate: 360 } as const;
export const partnerPresets = Object.fromEntries([false, true].flatMap(female =>
  partnerStarters.map((starter, starterIndex) => {
    const player = female ? "Rosa" : "Nate";
    const partner = female ? "Nate" : "Rosa";
    return [`${player.toLowerCase()}-${starter.toLowerCase()}`, {
      female, starter, starterIndex, player, partner, actorIndex: female ? 1 : 0,
      trainer: partnerTeamBase[partner] + starterIndex,
    }] as const;
  }),
));
export const partnerOpponentTeams = [732, 733] as const;
export const partnerSprites = { Rosa: 240, Nate: 231 } as const;
export const partnerTrainerIds = [...Object.values(partnerPresets).map(preset => preset.trainer), ...partnerOpponentTeams];
export const stationary=[94,101,134,135];
export const guardLessons=[95,102];
export const trainerPlacements=[36,67,69];
export const visiblePickups=[8,77];
export const hiddenPickups=[9,78];

export function advancedExample(id:number,b:LessonBindings){
 const {entry,messages:m,flag,stage,destination:d,actor}=b;
 const duo=b.duo??21, spare=b.spare??flag+1, [grass,fire,water]=b.starters??[43,240,60];
 const t=(i:number)=>"say message: "+m[i];
 const indent=(v:string)=>v.split("\n").map(l=>"  "+l).join("\n");
 const branch=(test:string,yes:string,no?:string)=>`if ${test}\n${indent(yes)}${no?"\nelse\n"+indent(no):""}\nend`;
 const seen=`flag_set?(${flag})`,remember="set_flag "+flag;
 const msg=(i:number)=>`announce ${m[i]}`;
 const give = (item: "ITEM_POTION" | "ITEM_POKE_BALL" | "ITEM_ANTIDOTE", count: number, success: string, full: number) =>
   "has_space = item_check_space " + item + ", " + count + "\n"
   + branch("has_space", "give_item_unchecked item: " + item + ", quantity: " + count + "\n" + success, t(full));
 const fight=(trainer:number,win=t(1),partner=false)=>(partner?`call_trainer_multi_battle ${trainer}, 376, 377, 0`:`call_trainer_battle ${trainer}, 0, 0`)+"\nbattle_won = trainer_battle_is_victory\n"+branch("battle_won == 1","call_trainer_battle_end\n"+win,"call_trainer_lose");
 const doubles=(team:number,min:number,win?:string)=>"poke_party_get_count party_count, PARTY_COUNT_BATTLE_READY\n"+branch("party_count >= "+min,fight(team,win),t(2));
 const wild=(species:string,level:number,save:boolean)=>`pv_play ${species}, 0\npv_wait\ncall_wild_battle_ex ${species}, ${level}, 0, WILD_BATTLE_LEGENDARY_RETRY\nwild_battle_is_victory battle_won\n`+branch("battle_won == 1","call_wild_battle_end"+(save?"\nwild_battle_get_result encounter_result\n"+branch("encounter_result == 0",remember+"\nactor_delete "+actor,msg(0)):""),"call_wild_lose");
 const wrap=(n:number,body:string)=>`script :academy_${n}, entry: ${n} do\n  lock\n${indent(body)}\n  finish_interaction\nend`;
 let body=t(0),extra="",initial="",change="",travel="";
 const edit=(to:string,from="# Restore the missing command")=>{change=to;initial=from};
 switch(id){
 case 54:body+="\ngive_item item: ITEM_POTION, quantity: 1";break;
 case 56:
   body = `give_item_once ITEM_POTION, 1, flag: ${flag},\n  before_msg: ${m[0]}, after_msg: ${m[1]}, repeat_msg: ${m[1]}`;
   break;
 case 55:body="amount = 3\nacademy_prize";extra="def academy_prize\n  give_item item: ITEM_POTION, quantity: amount\n  return\nend";edit("amount = 3","amount = 1");break;
 case 57:{
 const put=(species:number)=>"word_set_poke_species 0, "+academySpeciesName(species);
 body=branch("starter_pokemon_type == 1",put(water),branch("starter_pokemon_type == 0",put(fire),put(grass)))+"\n"+t(0);
 edit(put(water),put(water===501?495:501));break;
 }
 case 58:extra=wrap(entry+1,t(1));break;
 case 59:body=branch("stage == 0",t(0)+"\nstage = 1",t(1));edit("stage = 1","temp_stage = 1");break;
 case 60:case 63:body=branch(seen,t(1),t(0)+"\n"+remember);break;
 case 61:body+="\n"+remember+"\nactor_delete "+actor;edit(remember);break;
 case 62:body="trainer_flag_get 5, trainer_defeated\n"+branch("trainer_defeated == 1",t(1),t(0));edit("trainer_flag_get 5","trainer_flag_get 6");break;
 case 64:body=branch("stage >= 1",t(0),t(1));edit("stage >= 1","stage >= 2");break;
 case 65:body=branch(seen,t(1),give("ITEM_POTION",1,remember+"\n"+t(0),3));extra=wrap(entry+1,branch(`flag_set?(${spare})`,t(1),give("ITEM_POKE_BALL",1,"set_flag "+spare+"\n"+t(2),3)));edit("set_flag "+spare,"set_flag "+flag);break;
 case 68:body=doubles(duo,2);edit("call_trainer_battle "+duo+",","call_trainer_battle 5,");break;
 case 70:body=fight(368,t(1),true);edit("battle 368,","battle 363,");break;
 case 71:body=doubles(duo,2);edit("party_count >= 2","party_count >= 3");break;
 case 72:case 76:body=t(0)+"\n"+fight(5);if(id===72)edit(t(1),t(0));else edit(t(0),t(6));break;
 case 73:case 75:case 80:{
 const prize = give(id === 80 ? "ITEM_ANTIDOTE" : "ITEM_POTION", id === 73 ? 2 : 1, "set_flag PRIZE_CLAIMED\n" + t(1), 4);
 const win = "set_flag BATTLE_WON_FLAG\nacademy_prize";
 const firstBattle = id === 75 ? doubles(duo, 2, win) : fight(5, win);
 body = branch("flag_set?(PRIZE_CLAIMED)", t(5), branch("flag_set?(BATTLE_WON_FLAG)", "academy_prize", firstBattle));
 extra = "def academy_prize\n" + indent(prize) + "\n  return\nend";
 if(id===73)edit("item_check_space ITEM_POTION, 2","item_check_space ITEM_POTION, 1");
 if(id===80)edit("item_check_space ITEM_ANTIDOTE,","item_check_space ITEM_POTION,");
 if(id===75)edit("party_count >= 2","party_count >= 3");
 break;
 }
 case 74:body=branch(seen,t(3)+"\n"+fight(b.rematch??22),fight(5,remember+"\n"+t(1)));edit("battle "+(b.rematch??22)+",","battle 5,");break;
 case 79:body=branch(seen,t(1),give("ITEM_POKE_BALL",1,remember+"\n"+t(0),2));edit("item_check_space ITEM_POKE_BALL,","item_check_space ITEM_POTION,");break;
 case 81:case 82:body=branch(seen,t(2),"poke_party_get_count party_count, PARTY_COUNT_ALL\n"+branch("party_count < 6","gift_species = SPECIES_POLIWAG\ngift_added = poke_party_add gift_species, 0, 20\n"+branch("gift_added == 1",remember+"\n"+t(0)),t(1)));if(id===81)edit("gift_species = SPECIES_POLIWAG","gift_species = SPECIES_SNIVY");else edit("gift_species, 0, 20","gift_species, 0, 5");break;
 case 83:body=wild("SPECIES_ZAPDOS",45,false);edit("SPECIES_ZAPDOS,","SPECIES_ARTICUNO,");break;
 case 84:body=wild("SPECIES_MEW",50,true);edit("SPECIES_MEW,","SPECIES_ARTICUNO,");break;
 case 85:body=wild("SPECIES_ZAPDOS",45,true);edit("encounter_result == 0","encounter_result >= 0");break;
 case 86:body="word_set_player_name 0\nword_set_rival_name 1\n"+t(0);edit("word_set_rival_name 1","word_set_rival_name 0");break;
 case 87:body="word_set_poke_species 0, SPECIES_POLIWAG\n"+t(0);break;
 case 88:body="word_set_party_poke_species 0, 0\nword_set_party_poke_name 1, 0\n"+t(0);edit("word_set_party_poke_name 1","word_set_party_poke_species 1");break;
 case 89:body="word_set_item_name 0, ITEM_POTION\nword_set_move_name 1, 1\nword_set_number 2, 12, 2\n"+t(0);edit("word_set_number 2, 12, 2","word_set_number 3, 1, 2");break;
 case 91: {
   const options = "options: [" + m[1] + ", " + m[2] + "]";
   body = "choice = choose message: " + m[0] + ", " + options + ", cancel: " + m[3] + "\n"
     + branch("choice == 1", t(4), branch("choice == 2", t(5)));
   edit(options, "options: [" + m[1] + "]");
   break;
 }
 case 92:body="word_set_player_name 0\nword_set_party_poke_name 1, 0\nword_set_party_poke_species 2, 0\n"+t(0);edit("word_set_party_poke_name 1, 0\n  word_set_party_poke_species 2, 0","word_set_party_poke_name 2, 0\nword_set_party_poke_species 1, 0");break;
 case 93:edit("finish_interaction","halt");break;
 case 135:
   body=msg(0)+"\nstage = 1";
   extra=wrap(entry+1,msg(1)+"\nstage = 2");
   break;
 case 136:case 137:{
   const spawn=branch("stage == 0","clear_flag "+flag,remember);
   extra=`script :guard_spawn, entry: ${entry+1} do\n${indent(spawn)}\n  halt\nend`;
   if(id===137)extra+="\n\n"+wrap(entry+2,msg(1)+"\nstage = 1");
   break;
 }
 case 134:case 94:case 101:body=msg(0)+"\nstage = 1";if(id===101)edit("stage = 1","stage = 0");break;
 case 95:case 102:{
 const pos=`actor_set_g_pos ${actor}, ${b.x+1}, 0, ${b.y}, DIR_DOWN`;
 body=branch("stage == 0",t(0)+`\nmove_actor ${actor}, :aside\nstage = 1`,t(1));
 extra=wrap(entry+1,pos)+"\n\nmovement :aside do\n  walk_right 1\nend";
 if(id===95)edit("stage = 1","stage = 0");else edit(pos,`actor_set_g_pos ${actor}, ${b.x}, 0, ${b.y}, DIR_DOWN`);break;
 }
 case 96:body=branch("stage == 0",t(0)+"\n"+t(2)+"\nstage = 1",t(3));edit(t(2),t(1)+"\n    "+t(2));break;
 case 97:body=branch("stage == 0","poke_party_recover_all\nstage = 1\n"+t(2),t(3));edit("poke_party_recover_all","sleep 60\n    poke_party_recover_all");break;
 case 98:body=msg(0)+"\nstage = 1";break;
 case 99:travel=`warp_to zone: ${d.zone}, x: ${d.x}, z: ${d.y}`;body=branch("stage >= 1",travel,t(1));edit("stage >= 1","stage >= 2");break;
 case 104: {
   const gender = "player_is_female = trainer_card_get_sex";
   const showPartner = branch("player_is_female", "set_flag ROSA_HIDDEN\nclear_flag NATE_HIDDEN", "set_flag NATE_HIDDEN\nclear_flag ROSA_HIDDEN");
   const team = branch("player_is_female", "partner_team = NATE_TEAM_BASE", "partner_team = ROSA_TEAM_BASE");
   const battle = `call_trainer_multi_battle partner_team, ${partnerOpponentTeams.join(", ")}, 0`;
   const outcome = branch("battle_won", "call_trainer_battle_end\n" + t(1), "call_trainer_lose");
   body = gender + "\n" + showPartner;
   extra = wrap(entry + 1, [gender, team, "partner_team += starter_pokemon_type", t(0), battle,
     "battle_won = trainer_battle_is_victory", outcome].join("\n"));
   edit("partner_team = ROSA_TEAM_BASE", "partner_team = NATE_TEAM_BASE");
   break;
 }
 case 103: {
   const gift = "delivery = poke_add species: SPECIES_TEPIG, level: 10, nature: :adamant, attack_iv: 31, move_1: MOVE_FLAME_CHARGE";
   const delivered = branch("delivery == 1", remember + "\n" + t(0),
     branch("delivery == 2", remember + "\n" + t(1), t(2)));
   body = branch(seen, t(3), gift + "\n" + delivered);
   edit("attack_iv: 31", "attack_iv: 10");
   break;
 }
 case 100:body=branch("stage == 0",give("ITEM_POTION",1,"poke_party_recover_all\nstage = 1\n"+t(2),4),t(3));edit("has_space = item_check_space","sleep 60\n    "+t(1)+"\n    has_space = item_check_space");break;
 }
 const firstEntry = id === 104 ? `script :academy_${entry}, entry: ${entry} do\n${indent(body)}\n  halt\nend` : wrap(entry,body);
 const solution=firstEntry+(extra?"\n\n"+extra:"");
 let start=change?solution.replaceAll(change,initial):solution;
 if(id===65)start=start.replace("flag_set?("+spare+")",seen);
 if([73,79,80].includes(id)) start=start.replace(id===73?"quantity: 2":id===79?"item: ITEM_POKE_BALL,":"item: ITEM_ANTIDOTE,",id===73?"quantity: 1":"item: ITEM_POTION,");
 if(id===75)start=start.replace("battle "+duo+",","battle 5,");
 if(id===84)start=start.replace("SPECIES_ARTICUNO, 50","SPECIES_ARTICUNO, 30");
 const workDefinitions=(guardLessons.includes(id)?"movement_alignment 2\n":"")+Object.entries({battle_won:0x8010,has_space:0x8011,party_count:0x8012,encounter_result:0x8011,trainer_defeated:0x8010,gift_added:0x8010,delivery:0x8020,temp_stage:0x8010,stage,choice:0x8020,gift_species:0x8020,amount:0x8020,starter_pokemon_type:0x4030,player_is_female:0x8020,partner_team:0x8021})
 .filter(([name])=>new RegExp("\\b"+name+"\\b").test(solution+"\n"+start)).map(([name,n])=>"work :"+name+", 0x"+n.toString(16)).join("\n");
 const itemDefinitions = Object.entries({ ITEM_POKE_BALL: 4, ITEM_POTION: 17, ITEM_ANTIDOTE: 18 })
   .filter(([name]) => start.includes(name) || solution.includes(name))
   .map(([name, value]) => name + " = " + value)
   .join("\n");
 const partnerDefinitions = id === 104 ? [
   `ROSA_HIDDEN = ${flag}`, `NATE_HIDDEN = ${spare}`,
   `ROSA_TEAM_BASE = ${partnerTeamBase.Rosa}`, `NATE_TEAM_BASE = ${partnerTeamBase.Nate}`,
 ].join("\n") : "";
 const rewardFlags = battlePrizes.includes(id) ? `BATTLE_WON_FLAG = ${flag}\nPRIZE_CLAIMED = ${spare}` : "";
 const definitions = [rewardFlags, partnerDefinitions, id === 103 ? "MOVE_FLAME_CHARGE = 488" : "", itemDefinitions, academySpeciesDefinitions(solution + "\n" + start), workDefinitions].filter(Boolean).join("\n");
 return {solution,start,definitions,initial,change,travel};
}
