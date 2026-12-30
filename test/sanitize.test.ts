import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/markdown";
import { sanitizeHtml } from "../src/sanitize";

describe("markdown sanitization", () => {
  it("strips script tags and event handlers", () => {
    const html = renderMarkdown('Hello <script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(html.toLowerCase()).not.toContain("<script");
    expect(html.toLowerCase()).not.toContain("onerror");
    expect(html.toLowerCase()).not.toContain("<script");
  });

  it("drops javascript: links", () => {
    const html = sanitizeHtml('<a href="javascript:alert(1)">x</a>');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<a ");
  });

  it("renders centered figures from markdown", () => {
    const html = renderMarkdown('![A table](timeofmeeting.com/post/cover.png "figure center")');
    expect(html).toContain("<figure");
    expect(html).toContain("center");
    expect(html).toContain("<figcaption>");
    expect(html).toContain("/media/timeofmeeting.com/post/cover.png");
  });
});
