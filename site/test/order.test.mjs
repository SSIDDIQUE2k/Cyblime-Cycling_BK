import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "cy-order-"));
process.env.DATA_DIR = dir;
await writeFile(join(dir, "posts.json"), JSON.stringify([
  { id: "event", title: "Future event", date: "2027-04-18", updated: "2026-12-27T10:00:00.000Z" },
  { id: "first", title: "Same day, added first", date: "2026-12-29", created: "2026-12-29T14:00:00.000Z" },
  { id: "second", title: "Same day, added second", date: "2026-12-29", created: "2026-12-29T20:05:00.000Z" },
]));
const { publishedPosts } = await import("../posts.mjs");
const { cardHtml, postedAt } = await import("../pages.mjs");

test("the most recently added post comes first, whatever date it carries", async () => {
  assert.deepEqual((await publishedPosts()).map((p) => p.id), ["second", "first", "event"]);
});

test("cards show when the post was added, in New York time", async () => {
  assert.equal(postedAt("2026-12-29T20:05:00.000Z"), "December 29, 2026 at 3:05 PM");
  const [newest, , event] = await publishedPosts();
  assert.match(cardHtml(newest, 0), /Posted December 29, 2026 at 3:05 PM/);
  assert.match(cardHtml(event, 2), /April 18, 2027 · Posted December 27, 2026/);
});
