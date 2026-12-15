import test from "node:test";
import assert from "node:assert/strict";
import {
  decideLedgerAction,
  makeActionRecord,
  mediaActionRecordSchema,
  type MediaActionRecord,
} from "../../packages/tools/flowxBridge/src/ledger.ts";
import { bridgeConfigSchema, parseBridgeConfig } from "../../packages/tools/flowxBridge/src/config.ts";
import {
  actionLedgerPath,
  normalizeWorkspacePath,
  projectionRegistryPath,
} from "../../packages/tools/flowxBridge/src/paths.ts";

const fingerprint = "a".repeat(64);

function record(status: MediaActionRecord["status"], overrides: Partial<MediaActionRecord> = {}): MediaActionRecord {
  return makeActionRecord({
    actionId: "flowx_run_001_step_a1",
    status,
    attempt: 1,
    fingerprint,
    mediaType: "image",
    workflowId: "comic",
    workflowVersion: "v1",
    runId: "run_001",
    stepId: "step",
    outputDirectory: "flowx/comic",
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
    ...overrides,
  });
}

test("ledger records round-trip through the runtime schema", () => {
  const value = record("completed", {
    artifacts: [{
      provider: "toonflow", path: "flowx/comic/a.png", mimeType: "image/png", mediaType: "image",
    }],
  });
  const parsed = mediaActionRecordSchema.parse(JSON.parse(JSON.stringify(value)));
  assert.equal(parsed.status, "completed");
  assert.equal(parsed.artifacts.length, 1);
});

test("ledger reuses completed actions and rejects conflicts", () => {
  const completed = record("completed");
  assert.equal(decideLedgerAction(completed, fingerprint, false, false).kind, "reuse");
  assert.equal(decideLedgerAction(completed, "b".repeat(64), false, false).kind, "conflict");
});

test("submitted actions are running in-process and unknown after restart", () => {
  const submitted = record("submitted");
  assert.equal(decideLedgerAction(submitted, fingerprint, false, true).kind, "running");
  assert.equal(decideLedgerAction(submitted, fingerprint, false, false).kind, "unknown");
});

test("failed actions retry only when both retryable and allowRetry are true", () => {
  const retryable = record("failed", { error: { code: "MEDIA_PROVIDER_ERROR", message: "5xx", retryable: true } });
  assert.equal(decideLedgerAction(retryable, fingerprint, false, false).kind, "reuse");
  assert.equal(decideLedgerAction(retryable, fingerprint, true, false).kind, "run");
  const fatal = record("failed", { error: { code: "MEDIA_PROVIDER_ERROR", message: "400", retryable: false } });
  assert.equal(decideLedgerAction(fatal, fingerprint, true, false).kind, "reuse");
});

test("unknown never auto-retries", () => {
  const unknown = record("unknown");
  assert.equal(decideLedgerAction(unknown, fingerprint, true, false).kind, "unknown");
});

test("config defaults are stable", () => {
  const config = parseBridgeConfig({});
  assert.equal(config.outputRoot, "flowx");
  assert.equal(config.maxConcurrentMediaJobs, 2);
  assert.equal(config.canvasNodeType, "flowxArtifact");
  assert.equal(bridgeConfigSchema.parse({}).allowVideo, true);
  const empty = parseBridgeConfig({ defaultImageProviderId: "", defaultImageModelId: "" });
  assert.equal(empty.defaultImageProviderId, undefined);
  assert.equal(empty.defaultImageModelId, undefined);
});

test("workspace path normalization rejects unsafe values", () => {
  assert.equal(normalizeWorkspacePath("flowx/comic/a.png"), "flowx/comic/a.png");
  for (const value of ["/tmp/a", "C:/a", "a\\b", "../a", "a/../b", "blob:x", "https://x", ""]) {
    assert.throws(() => normalizeWorkspacePath(value), value);
  }
  assert.equal(actionLedgerPath("flowx_a"), ".flowx/media-actions/flowx_a.json");
  assert.match(projectionRegistryPath("comic/canvas.json"), /^\.flowx\/projection-registry\/.*\.json$/);
});
