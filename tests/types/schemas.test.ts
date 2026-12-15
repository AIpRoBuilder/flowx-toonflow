import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  artifactRefSchema,
  canvasProjectionSchema,
  generateMediaInputSchema,
  mediaActionSchema,
  processMediaInputSchema,
} from "../../packages/tools/flowxBridge/src/schemas.ts";

const example = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../examples/comic_production/${name}`, import.meta.url), "utf8"));

test("media action example parses and applies defaults", () => {
  const parsed = mediaActionSchema.parse(example("media-action.example.json"));
  assert.equal(parsed.actionId, "flowx_run_001_generate_character_refs_a1");
  assert.deepEqual(parsed.references, []);
  assert.equal(parsed.allowRetry, false);
});

test("generate tool input omits mediaType and rejects unknown fields", () => {
  const action = example("media-action.example.json");
  const { mediaType: _mediaType, ...input } = action;
  assert.doesNotThrow(() => generateMediaInputSchema.parse(input));
  assert.throws(() => generateMediaInputSchema.parse({ ...input, surprise: true }));
});

test("media action rejects absolute and traversal paths", () => {
  const action = example("media-action.example.json");
  assert.throws(() => mediaActionSchema.parse({ ...action, outputDirectory: "/tmp/x" }));
  assert.throws(() => mediaActionSchema.parse({ ...action, outputDirectory: "flowx/../x" }));
  assert.throws(() => mediaActionSchema.parse({ ...action, outputDirectory: "blob:https://x" }));
});

test("media action validates media-specific fields", () => {
  const image = example("media-action.example.json");
  assert.throws(() => mediaActionSchema.parse({ ...image, duration: 5 }));
  const video = { ...image, mediaType: "video", duration: 5, firstFrame: image.references[0] ?? undefined };
  assert.doesNotThrow(() => mediaActionSchema.parse(video));
  assert.throws(() => mediaActionSchema.parse({
    ...image,
    mediaType: "video",
    firstFrame: { provider: "toonflow", path: "flowx/a.mp4", mimeType: "video/mp4", mediaType: "video" },
  }));
});

test("artifact ref schema validates shape; MIME consistency is checked at file boundaries", () => {
  assert.doesNotThrow(() => artifactRefSchema.parse({
    provider: "toonflow", path: "flowx/a.png", mimeType: "image/png", mediaType: "image",
  }));
  // The Zod schema validates shape; MIME consistency is enforced by fileArtifact/validateToonflowReference.
  assert.doesNotThrow(() => artifactRefSchema.parse({
    provider: "toonflow", path: "flowx/a.mp4", mimeType: "video/mp4", mediaType: "audio",
  }));
});

test("canvas projection example parses", () => {
  const parsed = canvasProjectionSchema.parse(example("canvas-projection.example.json"));
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.relations?.length, 2);
});

test("canvas projection rejects duplicate ids and missing relation targets", () => {
  const manifest = example("canvas-projection.example.json");
  const duplicate = structuredClone(manifest);
  duplicate.items[1].projectionId = duplicate.items[0].projectionId;
  assert.throws(() => canvasProjectionSchema.parse(duplicate));
  const missing = structuredClone(manifest);
  missing.relations[0].targetProjectionId = "comic.missing";
  assert.throws(() => canvasProjectionSchema.parse(missing));
});

test("tool schemas can be converted to draft-07 JSON Schema", () => {
  for (const schema of [generateMediaInputSchema, processMediaInputSchema, canvasProjectionSchema]) {
    const json = z.toJSONSchema(schema, { io: "input", target: "draft-07" });
    assert.equal(typeof json, "object");
    assert.ok(json !== null);
  }
});
