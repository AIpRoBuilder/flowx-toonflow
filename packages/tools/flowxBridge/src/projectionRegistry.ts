import { z } from "zod";
import type { ToolFiles } from "@toonflow/tools-scaffold/runtime";
import { canonicalJson, nowIso, sha256Hex } from "./canonical.ts";
import { projectionKindSchema, type CanvasProjectionManifest, type ProjectionItem } from "./schemas.ts";
import { projectionRegistryPath } from "./paths.ts";
import { BridgeError } from "./errors.ts";

export const projectionRegistryEntrySchema = z.strictObject({
  nodeId: z.string().min(1).max(256),
  nodeType: z.string().min(1).max(96).optional(),
  workflowId: z.string().min(1).max(200),
  kind: projectionKindSchema,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  lastRunId: z.string().min(1).max(200),
  label: z.string().min(1).max(200).optional(),
  synced: z.boolean(),
  stale: z.boolean().optional(),
  updatedAt: z.string().min(1),
});

export const projectionRegistrySchema = z.strictObject({
  schemaVersion: z.literal("1.0"),
  canvasId: z.string().min(1).max(4096),
  updatedAt: z.string().min(1),
  items: z.record(z.string(), projectionRegistryEntrySchema),
});

export type ProjectionRegistry = z.infer<typeof projectionRegistrySchema>;
export type ProjectionRegistryEntry = z.infer<typeof projectionRegistryEntrySchema>;

export type ProjectionPlanOperation =
  | { type: "create"; item: ProjectionItem }
  | { type: "update"; item: ProjectionItem; existing: ProjectionRegistryEntry }
  | { type: "unchanged"; item: ProjectionItem; existing: ProjectionRegistryEntry }
  | { type: "conflict"; item: ProjectionItem; existing: ProjectionRegistryEntry };

export interface ProjectionPlan {
  operations: ProjectionPlanOperation[];
  stale: Array<{ projectionId: string; entry: ProjectionRegistryEntry }>;
}

function emptyRegistry(canvasId: string): ProjectionRegistry {
  return { schemaVersion: "1.0", canvasId, updatedAt: nowIso(), items: {} };
}

export async function readProjectionRegistry(files: ToolFiles, canvasId: string): Promise<ProjectionRegistry> {
  const path = projectionRegistryPath(canvasId);
  try {
    await files.access(path);
  } catch (error) {
    if (isNotFound(error)) return emptyRegistry(canvasId);
    throw error;
  }
  try {
    const parsed = JSON.parse((await files.readFile(path)).toString("utf8"));
    const result = projectionRegistrySchema.safeParse(parsed);
    if (!result.success) {
      throw new BridgeError("PROJECTION_CONFLICT", `Projection registry ${path} is corrupt`, {
        details: { path, issues: result.error.issues.map(issue => issue.message) },
      });
    }
    if (result.data.canvasId !== canvasId) {
      throw new BridgeError("PROJECTION_CONFLICT", `Projection registry belongs to ${result.data.canvasId}, not ${canvasId}`, {
        details: { path, expectedCanvasId: canvasId, actualCanvasId: result.data.canvasId },
      });
    }
    return result.data;
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError("PROJECTION_CONFLICT", `Cannot read projection registry ${path}`, { cause: error });
  }
}

export async function writeProjectionRegistry(files: ToolFiles, registry: ProjectionRegistry): Promise<string> {
  const path = projectionRegistryPath(registry.canvasId);
  await files.mkdir(".flowx/projection-registry", true);
  await files.writeFile(path, `${JSON.stringify({ ...registry, updatedAt: nowIso() }, null, 2)}\n`);
  return path;
}

export async function projectionFingerprint(item: ProjectionItem): Promise<string> {
  return sha256Hex(canonicalJson(item));
}

export async function planProjectionSync(
  manifest: CanvasProjectionManifest,
  registry: ProjectionRegistry,
  options: { markStale: boolean },
): Promise<ProjectionPlan> {
  const operations: ProjectionPlanOperation[] = [];
  const seen = new Set<string>();
  for (const item of manifest.items) {
    seen.add(item.projectionId);
    const existing = registry.items[item.projectionId];
    if (existing && existing.workflowId !== manifest.workflowId) {
      operations.push({ type: "conflict", item, existing });
      continue;
    }
    if (!existing) {
      operations.push({ type: "create", item });
      continue;
    }
    const fingerprint = await projectionFingerprint(item);
    if (existing.synced && existing.fingerprint === fingerprint && !existing.stale) {
      operations.push({ type: "unchanged", item, existing });
    } else {
      operations.push({ type: "update", item, existing });
    }
  }
  const stale = options.markStale
    ? Object.entries(registry.items)
        .filter(([projectionId, entry]) =>
          !seen.has(projectionId) && entry.workflowId === manifest.workflowId && !entry.stale)
        .map(([projectionId, entry]) => ({ projectionId, entry }))
    : [];
  return { operations, stale };
}

export async function setRegistryEntry(
  registry: ProjectionRegistry,
  item: ProjectionItem,
  nodeId: string,
  synced: boolean,
  workflowId: string,
  runId: string,
  nodeType?: string,
): Promise<ProjectionRegistry> {
  const fingerprint = await projectionFingerprint(item);
  return {
    ...registry,
    updatedAt: nowIso(),
    items: {
      ...registry.items,
      [item.projectionId]: {
        nodeId,
        ...(nodeType ? { nodeType } : {}),
        workflowId,
        kind: item.kind,
        fingerprint,
        lastRunId: runId,
        label: item.label,
        synced,
        stale: false,
        updatedAt: nowIso(),
      },
    },
  };
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error
    && (error as { code?: unknown }).code === "ENOENT";
}
