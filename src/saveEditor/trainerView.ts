/**
 * The trainer: name, IDs, money, badges, play time, the game's options, and the options and C-Gear layout Pokeweb
 * patches keep in the save. A patch's bits are only offered when the ROM (or the user) says the patch is there.
 */
import { BLOCKS } from "../pokeweb/save/document";
import { readQuickActions, writeQuickActions, type QuickActionsRecord } from "../pokeweb/save/cgear";
import { EventWork } from "../pokeweb/save/eventWork";
import { owns } from "../pokeweb/save/profile";
import { BADGES, CONFIG_BITS, Trainer } from "../pokeweb/save/trainer";
import type { SaveEditorApp, SectionView } from "./app";
import { genderIcon } from "./images";
import { check, clampInt, h, img, num, options } from "./ui";

const trainerOf = (app: SaveEditorApp): Trainer => new Trainer(app.doc!);
const qaBlock = (app: SaveEditorApp): number => (app.doc!.family === "BW2" ? BLOCKS.cgear : BLOCKS.metTrainers);

function qaHtml(app: SaveEditorApp): string {
  const profile = app.profile!;
  const record = readQuickActions(app.doc!);
  const owned = owns(profile, "quickActions");
  const status: Record<QuickActionsRecord["kind"], string> = {
    none: "This save has no room for a Quick Actions record.",
    empty: "No layout saved yet. The game saves one the first time you move a button.",
    foreign: "These bytes hold something else, so the editor leaves them alone.",
    bw2: "", bw1: "",
    qap1: "An older Quick Actions layout (QAP1). The editor keeps it as it is.",
  };
  if (record.kind !== "bw2" && record.kind !== "bw1") {
    return `<h2 class="bar">C-Gear Quick Actions</h2><p class="se-hint">${owned || record.kind !== "empty" ? status[record.kind] : "The ROM doesn't have C-Gear Quick Actions."}</p>`;
  }
  const rows = record.entries.map((entry, i) => `<tr><th scope="row">${i + 1}</th><td class="mono">${entry.button === 0xffff ? "None" : entry.button}</td>
    <td>${num("qa-x", entry.x, 0, 255, `Button ${i + 1} x`, owned ? "" : " disabled", String(i))}</td><td>${num("qa-y", entry.y, 0, 255, `Button ${i + 1} y`, owned ? "" : " disabled", String(i))}</td></tr>`).join("");
  return `<h2 class="bar">C-Gear Quick Actions</h2>
    <p class="se-hint">${record.kind === "bw2" ? `Skin ${record.skin}${record.legacyMarker ? " (an older marker, kept)" : ""}. ` : ""}Where each button sits on the C-Gear screen, in pixels. The record's checksum is written again when you change a position.${owned ? "" : " The ROM doesn't show Quick Actions, so the layout is read-only."}</p>
    <table class="se-table se-qa"><thead><tr><th scope="col">Slot</th><th scope="col">Button</th><th scope="col">x</th><th scope="col">y</th></tr></thead><tbody>${rows}</tbody></table>
    ${record.kind === "bw1" ? `<div class="se-form" style="margin-top:12px"><span class="se-lab">Repel</span><div class="v">${check("qa-repel", record.repel, "Quick Actions' Repel option is on", owned ? "" : " disabled")}</div></div>` : ""}`;
}

