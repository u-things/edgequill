import { describe, expect, it } from "vitest";
import { api, authHeaders, insertToken, PNG_1X1, SITE } from "./helpers";

describe("upload validation", () => {
  it("accepts a PNG with matching magic bytes", async () => {
    const raw = "cms_dev_upload_ok_ffffffffffffffffffffffffffffffffffffffff";
    await insertToken({ raw, role: "editor" });
    const form = new FormData();
    form.set("site", SITE);
    form.set("slug", "with-image");
    form.set("filename", "cover.png");
    form.set("alt", "Cover");
    form.set("file", new File([PNG_1X1], "cover.png", { type: "image/png" }));
    const res = await api("/v1/media", { method: "POST", headers: authHeaders(raw), body: form });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { key: string; content_type: string; width: number };
    expect(body.key).toBe("timeofmeeting.com/with-image/cover.png");
    expect(body.content_type).toBe("image/png");
    expect(body.width).toBe(1);
  });

  it("rejects files whose magic bytes are not PNG/JPG/WebP", async () => {
    const raw = "cms_dev_upload_bad_gggggggggggggggggggggggggggggggggggggg";
    await insertToken({ raw, role: "editor" });
    const form = new FormData();
    form.set("site", SITE);
    form.set("slug", "with-image");
    form.set("filename", "cover.png");
    form.set("file", new File([new TextEncoder().encode("<svg></svg>")], "cover.png", { type: "image/png" }));
    const res = await api("/v1/media", { method: "POST", headers: authHeaders(raw), body: form });
    expect(res.status).toBe(415);
  });

  it("rejects files over 5 MB", async () => {
    const raw = "cms_dev_upload_big_hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh";
    await insertToken({ raw, role: "editor" });
    const big = new Uint8Array(5 * 1024 * 1024 + 10);
    big.set(PNG_1X1, 0);
    const form = new FormData();
    form.set("site", SITE);
    form.set("slug", "with-image");
    form.set("filename", "cover.png");
    form.set("file", new File([big], "cover.png", { type: "image/png" }));
    const res = await api("/v1/media", { method: "POST", headers: authHeaders(raw), body: form });
    expect(res.status).toBe(413);
  });
});
