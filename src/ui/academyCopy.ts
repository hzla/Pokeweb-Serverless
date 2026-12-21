import { escapeHtml } from "./dom";

// Only support inline code in lesson text. Escape HTML before adding markup.
const inlineCode = /`([^`\r\n]+)`/g;
export const formatAcademyCopy = (source: string) =>
  escapeHtml(source).replace(inlineCode, "<code>$1</code>");
export const plainAcademyCopy = (source: string) => source.replace(inlineCode, "$1");
