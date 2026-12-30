const ALLOWED_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "a",
  "strong",
  "em",
  "b",
  "i",
  "code",
  "pre",
  "blockquote",
  "br",
  "hr",
  "img",
  "figure",
  "figcaption",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "span",
  "div",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

const GLOBAL_ATTRS = new Set(["class"]);
const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title", "rel"]),
  img: new Set(["src", "alt", "title", "width", "height", "loading"]),
  td: new Set(["colspan", "rowspan"]),
  th: new Set(["colspan", "rowspan"]),
};

const ALLOWED_CLASSES = new Set(["center", "figure"]);

export function sanitizeHtml(input: string): string {
  const tokens = tokenize(input);
  let out = "";
  const stack: string[] = [];

  for (const token of tokens) {
    if (token.type === "text") {
      out += escapeText(token.value);
      continue;
    }
    if (token.type === "comment") {
      continue;
    }
    const tag = token.tag;
    if (!ALLOWED_TAGS.has(tag)) {
      continue;
    }
    if (token.closing) {
      if (VOID_TAGS.has(tag)) {
        continue;
      }
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) {
        continue;
      }
      while (stack.length > idx) {
        const open = stack.pop()!;
        out += `</${open}>`;
      }
      continue;
    }

    const attrs = sanitizeAttrs(tag, token.attrs);
    if (tag === "a" && !attrs.href) {
      continue;
    }
    if (tag === "img" && !attrs.src) {
      continue;
    }
    const attrStr = Object.entries(attrs)
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join("");
    if (VOID_TAGS.has(tag) || token.selfClosing) {
      out += `<${tag}${attrStr}>`;
    } else {
      out += `<${tag}${attrStr}>`;
      stack.push(tag);
    }
  }

  while (stack.length > 0) {
    out += `</${stack.pop()!}>`;
  }
  return out;
}

type Token =
  | { type: "text"; value: string }
  | { type: "comment" }
  | { type: "tag"; tag: string; closing: boolean; selfClosing: boolean; attrs: Record<string, string> };

function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      tokens.push({ type: "text", value: html.slice(i) });
      break;
    }
    if (lt > i) {
      tokens.push({ type: "text", value: html.slice(i, lt) });
    }
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      tokens.push({ type: "comment" });
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) {
      tokens.push({ type: "text", value: html.slice(lt) });
      break;
    }
    const raw = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!raw || raw.startsWith("!") || raw.startsWith("?")) {
      continue;
    }
    const closing = raw.startsWith("/");
    const body = closing ? raw.slice(1).trim() : raw;
    const selfClosing = body.endsWith("/");
    const cleaned = selfClosing ? body.slice(0, -1).trim() : body;
    const space = cleaned.search(/\s/);
    const tag = (space === -1 ? cleaned : cleaned.slice(0, space)).toLowerCase();
    if (!/^[a-z][a-z0-9]*$/.test(tag)) {
      continue;
    }
    if (
      !closing &&
      (tag === "script" ||
        tag === "style" ||
        tag === "iframe" ||
        tag === "object" ||
        tag === "svg" ||
        tag === "math" ||
        tag === "embed" ||
        tag === "applet" ||
        tag === "template" ||
        tag === "textarea" ||
        tag === "title" ||
        tag === "noscript")
    ) {
      const closeRe = new RegExp(`</${tag}[\\s>]`, "i");
      const match = closeRe.exec(html.slice(i));
      if (!match) {
        i = html.length;
      } else {
        const endGt = html.indexOf(">", i + match.index + tag.length + 2);
        i = endGt === -1 ? html.length : endGt + 1;
      }
      continue;
    }
    const attrSource = space === -1 ? "" : cleaned.slice(space + 1);
    tokens.push({
      type: "tag",
      tag,
      closing,
      selfClosing,
      attrs: parseAttrs(attrSource),
    });
  }
  return tokens;
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const name = match[1]!.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = value;
  }
  return attrs;
}

function sanitizeAttrs(tag: string, attrs: Record<string, string>): Record<string, string> {
  const allowed = new Set([...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith("on") || name === "style" || name.startsWith("xmlns")) {
      continue;
    }
    if (!allowed.has(name)) {
      continue;
    }
    if (name === "class") {
      const classes = value
        .split(/\s+/)
        .map((c) => c.trim())
        .filter((c) => ALLOWED_CLASSES.has(c));
      if (classes.length > 0) {
        out.class = classes.join(" ");
      }
      continue;
    }
    if (name === "href" || name === "src") {
      const safe = sanitizeUrl(value, name === "src");
      if (safe) {
        out[name] = safe;
      }
      continue;
    }
    if (name === "width" || name === "height" || name === "colspan" || name === "rowspan") {
      if (/^\d{1,5}$/.test(value)) {
        out[name] = value;
      }
      continue;
    }
    if (name === "loading") {
      if (value === "lazy" || value === "eager") {
        out[name] = value;
      }
      continue;
    }
    out[name] = value;
  }
  if (tag === "a" && out.href) {
    out.rel = "noopener noreferrer";
  }
  if (tag === "img" && !out.loading) {
    out.loading = "lazy";
  }
  return out;
}

function sanitizeUrl(value: string, image: boolean): string | null {
  // eslint-disable-next-line no-control-regex
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!trimmed) {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("blob:") ||
    lower.startsWith("file:")
  ) {
    return null;
  }
  if (trimmed.startsWith("//")) {
    return null;
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }
  if (/^[a-z0-9.-]+\/[a-z0-9-]+\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return image ? `/media/${trimmed}` : trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function escapeText(value: string): string {
  return value
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
