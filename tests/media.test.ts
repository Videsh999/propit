import assert from "node:assert/strict";
import { test } from "node:test";
import { detectMediaMime, MEDIA_MAX_BYTES, safeOriginalFilename } from "../src/lib/media/validation";

test("media signature checks accept supported file headers and reject extensions without matching bytes", () => {
  assert.equal(detectMediaMime(Uint8Array.from([0xff, 0xd8, 0xff, 0x00])), "image/jpeg");
  assert.equal(detectMediaMime(Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])), "image/png");
  assert.equal(detectMediaMime(new TextEncoder().encode("RIFFxxxxWEBP")), "image/webp");
  assert.equal(detectMediaMime(new TextEncoder().encode("%PDF-1.7")), "application/pdf");
  assert.equal(detectMediaMime(new TextEncoder().encode("0000ftypisom")), "video/mp4");
  assert.equal(detectMediaMime(new TextEncoder().encode("MZ executable")), null);
  assert.equal(detectMediaMime(new TextEncoder().encode("file.jpg")), null);
  assert.equal(MEDIA_MAX_BYTES, 20 * 1024 * 1024);
});

test("original filenames cannot escape an authorized storage object path", () => {
  assert.equal(safeOriginalFilename("../Tower/Apt\u0000.jpg"), ".._Tower_Apt_.jpg");
  assert.equal(safeOriginalFilename("   "), "upload");
  assert.ok(safeOriginalFilename("x".repeat(400)).length <= 255);
});