function render(app: SaveEditorApp): string {
  const t = trainerOf(app);
  const doc = app.doc!;
  const rom = app.rom!;
  const profile = app.profile!;
  const badges = BADGES[doc.family];
  // CONFIG bits: Following (11) and Autorun (13, or 12 in Autorun 1.0) are "off" when set; Quick Actions' Repel (12) is
  // "on" when set. Each checkbox shows the option as the game's Options screen does.
  const patchBits: string[] = [];
  const off = (bit: number, label: string) => check("config-off", !t.configBit(bit), label, "", String(bit));
  if (owns(profile, "following")) patchBits.push(off(CONFIG_BITS.following, "Following Pokémon: your lead Pokémon follows you"));
  if (owns(profile, "autorun")) patchBits.push(off(CONFIG_BITS.autorun, "Autorun: run without holding B"));
  if (owns(profile, "autorunLegacy")) patchBits.push(off(CONFIG_BITS.repel, "Autorun 1.0: run without holding B"));
  const repel = profile.readOnly ? undefined : profile.repel;
  if (repel?.kind === "options") patchBits.push(check("config", t.configBit(repel.bit), "Repel: use another Repel when one runs out", "", String(repel.bit)));
  if (repel?.kind === "flag") patchBits.push(check("repel-flag", new EventWork(doc).flag(repel.flag), `Repel: use another Repel when one runs out (flag ${repel.flag})`, "", String(repel.flag)));
  const badgeHtml = badges.map((name, i) => check("badge", (t.badges & (1 << i)) !== 0, name, "", String(i))).join("");
  return `<div class="se-trainer">
    <section class="se-panel">
      <h2 class="bar">Trainer</h2>
      <div class="se-form">
        <label for="se-tname">Name</label><div class="v"><input id="se-tname" type="text" maxlength="7" data-act="t-name" value="${h(t.name)}" style="flex:0 1 200px"><span class="se-hint">Pokémon you caught keep the name they were caught with.</span></div>
        <span class="se-lab">Appearance</span><div class="v">
          <button type="button" class="btn -sq" data-act="t-gender" data-arg="0" aria-pressed="${!t.female}" aria-label="Boy">${img(genderIcon(rom, false), "Boy", "se-sex")}</button>
          <button type="button" class="btn -sq" data-act="t-gender" data-arg="1" aria-pressed="${t.female}" aria-label="Girl">${img(genderIcon(rom, true), "Girl", "se-sex")}</button></div>
        <label for="se-ttid">ID No.</label><div class="v">${num("t-tid", t.tid, 0, 65535, "ID No.", ' id="se-ttid" style="width:96px"')}</div>
        <label for="se-tsid">Secret ID</label><div class="v">${num("t-sid", t.sid, 0, 65535, "Secret ID", ' id="se-tsid" style="width:96px"')}<span class="se-hint">Changing the IDs changes which of your Pokémon count as yours, and which are shiny.</span></div>
        <label for="se-money">Money</label><div class="v">${num("t-money", t.money, 0, 9999999, "Money", ' id="se-money" style="width:130px"')}<span class="se-hint">Pokédollars, up to 9,999,999</span></div>
        <span class="se-lab">Play time</span><div class="v">
          <label class="se-inline">${num("t-time", t.hours, 0, 999, "Hours", ' style="width:76px"', "h")} h</label>
          <label class="se-inline">${num("t-time", t.minutes, 0, 59, "Minutes", ' style="width:64px"', "m")} min</label>
          <label class="se-inline">${num("t-time", t.seconds, 0, 59, "Seconds", ' style="width:64px"', "s")} s</label></div>
      </div>
      <h2 class="bar">Badges</h2>
      <div class="se-badges">${badgeHtml}</div>
      <div class="se-actions"><button type="button" class="btn -add" data-act="t-badges" data-arg="255">Give all eight</button><button type="button" class="btn -remove" data-act="t-badges" data-arg="0">Take them all</button></div>
      <p class="se-hint">Badges decide which HMs work outside battle and which Pokémon obey. Story events check their own flags, so a badge alone doesn't open a Gym's path.</p>
    </section>
    <section class="se-panel">
      <h2 class="bar">Options</h2>
      <div class="se-form">
        <label for="se-tspeed">Text speed</label><div class="v"><select id="se-tspeed" data-act="t-speed">${options([[0, "Slow"], [1, "Mid"], [2, "Fast"]], t.textSpeed)}</select></div>
        <label for="se-sound">Sound</label><div class="v"><select id="se-sound" data-act="t-sound">${options([[0, "Stereo"], [1, "Mono"]], t.sound)}</select></div>
        <span class="se-lab">Battle</span><div class="v">${check("config", t.configBit(6), "Battle animations off", "", "6")}${check("config", t.configBit(7), "Battle style: Set", "", "7")}</div>
      </div>
      ${patchBits.length ? `<h2 class="bar">Pokeweb options</h2><div class="se-stack">${patchBits.join("")}</div>` : ""}
      ${qaHtml(app)}
    </section>
  </div>`;
}

