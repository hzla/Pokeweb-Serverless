import type { LessonBindings } from "./academyExamples";

export const labPresets: Record<number,Record<string,string>> = {
  133:{fresh:"First visit",claimed:"Already caught"},
  123:{fresh:"No Potions",stack:"999 Potions"},
  124:{fresh:"No Potions",stack:"999 Potions"},
  126:{fresh:"Neither claimed",first:"First claimed",second:"Second claimed",claimed:"Both claimed",stack:"999 Potions"},
  127:{fresh:"Scripted NPC",sight:"Sight trainer",defeated:"Sight trainer defeated",loss:"Scripted · weak party",claimed:"Scripted · already won"},
  128:{fresh:"Prize available",claimed:"Prize taken",stack:"999 Potions"},
  130:{fresh:"Original map",annex:"Destination map"},
  131:{fresh:"Neither",ticket:"Ticket only",enabled:"Activated only",both:"Ticket + activation"},
};
const greeting = ["Hello from the script file!"];
const prompt = ["Shall we explore?","Let’s go!","Maybe next time."];
const bag = ["There’s room for a Potion.","No more Potions will fit."];
export const labTexts:Record<number,string[]>={
  117:greeting,118:["Exactly two apples!","I need exactly two apples."],
  119:greeting,120:greeting,121:prompt,122:prompt,123:bag,124:bag,
  125:["I’m the original NPC.","I have my own script!"],
  126:["The Bag is full."],
  127:["You already won.","You won!","You lost. Try again.","Ready to battle?"],
  128:["Open the prize menu?","Choose a row.","Claim prize","Read rules","Cancel","One prize per player.","You already claimed it.","The Bag is full.","You chose Cancel.","You pressed B.","Maybe later."],
  129:["The original value is still 7.","The value changed!"],
  130:["I’m on the first map.","Welcome to the second map!"],
  131:["Bring a Potion as your ticket.","The ferry isn’t activated.","Welcome ashore!","The ferry hasn’t arrived."],
  132:["My entry has its own name."],
};
const indent=(body:string)=>body.split("\n").map(line=>"  "+line).join("\n");
export function labExample(id:number,b:LessonBindings) {
  const {entry,actor,flag,stage,messages:m,destination:d}=b;
  const spare=b.spare??flag+1;
  const wrap=(body:string,n=entry,name="practice_"+n)=>`script :${name}, entry: ${n} do\n  lock\n${indent(body)}\n  finish_interaction\nend`;
  const say=(n:number)=>"say "+(m[0]+n);
  const speech=`play_sound 1351\nface_player\nmessage_actor CURRENT_TEXT_BANK, ${m[0]}, 0, 0\nwait_last\nclose_message`;
  const ask=`face_player\nmessage_actor CURRENT_TEXT_BANK, ${m[0]}, 0, 0\nyes_no_win player_choice\nmsg_win_close_all`;
  const check="item_check_space 17, 1, has_space\nif has_space == 1";
  const branch=(condition:string,yes:number,no:number)=>`if ${condition}\n  ${say(yes)}\nelse\n  ${say(no)}\nend`;
  const work=(name:string)=>"work :"+name+", 0x8020";
  const potion="ITEM_POTION = 17";
  let definitions="",body=say(0),change="",initial="",extra="";
  const edit=(to:string,from="# Write the commands here")=>{change=to;initial=from};
  switch(id){
    case 117:break;
    case 118:
      definitions=work("apples");
      body="apples = 2\n"+branch("apples == 2",0,1);
      edit("apples = 2","apples = 1");break;
    case 119:body=speech;edit(speech);break;
    case 120:edit(body,speech);break;
    case 121:case 122:
      definitions=work("player_choice");
      change=id===121?ask:"player_choice = ask "+m[0];
      initial=id===121?"player_choice = ANSWER_NO\n# Replace the fixed answer":ask;
      body=change+"\n"+branch("player_choice == ANSWER_YES",1,2);break;
    case 123:case 124:
      definitions=potion+"\n"+work("has_space");
      change=id===123?check:"has_space = item_check_space ITEM_POTION, 1\nif has_space";
      initial=id===123?"has_space = 0\nif has_space == 1":check;
      body=change+`\n  ${say(0)}\nelse\n  ${say(1)}\nend`;break;
    case 125:
      change=wrap(say(1),entry+1);initial="# Append the second script here";
      extra="\n\n"+change;break;
    case 126:{
      definitions=potion+"\n"+work("has_space");
      const claim=(n:number,f:number)=>`has_space = item_check_space ITEM_POTION, 1
if has_space
  give_item ITEM_POTION, 1
  set_flag ${f}
  actor_delete ${n}
else
  ${say(0)}
end`;
      body=claim(actor,flag);
      extra="\n\n"+wrap(claim(actor+1,spare),entry+1);
      edit("set_flag "+spare,"set_flag "+flag);break;
    }
    case 127:
      definitions=potion+"\n"+work("battle_won");
      body=`if flag_set?(${flag})
  ${say(0)}
else
  ${say(3)}
  call_trainer_battle 5, 0, TRAINER_BATTLE_CONTINUE_ON_LOSS
  battle_won = trainer_battle_is_victory
  call_trainer_battle_end
  poke_party_recover_all
  if battle_won == 1
    give_item ITEM_POTION, 1
    set_flag ${flag}
    ${say(1)}
  else
    ${say(2)}
  end
end`;
      edit("battle_won == 1","battle_won == 0");break;
    case 128:
      definitions=potion+"\n"+work("player_choice")+"\nwork :has_space, 0x8021";
      body=`${ask}
if player_choice == ANSWER_YES
  player_choice = choose message: ${m[1]}, options: [${m[2]}, ${m[3]}], cancel: ${m[4]}
  if player_choice == 1
    if flag_set?(${flag})
      ${say(6)}
    else
      has_space = item_check_space ITEM_POTION, 1
      if has_space
        give_item ITEM_POTION, 1
        set_flag ${flag}
      else
        ${say(7)}
      end
    end
  elsif player_choice == 2
    ${say(5)}
  elsif player_choice == CANCEL
    ${say(9)}
  else
    ${say(8)}
  end
else
  ${say(10)}
end`;
      edit("msg_win_close_all","# Close the question here");break;
    case 129:{
      definitions=potion+"\nwork :shared_value, 0x8000";
      const caller=(n:number)=>`shared_value = 7\ngive_item ITEM_POTION, ${n}\n`+branch("shared_value == 7",0,1);
      body=caller(1);extra="\n\n"+wrap(caller(2),entry+1);
      edit("give_item ITEM_POTION, 2","give_item ITEM_POTION, 1");break;
    }
    case 130:
      definitions=work("zone");
      change=`say ${m[1]}, actor: ${b.destinationActor??actor+1}`;
      initial=`say ${m[0]}, actor: ${actor}`;
      body=`field_get_zone_id zone
if zone == ${d.zone}
  ${change}
else
  ${initial}
end`;break;
    case 131:
      definitions=potion+"\n"+work("has_ticket")+"\nwork :arrival, "+stage;
      body=`if field_zone == ${d.zone}
  ${indent(branch("arrival == 1",2,3)).trimStart()}
else
  has_ticket = item_check_count ITEM_POTION, 1
  if has_ticket
    if flag_set?(${flag})
      arrival = 1
      warp_to zone: ${d.zone}, x: ${d.x}, z: ${d.y}
    else
      ${say(1)}
    end
  else
    ${say(0)}
  end
end`;
      definitions+="\nwork :field_zone, 0x8021";
      body="field_get_zone_id field_zone\n"+body;
      edit("if flag_set?("+flag+")","if has_ticket");break;
    case 132:edit("script :practice_"+entry,"script :"+(b.originalName??"script_1"));break;
  }
  const solution=wrap(body)+extra;
  const start=change?solution.replace(indent(change),indent(initial)):solution;
  return {definitions,solution,start:start===solution&&change?solution.replace(change,initial):start,change,initial,travel:""};
}
