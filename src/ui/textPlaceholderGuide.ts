import { escapeHtml as esc } from "./dom";

type Definition = [code: number, title: string, writer?: string];
const definitions: Definition[] = [
  [256, "Trainer name", "word_set_player_name / word_set_rival_name"],
  [257, "Pokémon species", "word_set_poke_species / word_set_party_poke_species"],
  [258, "Individual Pokémon name or nickname", "word_set_party_poke_name"],
  [259, "Pokémon type", "word_set_poke_type_name"],
  [261, "Location", "word_set_place_name"],
  [262, "Ability"],
  [263, "Move", "word_set_move_name"],
  [264, "Nature"],
  [265, "Item", "word_set_item_name"],
  [266, "Bag pocket", "word_set_item_pocket_name"],
  [267, "PC Box"],
  [268, "Traded Pokémon name"],
  [269, "Stat"],
  [270, "Trainer class", "word_set_trainer_class_name"],
  [271, "Hobby", "word_set_hobby_name"],
  [272, "Pass Power in gift messages"],
  [274, "Case name"],
  [275, "Survey response"],
  [284, "Pass Power", "word_set_pass_power_name"],
  [290, "Musical show title"],
  [291, "Musical review"],
  [292, "Country", "word_set_country"],
  [293, "Region"],
  [309, "Medal", "word_set_medal_name"],
  [310, "Medal rank", "word_set_medal_rank"],
  [311, "Join Avenue greeting or phrase"],
  [312, "Join Avenue shop name"],
  [313, "Join Avenue name", "word_set_load_join_avenue_name"],
  [314, "Join Avenue owner title"],
  [315, "Tournament name"],
  [317, "Battle Institute rating"],
  [320, "Funfest Mission"],
  [321, "Join Avenue shop type"],
  [322, "Join Avenue popularity"],
  [323, "Entralink level type"],
  [384, "Month"],
  ...Array.from(
    { length: 8 },
    (_, i): Definition => [
      512 + i,
      "Number · " +
        ["eligible Pokémon", "rank", "train number", "win streak", "price", "price", "visitor count", "sale price"][i] +
        " example",
      "word_set_number",
    ],
  ),
];
const controls: Definition[] = [
  [48388, "Shift right by a pixel offset"],
  [48389, "Set horizontal pixel position"],
  [48640, "Scroll the text"],
  [48641, "Clear the page"],
  [48642, "Timed pause"],
  [65280, "Text color or style · 0 resets"],
];
const escapes: Record<string, string> = { "\\n": "New line", "\\r": "Clear the page", "\\f": "Scroll the text" };
const token = /VAR\(\s*(\d+)(?:\s*,\s*\d+)*\s*\)|\\[nrf]/g;

export function placeholderRows(text: string, query: string) {
  const current = new Map<string, Set<string>>();
  for (const match of text.matchAll(token)) {
    const id = match[1] ?? match[0];
    if (!current.has(id)) current.set(id, new Set());
    current.get(id)!.add(match[0]);
  }
  const rows = new Map<string, { title: string; writer?: string; sample: string }>();
  for (const [id, title, writer] of definitions) rows.set(String(id), { title, writer, sample: "VAR(" + id + ", 0)" });
  for (const [sample, title] of Object.entries(escapes)) rows.set(sample, { title, sample });
  for (const [id, title] of controls) rows.set(String(id), { title, sample: "VAR(" + id + ", …)" });
  for (const [id, samples] of current)
    if (!rows.has(id))
      rows.set(id, {
        sample: [...samples][0],
        title:
          Number(id) >= 256 && Number(id) < 768
            ? "Unverified word slot · keep the original arguments"
            : "Unverified control · keep the original arguments",
      });
  const filter = query.toLowerCase().trim();
  return [...rows]
    .flatMap(([id, row]) => Array.from(current.get(id) ?? [row.sample], sample => ({ ...row, active: current.has(id), sample })))
    .filter((row) => [row.sample, row.title, row.writer].join(" ").toLowerCase().includes(filter))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

export function installPlaceholderGuide(root: HTMLElement, selectedText: () => string) {
  const guide = root.querySelector<HTMLElement>("[data-placeholder-guide]")!;
  const preview = root.querySelector<HTMLElement>("[data-text-preview]")!;
  const tabs = root.querySelectorAll<HTMLButtonElement>("[data-text-tab]");
  guide.innerHTML =
    "<p><code>VAR(257, 0)</code> reads a Pokémon species name from slot 0. The script or game fills the slot before printing. Reuse a slot to repeat a word.</p>" +
    "<details><summary>How slots work</summary><p>Slots start at 0. The first argument of each command picks a slot. This example uses <code>SPECIES_POLIWAG = 60</code> in an imported BW2 script.</p><pre>word_set_player_name 0x00\nword_set_poke_species 0x01, SPECIES_POLIWAG</pre><code>VAR(256, 0) chose VAR(257, 1)!</code><p>For a player named Rosa and species 60 in an unmodified game, this prints “Rosa chose Poliwag!”</p><p>Use the slot the script writes. Changing 257 to 258 alone cannot supply a nickname. The guide shows typical uses from BW2. Keep the original number format (512–519) when editing. Formatting controls use their own arguments.</p></details>" +
    '<input class="md-search" type="search" aria-label="Search placeholder guide" placeholder="Find a code or name"><div data-placeholder-list></div>';
  const input = guide.querySelector("input")!;
  const list = guide.querySelector<HTMLElement>("[data-placeholder-list]")!;
  const refresh = () => {
    if (guide.hidden) return;
    const rows = placeholderRows(selectedText(), input.value);
    list.innerHTML =
      rows
        .map(
          (row) =>
            '<div class="tx-code-row' +
            (row.active ? " is-used" : "") +
            '"><code>' +
            esc(row.sample) +
            "</code>" +
            (row.active ? "<small>In message</small>" : "") +
            "<div>" +
            esc(row.title) +
            "</div>" +
            (row.writer ? "<small>" + esc(row.writer) + "</small>" : "") +
            "</div>",
        )
        .join("") || "<p>No matching codes.</p>";
  };
  input.oninput = refresh;
  for (const tab of tabs)
    tab.onclick = () => {
      guide.hidden = tab.dataset.textTab !== "guide";
      preview.hidden = !guide.hidden;
      for (const other of tabs) other.setAttribute("aria-pressed", String(tab === other));
      refresh();
    };
  return refresh;
}