function editQa(app: SaveEditorApp, label: string, fn: (record: QuickActionsRecord) => void): void {
  app.edit(label, [qaBlock(app)], () => {
    const record = readQuickActions(app.doc!);
    if (record.kind !== "bw2" && record.kind !== "bw1") throw new Error("There's no Quick Actions layout to change.");
    fn(record);
    writeQuickActions(app.doc!, record);
  });
}

function handle(app: SaveEditorApp, action: string, el: HTMLElement): void {
  const value = (el as HTMLInputElement).value;
  const checked = (el as HTMLInputElement).checked;
  const arg = el.dataset.arg ?? "";
  const t = trainerOf(app);
  const trainer = [BLOCKS.trainer];
  switch (action) {
    case "t-name": {
      const name = value.trim();
      if (!name) { app.say("A trainer name needs at least one character.", "warn"); app.render(); return; }
      app.edit(`Trainer name: ${name}`, trainer, () => t.setName(name));
      return;
    }
    case "t-gender": app.edit(arg === "1" ? "Trainer: girl" : "Trainer: boy", trainer, () => { t.female = arg === "1"; }); return;
    case "t-tid": app.edit("ID No.", trainer, () => { t.tid = clampInt(value, 0, 65535); }); return;
    case "t-sid": app.edit("Secret ID", trainer, () => { t.sid = clampInt(value, 0, 65535); }); return;
    case "t-money": app.edit("Money", [BLOCKS.money], () => { t.money = clampInt(value, 0, 9999999); }); return;
    case "t-time": app.edit("Play time", trainer, () => {
      const v = clampInt(value, 0, arg === "h" ? 999 : 59);
      t.setPlayTime(arg === "h" ? v : t.hours, arg === "m" ? v : t.minutes, arg === "s" ? v : t.seconds);
    }); return;
    case "badge": app.edit("Badges", [BLOCKS.money], () => { t.badges = checked ? t.badges | (1 << Number(arg)) : t.badges & ~(1 << Number(arg)); }); return;
    case "t-badges": app.edit(arg === "0" ? "Took every badge" : "Gave every badge", [BLOCKS.money], () => { t.badges = Number(arg); }); return;
    case "t-speed": app.edit("Text speed", trainer, () => { t.textSpeed = Number(value); }); return;
    case "t-sound": app.edit("Sound", trainer, () => { t.sound = Number(value); }); return;
    case "config": app.edit("Options", trainer, () => t.setConfigBit(Number(arg), checked)); return;
    case "config-off": app.edit("Options", trainer, () => t.setConfigBit(Number(arg), !checked)); return;
    case "repel-flag": app.edit("Repel option", [BLOCKS.eventWork], () => new EventWork(app.doc!).setFlag(Number(arg), checked)); return;
    case "qa-x": case "qa-y": editQa(app, "Quick Actions layout", (record) => {
      if (record.kind !== "bw2" && record.kind !== "bw1") return;
      record.entries[Number(arg)][action === "qa-x" ? "x" : "y"] = clampInt(value, 0, 255);
    }); return;
    case "qa-repel": editQa(app, "Quick Actions' Repel", (record) => { if (record.kind === "bw1") record.repel = checked; }); return;
    default:
  }
}

export const trainerView: SectionView = { render, handle };
