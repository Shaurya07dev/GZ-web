import assert from "node:assert/strict";
import { fitWithin, MAX_BYTES, MAX_SIDE, needsCompression } from "./compress.ts";

assert.deepEqual(fitWithin(4000, 3000, MAX_SIDE.artwork), { width: 2560, height: 1920 });
assert.deepEqual(fitWithin(3000, 4000, MAX_SIDE.avatar), { width: 768, height: 1024 });
assert.deepEqual(fitWithin(800, 600, MAX_SIDE.artwork), { width: 800, height: 600 }); // never upscales
assert.deepEqual(fitWithin(10000, 1, MAX_SIDE.avatar), { width: 1024, height: 1 }); // no zero-height canvas

assert.equal(needsCompression(2560, 1920, MAX_BYTES.artwork, "artwork"), false); // already fine: untouched
assert.equal(needsCompression(2561, 1920, 100_000, "artwork"), true); // too many pixels
assert.equal(needsCompression(1920, 2560, MAX_BYTES.artwork + 1, "artwork"), true); // too many bytes
assert.equal(needsCompression(1024, 1024, MAX_BYTES.avatar, "avatar"), false);
assert.equal(needsCompression(1025, 500, 100_000, "avatar"), true);
assert.equal(needsCompression(800, 800, MAX_BYTES.avatar + 1, "avatar"), true);
console.log("image compression: ok");
