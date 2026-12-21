import {
  LESSON_TOPICS,
  lessonMatches,
  lessonTopicLabel,
  lessonTopics,
  type LessonTopicId,
} from "../pokeweb/academyTopics";
import { lessonNumber, scriptLessons, units } from "../pokeweb/scriptLessons";
import { formatAcademyCopy } from "./academyCopy";
import { escapeHtml as esc } from "./dom";

/**
 * Learn Scripting's table of contents: a search box, topic filters, and the units with their lessons as Bag-list rows.
 * The All lessons page shows it, and so does the lesson picker in a lesson. Both share one search for the visit, so
 * reopening the list keeps what was typed.
 */
const filter: { query: string; topics: Set<LessonTopicId> } = {
  query: "",
  topics: new Set(),
};

export type LessonTocOptions = {
  /** The lesson to mark as current; its unit starts open. */
  current: number;
  completed: ReadonlySet<number>;
  onOpen: (lessonId: number) => void;
  /** Put the cursor in the search box (the lesson picker does; the page doesn't, so it can scroll from the top). */
  focusSearch?: boolean;
};

export function renderLessonToc(
  host: HTMLElement,
  options: LessonTocOptions,
): void {
  const { current, completed } = options;
  const currentUnit =
    scriptLessons.find((lesson) => lesson.id === current)?.unit ?? 0;
  host.innerHTML = `<div class="ac-toc">
    <div class="ac-toc-tools">
      <input type="search" class="ac-toc-search" placeholder="Search lessons by name, number or command" aria-label="Search lessons" autocomplete="off" spellcheck="false" value="${esc(filter.query)}">
      <div class="ac-toc-topics" role="group" aria-label="Topics">${LESSON_TOPICS.map(
        (topic) =>
          `<button type="button" class="btn sm -default" data-topic="${topic.id}" aria-pressed="${filter.topics.has(topic.id)}">${esc(topic.label)}</button>`,
      ).join("")}</div>
      <p class="ac-toc-summary" aria-live="polite"></p>
    </div>
    <div class="ac-toc-list"></div>
  </div>`;
  const search = host.querySelector<HTMLInputElement>(".ac-toc-search")!;
  const list = host.querySelector<HTMLElement>(".ac-toc-list")!;
  const summary = host.querySelector<HTMLElement>(".ac-toc-summary")!;

  const row = (id: number, title: string) =>
    `<button type="button" class="ac-lesson${id === current ? " is-current" : ""}${completed.has(id) ? " is-done" : ""}" data-lesson="${id}"${id === current ? ' aria-current="true"' : ""}>
      <b>${lessonNumber(id)}</b><span class="ac-lesson-title">${formatAcademyCopy(title)}</span><span class="ac-lesson-topics">${lessonTopics(id).map(lessonTopicLabel).map(esc).join(" · ")}</span>${completed.has(id) ? "<em>Done</em>" : ""}
    </button>`;

  function draw() {
    const filtering = filter.query.trim() !== "" || filter.topics.size > 0;
    host.querySelector(".ac-toc")?.classList.toggle("is-filtering", filtering);
    let shown = 0;
    const html = units
      .map((name, unit) => {
        const all = scriptLessons.filter((lesson) => lesson.unit === unit);
        const matches = all.filter((lesson) =>
          lessonMatches(lesson, filter.query, filter.topics),
        );
        shown += matches.length;
        if (!matches.length) return "";
        const done = all.filter((lesson) => completed.has(lesson.id)).length;
        // While filtering, every unit with a match is open; otherwise only the current lesson's unit.
        const open = filtering || unit === currentUnit;
        return `<details class="ac-unit" ${open ? "open" : ""}><summary><b>${unit}</b>${esc(name)}<span class="ac-spacer"></span><span class="ac-unit-count">${
          filtering
            ? `${matches.length} of ${all.length}`
            : `${done} / ${all.length} done`
        }</span></summary><div class="ac-lessons">${matches.map((lesson) => row(lesson.id, lesson.title)).join("")}</div></details>`;
      })
      .join("");
    list.innerHTML =
      html ||
      `<div class="ac-toc-empty"><p>No lessons match${filter.query.trim() ? ` “${esc(filter.query.trim())}”` : ""}${filter.topics.size ? " with those topics" : ""}.</p><button type="button" class="btn sm -default" data-toc-clear>Clear search</button></div>`;
    summary.textContent = filtering
      ? `${shown} of ${scriptLessons.length} lessons`
      : `${scriptLessons.length} lessons in ${units.length} units`;
  }

  search.addEventListener("input", () => {
    filter.query = search.value;
    draw();
  });
  // Enter opens the first match; Down moves into the list.
  search.addEventListener("keydown", (event) => {
    const first = list.querySelector<HTMLButtonElement>(".ac-lesson");
    if (event.key === "Enter" && first) {
      event.preventDefault();
      options.onOpen(Number(first.dataset.lesson));
    } else if (event.key === "ArrowDown" && first) {
      event.preventDefault();
      first.focus();
    }
  });
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [
      ...list.querySelectorAll<HTMLButtonElement>("details[open] .ac-lesson"),
    ];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && at === 0) search.focus();
    else
      rows[
        Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1))
      ]?.focus();
  });
  host.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const topic = target.closest<HTMLButtonElement>("[data-topic]");
    const lesson = target.closest<HTMLButtonElement>("[data-lesson]");
    if (topic) {
      const id = topic.dataset.topic as LessonTopicId;
      if (filter.topics.has(id)) filter.topics.delete(id);
      else filter.topics.add(id);
      topic.setAttribute("aria-pressed", String(filter.topics.has(id)));
      draw();
    } else if (lesson) options.onOpen(Number(lesson.dataset.lesson));
    else if (target.closest("[data-toc-clear]")) {
      filter.query = "";
      filter.topics.clear();
      search.value = "";
      host
        .querySelectorAll("[data-topic]")
        .forEach((button) => button.setAttribute("aria-pressed", "false"));
      draw();
      search.focus();
    }
  });

  draw();
  if (options.focusSearch) search.focus();
  // Bring the current lesson into view inside the list (not the page) when the list opens.
  const here = list.querySelector<HTMLElement>(".ac-lesson.is-current");
  const scroller = host.closest<HTMLElement>(".ac-toc-scroll");
  if (here && scroller && !filter.query && !filter.topics.size) {
    const offset =
      here.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    if (offset > scroller.clientHeight - 60)
      scroller.scrollTop += offset - scroller.clientHeight / 3;
  }
}
