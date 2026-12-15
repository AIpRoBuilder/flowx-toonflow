import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  planProjectionSync,
  projectionRegistrySchema,
  setRegistryEntry,
  type ProjectionRegistry,
} from "../../packages/tools/flowxBridge/src/projectionRegistry.ts";
import type { CanvasProjectionManifest } from "../../packages/tools/flowxBridge/src/schemas.ts";
import { canonicalJson } from "../../packages/tools/flowxBridge/src/canonical.ts";

const manifest = JSON.parse(readFileSync(
  new URL("../../examples/comic_production/canvas-projection.example.json", import.meta.url),
  "utf8",
)) as CanvasProjectionManifest;

const emptyRegistry = (): ProjectionRegistry => ({
  schemaVersion: "1.0",
  canvasId: manifest.canvasId ?? "canvas.json",
  updatedAt: "2026-12-09T00:00:00.000Z",
  items: {},
});

test("first sync plans one create per item", async () => {
  const plan = await planProjectionSync(manifest, emptyRegistry(), { markStale: true });
  assert.equal(plan.operations.length, 3);
  assert.ok(plan.operations.every(operation => operation.type === "create"));
  assert.deepEqual(plan.stale, []);
});

test("second sync is unchanged and changed items update", async () => {
  let registry = emptyRegistry();
  for (const [index, item] of manifest.items.entries()) {
    registry = await setRegistryEntry(registry, item, `node-${index}`, true, manifest.workflowId, manifest.runId);
  }
  projectionRegistrySchema.parse(registry);
  let plan = await planProjectionSync(manifest, registry, { markStale: true });
  assert.ok(plan.operations.every(operation => operation.type === "unchanged"));

  const changed: CanvasProjectionManifest = structuredClone(manifest);
  changed.items[0]!.summary = "Updated summary";
  plan = await planProjectionSync(changed, registry, { markStale: true });
  assert.equal(plan.operations[0]!.type, "update");
  assert.equal(plan.operations[1]!.type, "unchanged");
});

test("foreign workflow ids conflict instead of overwriting", async () => {
  let registry = emptyRegistry();
  registry = await setRegistryEntry(registry, manifest.items[0]!, "node-0", true, "other_workflow", manifest.runId);
  const plan = await planProjectionSync(manifest, registry, { markStale: true });
  assert.equal(plan.operations[0]!.type, "conflict");
});

test("items missing from the manifest become stale, not deleted", async () => {
  let registry = emptyRegistry();
  for (const [index, item] of manifest.items.entries()) {
    registry = await setRegistryEntry(registry, item, `node-${index}`, true, manifest.workflowId, manifest.runId);
  }
  const reduced: CanvasProjectionManifest = structuredClone(manifest);
  reduced.items = reduced.items.slice(0, 2);
  reduced.relations = [];
  const plan = await planProjectionSync(reduced, registry, { markStale: true });
  assert.deepEqual(plan.stale.map(item => item.projectionId), ["comic.shot_003_video"]);
});

test("canonical json is key-order independent", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
});
