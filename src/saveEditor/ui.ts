/** Small HTML builders shared by the sections. */
import { escapeHtml } from "../ui/dom";

export const h = (value: unknown): string => escapeHtml(String(value ?? ""));

export function options(list: ReadonlyArray<readonly [number | string, string]>, value: number | string): string {
  const hasValue = list.some(([v]) => String(v) === String(value));
  const extra = hasValue ? "" : `<option value="${h(value)}" selected>${h(`Other (${value})`)}</option>`;
  return extra + list.map(([v, label]) => `<option value="${h(v)}"${String(v) === String(value) ? " selected" : ""}>${h(label)}</option>`).join("");
}

export function img(src: string | undefined, alt: string, className: string): string {
  return src ? `<img class="${className}" src="${src}" alt="${h(alt)}">` : `<span class="${className} -missing" role="img" aria-label="${h(alt)}"></span>`;
}

export function num(action: string, value: number, min: number, max: number, label: string, extra = "", arg = ""): string {
  return `<input type="number" data-act="${action}"${arg ? ` data-arg="${h(arg)}"` : ""} min="${min}" max="${max}" value="${value}" aria-label="${h(label)}"${extra}>`;
}

export function check(action: string, checked: boolean, label: string, extra = "", arg = ""): string {
  return `<label class="se-check"><input type="checkbox" data-act="${action}"${arg ? ` data-arg="${h(arg)}"` : ""}${checked ? " checked" : ""}${extra}>${h(label)}</label>`;
}

export function tabs(action: string, list: ReadonlyArray<readonly [string, string]>, current: string, label: string): string {
  return `<div class="ftabs" role="tablist" aria-label="${h(label)}">${list.map(([id, text]) => `<button type="button" class="ftab" role="tab" data-act="${action}" data-arg="${id}" aria-selected="${id === current}">${h(text)}</button>`).join("")}</div>`;
}

export const clampInt = (value: unknown, min: number, max: number): number => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
};

export function download(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(accept: string): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0]);
    input.click();
  });
}
