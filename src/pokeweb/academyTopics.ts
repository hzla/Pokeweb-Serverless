import { lessonNumber, scriptLessons, units, type ScriptLesson } from "./scriptLessons";

/**
 * Topics for Learn Scripting's lesson list. A lesson gets a topic when its title or task matches the topic's pattern, so
 * new lessons are tagged without editing this file; its unit can add one (UNIT_TOPICS), and LESSON_TOPIC_OVERRIDES adds
 * or removes topics where the words mislead.
 */
export const LESSON_TOPICS = [
  {
    id: "npcs",
    label: "NPCs",
    pattern: /\bnpcs?\b|character|actor|sprite|guard|speaker|populate/,
  },
  {
    id: "text",
    label: "Text",
    pattern:
      /\btexts?\b|message|dialogue|conversation|\bsign\b|placeholder|nickname|greeting|\bsay\b|\bline\b|page break/,
  },
  {
    id: "items",
    label: "Items",
    pattern:
      /\bitems?\b|potion|poké ball|pickup|reward|antidote|\bstone\b|\bbag\b|give_item|trade an item/,
  },
  {
    id: "flags",
    label: "Flags and stages",
    pattern:
      /\bflags?\b|set_flag|\bstages?\b|progress|saved|temporary|badge|remember|once\b|quest/,
  },
  {
    id: "choices",
    label: "Choices",
    pattern:
      /choice|yes\/no|\bmenu\b|question|branch|decline|accept|random|\brolls?\b/,
  },
  {
    id: "warps",
    label: "Warps and triggers",
    pattern:
      /\bwarps?\b|\bdoors?\b|trigger|\brooms?\b|\bzone\b|map entry|map header|zone header|level script|\bentry event|ferry|path/,
  },
  {
    id: "battles",
    label: "Battles",
    pattern:
      /trainer|battle|rematch|\bgym\b|\bsight\b|doubles|\bboss\b|gauntlet|guardian|victory/,
  },
  {
    id: "pokemon",
    label: "Pokémon",
    pattern:
      /pokémon|\beggs?\b|species|starter|legendary|encounter|\bparty\b|\bheal|\bform\b|\bivs?\b|\bgifts?\b/,
  },
  {
    id: "cutscenes",
    label: "Cutscenes",
    pattern:
      /\bmove (a|the)\b|movement|camera|mood|\bscenes?\b|cutscene|walk|coordinate|direct 2|story/,
  },
  {
    id: "reading",
    label: "Reading scripts",
    pattern:
      /\btrace\b|work backwards|follow the zone header|callers|local or global|read a |inspect/,
  },
  { id: "fixes", label: "Fix this script", pattern: /^fix this script/ },
  { id: "challenges", label: "Challenges", pattern: /^challenge\b|^project\b/ },
] as const;

export type LessonTopicId = (typeof LESSON_TOPICS)[number]["id"];

/** The topic every lesson in a unit covers, by unit name. Units not listed are tagged from their lessons' words only. */
const UNIT_TOPICS: Record<string, string[]> = {
  "Scripting fundamentals": ["reading"],
  "Your first NPC": ["npcs"],
  "Items and rewards": ["items"],
  "Warps and triggers": ["warps"],
  "Gifts and services": ["pokemon"],
  "Trainers and encounters": ["battles"],
  "Movement and cutscenes": ["cutscenes"],
  "Troubleshooting scripts": ["reading"],
  "Flags and progression": ["flags"],
  "Advanced trainer battles": ["battles"],
  "Dynamic dialogue": ["text"],
  "Level scripts": ["warps", "flags"],
  "Editing story events": ["flags"],
  "Custom gifts": ["pokemon"],
  "Partner events": ["battles"],
};

