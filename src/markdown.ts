import { marked } from "marked";
import { sanitizeHtml } from "./sanitize";

marked.setOptions({
  gfm: true,
  breaks: false,
});

/**
 * Markdown conventions:
 * - ![alt](site/slug/file.png) inline image
 * - ![alt](site/slug/file.png "center") centered image
 * - ![caption](site/slug/file.png "figure") figure with caption
 * - ![caption](site/slug/file.png "figure center") centered figure
 */
export function renderMarkdown(markdown: string): string {
  const withFigures = markdown.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_full, alt: string, src: string, title?: string) => {
      const flags = new Set((title ?? "").toLowerCase().split(/\s+/).filter(Boolean));
      const center = flags.has("center");
      const figure = flags.has("figure") || (title !== undefined && title !== "" && !flags.has("center"));
      const caption = figure ? (flags.has("figure") || flags.has("center") ? alt : title || alt) : "";
      const classAttr = center ? ' class="center"' : "";
      const img = `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${classAttr} loading="lazy">`;
      if (figure) {
        return `<figure${classAttr}><img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" loading="lazy"><figcaption>${escapeText(caption)}</figcaption></figure>`;
      }
      if (center) {
        return `<p class="center">${img}</p>`;
      }
      return img;
    },
  );

  const raw = marked.parse(withFigures, { async: false }) as string;
  return sanitizeHtml(raw);
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}
