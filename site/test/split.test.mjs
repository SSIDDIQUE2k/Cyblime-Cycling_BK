import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "cy-split-"));
process.env.DATA_DIR = dir;
await writeFile(join(dir, "posts.json"), JSON.stringify([
  { id: "art", title: "An article", date: "2026-12-28", link: "https://example.com/a", created: "2026-12-28T12:00:00.000Z" },
  { id: "vid", title: "A video", date: "2026-12-29", youtube: "abcdefghijk", created: "2026-12-29T12:00:00.000Z" },
]));
const { renderHome } = await import("../pages.mjs");

test("videos and articles are listed in separate sections", async () => {
  const html = await renderHome("http://x");
  const stories = html.match(/id="story-list">([\s\S]*?)<\/ul>/)[1];
  const videos = html.match(/id="video-list">([\s\S]*?)<\/ul>/)[1];
  assert.match(stories, /An article/);
  assert.doesNotMatch(stories, /A video/);
  assert.match(videos, /A video/);
  assert.doesNotMatch(videos, /An article/);
});