/** Corrections where the words pick the wrong topic: `+id` adds a topic, `-id` removes it. */
const LESSON_TOPIC_OVERRIDES: Record<number, string[]> = {
  4: ["+cutscenes"],
  6: ["-warps", "+challenges"],
  9: ["-cutscenes"],
  10: ["-pokemon"],
  12: ["+flags"],
  13: ["+challenges", "-pokemon"],
  19: ["-warps"],
  24: ["-text"],
  27: ["+cutscenes"],
  34: ["+choices"],
  51: ["+reading"], 52: ["+reading"], 53: ["+reading"], 54: ["+reading"],
  55: ["+reading", "+items"], 56: ["+reading"],
  77: ["-pokemon"],
  78: ["-pokemon"],
  81: ["-items"],
  82: ["-items"],
  89: ["-items"],
  98: ["-text"],
  106: ["+warps", "+cutscenes", "-pokemon"],
  110: ["+pokemon"],
  112: ["+pokemon"],
  21: ["+challenges"],
  28: ["+challenges"],
  35: ["+challenges"],
  42: ["+challenges"],
  48: ["+challenges"],
  50: ["+challenges"],
  75: ["+challenges"],
  84: ["+challenges"],
  92: ["+challenges"],
  100: ["+challenges"],
  116: ["+challenges"],
  125: ["+npcs","+text"], 126: ["+npcs","+items","+flags","+fixes"],
  127: ["+battles","+fixes"], 128: ["+choices","+fixes"],
  129: ["+reading","+items"], 130: ["+warps","+cutscenes"],
  133: ["+challenges", "+npcs", "+pokemon", "+battles", "+flags"],
  131: ["+flags","+warps"], 132: ["+reading","+fixes"],
};

const words = (lesson: ScriptLesson) =>
  `${lesson.title} ${lesson.task}`.toLowerCase();

const topicsById = new Map<number, LessonTopicId[]>(
  scriptLessons.map((lesson) => {
    const text = words(lesson);
    const topics = new Set<string>(
      LESSON_TOPICS.filter((topic) => topic.pattern.test(text)).map(
        (topic) => topic.id,
      ),
    );
    for (const topic of UNIT_TOPICS[units[lesson.unit] ?? ""] ?? [])
      topics.add(topic);
    for (const change of LESSON_TOPIC_OVERRIDES[lesson.id] ?? []) {
      if (change.startsWith("+")) topics.add(change.slice(1));
      else topics.delete(change.slice(1));
    }
    return [
      lesson.id,
      LESSON_TOPICS.map((topic) => topic.id).filter((id) => topics.has(id)),
    ];
  }),
);

/** The lesson's topics, in LESSON_TOPICS order. */
export function lessonTopics(lessonId: number): readonly LessonTopicId[] {
  return topicsById.get(lessonId) ?? [];
}

export function lessonTopicLabel(id: LessonTopicId): string {
  return LESSON_TOPICS.find((topic) => topic.id === id)?.label ?? id;
}

/** Lower case, accents folded (so "pokemon" finds "Pokémon"). */
export const foldSearchText = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const searchTextById = new Map<number, string>(
  scriptLessons.map((lesson) => [
    lesson.id,
    foldSearchText(
      [
        lessonNumber(lesson.id),
        lesson.title,
        lesson.concept,
        lesson.setup,
        lesson.task,
        lesson.challenge,
        units[lesson.unit] ?? "",
        ...lessonTopics(lesson.id).map(lessonTopicLabel),
      ].join(" ").replace(/\{\w+\}/g, "").replaceAll("`", ""),
    ),
  ]),
);

/**
 * Whether a lesson matches a search: every word of the query must appear in its number, title, explanation, task,
 * unit or topics, and it must carry every chosen topic. A query that is just a number finds that lesson.
 */
export function lessonMatches(
  lesson: ScriptLesson,
  query: string,
  topics: ReadonlySet<LessonTopicId>,
): boolean {
  const own = lessonTopics(lesson.id);
  for (const topic of topics) if (!own.includes(topic)) return false;
  // Accept familiar alternatives while the lessons use one name per concept.
  const terms = foldSearchText(query)
    .replace(/\b(?:character|actor|speaker)s?\b/g, "npc")
    .replace(/\bvisibility flag/g, "spawn flag")
    .replace(/\bmap header/g, "zone header")
    .replace(/\bactivation file/g, "level script")
    .replace(/\b(?:shared|global) routine/g, "global script")
    .replace(/\bstationary encounter/g, "static encounter")
    .split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  if (terms.length === 1 && /^(?:0\.)?\d+$/.test(terms[0]))
    return lessonNumber(lesson.id) === terms[0];
  const text = searchTextById.get(lesson.id) ?? "";
  return terms.every((term) => text.includes(term));
}
