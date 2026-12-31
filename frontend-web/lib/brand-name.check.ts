// Client, 23 Dec 2026: the brand is written "GalleryZone" in portal headers,
// never "GZ" or "GZ GalleryZone".
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const root = new URL("..", import.meta.url);
const files = ["app", "components", "features"].flatMap((dir) =>
  readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: "utf8" })
    .filter((name) => /(shell|header|brand|topbar|footer)[^/\\]*\.tsx$/.test(name))
    .map((name) => `${dir}/${name}`),
);
assert.ok(files.length > 4, "found the portal shells");

for (const file of files) {
  const source = readFileSync(new URL(file, root), "utf8");
  assert.doesNotMatch(source, /\bGZ\s+Gallery|>\s*GZ\s*<|["']GZ["']/i, `${file} shows "GZ" instead of "GalleryZone"`);
}
console.log(`brand name: ${files.length} header files OK`);
