import { formatAcademyCopy } from "./academyCopy";
import type { LessonSession } from "../pokeweb/academySession";
import { escapeHtml as esc } from "./dom";

const link=(tab:string,title:string,caption:string)=>
  `<button type="button" data-act="${tab}"><b>${esc(title)}</b><span>${esc(caption)}</span></button>`;

export function labGuide(s:LessonSession) {
  const {room:r,second,lesson:{id},bindings:b,example:e,base}=s;
  const panel=(title:string,lines:string)=>`<section class="ac-trace"><h3>${esc(title)}</h3><pre>${esc(lines)}</pre></section>`;
  if ([117,51,52,53,125].includes(id)) {
    const sp=r.speaker;
    const nodes=[
      link("world",`Overworld ${r.scene.overworldId} · NPC ${sp.npc.overworldId}`,"Find the NPC’s Script ID"),
      link("code",`Script file ${r.file}${id===51?"":" · entry "+sp.script}`,"See which commands the NPC runs"),
      link("text",`Texts · bank ${r.bank}`,"Look up the dialogue by text entry ID"),
      link("whole","Full file","See the other entries in this file"),
    ];
    return `<div class="ac-chain"><b>Zone header ${r.zone}</b>${nodes.join("")}</div>`;
  }
  if (id===118) return panel("Trace the comparison","apples = 2    Store 2\napples == 2   Compare with 2\ntrue  → first say\nfalse → else");
  if ([119,121,123].includes(id)) {
    const detail = id===119 ? "Sound ID `1351` is the sound you hear when you talk to an NPC. `CURRENT_TEXT_BANK` uses the text file attached to this map."
      : id===121 ? "You can use `ANSWER_YES` in place of 0 and `ANSWER_NO` in place of 1."
      : "The 1 after the item ID is the quantity. The 1 after `==` means there’s room in the bag.";
    return panel("Write these lines",e.change)+`<p class="ac-note">${formatAcademyCopy(detail)}</p>`;
  }
  if ([120,122,124].includes(id)) return panel("Same compiled commands",e.initial+"\n↓\n"+e.change);
  if (id===126) return panel("Overworld · Event flag",`NPC ${b.actor} → ${b.flag}\nNPC ${b.actor+1} → ${b.spare}\n0 = visible · 1 = hidden`);
  if (id===127) return panel("Trainer 5",`Sight → Script 3005 · trainer text\nTalk → entry ${r.entry} · text bank ${r.bank}\nScripted win → Potion + flag ${b.flag}\nLoss → recover and retry`);
  if (id===128) return `<section class="ac-trace"><h3>Trace a path</h3>
    <select class="ow-select" id="ac-path" aria-label="Player input">
      <option value="prize">Yes → Claim prize</option><option value="rules">Yes → Read rules</option>
      <option value="cancel">Yes → Cancel row</option><option value="back">Yes → B</option><option value="no">No</option>
    </select><pre id="ac-route" aria-live="polite"></pre></section>`;
  if (id===129) return panel("Global script 2805",s.globalTarget+"\n0x8000 = 32768 · item ID\n0x8001 = 32769 · quantity\nFirst NPC → 1 Potion\nSecond NPC → 2 Potions");
  if (id===130) return panel("Compare zone headers",
    [r,second].map((room,n)=>`Zone ${room.zone} · overworld ${room.scene.overworldId}\nFile ${room.file} · entry ${room.entry}\nNPC ${n?b.destinationActor:b.actor} · bank ${room.bank} · message ${base+n}\n${s.mapCommands?.[n]}`).join("\n\n")+"\nUse say here. Neither branch needs a zone-specific command.");
  if (id===131) return panel("Ferry checks",`Ticket → ITEM_POTION\nActivation → flag ${b.flag}\nArrival → variable ${b.stage} = 1\nZone ${r.zone} → zone ${second.zone}`);
  if (id===132) return panel("Import checks",s.importChecks?.join("\n")??"");
  return "";
}
