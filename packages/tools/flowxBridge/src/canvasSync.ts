import type { ToolContext, ToolDefinition } from "@toonflow/tools-scaffold/runtime";
import type { BridgeConfig } from "./config.ts";
import { BridgeError, asBridgeError } from "./errors.ts";
import { fileArtifact } from "./artifacts.ts";
import { extensionForMime, inlineArtifactPath, projectionRegistryPath } from "./paths.ts";
import {
  syncCanvasInputSchema,
  type CanvasProjectionManifest,
  type ProjectionItem,
} from "./schemas.ts";
import { createBridgeTool } from "./tooling.ts";
import {
  planProjectionSync,
  readProjectionRegistry,
  setRegistryEntry,
  writeProjectionRegistry,
  type ProjectionRegistry,
} from "./projectionRegistry.ts";

interface CanvasCallResult {
  [key: string]: unknown;
}

async function callCanvas(
  context: ToolContext,
  canvasId: string | undefined,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<CanvasCallResult> {
  const canvas = context.canvas;
  if (!canvas) throw new BridgeError("CANVAS_NOT_AVAILABLE", "No canvas context is attached to this turn");
  const result = await canvas.call({ name, args: { ...args, ...(canvasId ? { canvasId } : {}) } }, signal);
  return (result ?? {}) as CanvasCallResult;
}

async function availableNodeTypes(
  context: ToolContext,
  canvasId: string | undefined,
  signal?: AbortSignal,
): Promise<Array<{ type: string; label: string }>> {
  const types: Array<{ type: string; label: string }> = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const result = await callCanvas(context, canvasId, "getCanvas", {
      include: ["nodeTypes"],
      limit: 100,
      ...(cursor ? { cursor } : {}),
    }, signal);
    const pageTypes = Array.isArray(result.availableNodeTypes)
      ? result.availableNodeTypes.filter((item): item is { type: string; label: string } =>
          !!item && typeof item === "object" && typeof (item as { type?: unknown }).type === "string")
      : [];
    types.push(...pageTypes);
    if (!result.hasMore || typeof result.nextCursor !== "string") break;
    cursor = result.nextCursor;
  }
  return types;
}

function isNodeMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /不存在|not found|unknown node|missing node/i.test(message);
}

async function nodeExists(
  context: ToolContext,
  canvasId: string | undefined,
  nodeId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const result = await callCanvas(context, canvasId, "getCanvasNodes", {
      nodeIds: [nodeId],
      fields: ["label", "type"],
    }, signal);
    return Array.isArray(result.nodes) && result.nodes.length > 0;
  } catch (error) {
    if (isNodeMissingError(error)) return false;
    throw error;
  }
}

async function callNodeTool(
  context: ToolContext,
  canvasId: string | undefined,
  nodeId: string,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const tools = await callCanvas(context, canvasId, "getNodeTools", {
    nodeIds: [nodeId],
    names: [name],
  }, signal);
  const list = Array.isArray(tools.nodeTools) ? tools.nodeTools : [];
  if (!list.some(tool => !!tool && typeof tool === "object" && (tool as { name?: unknown }).name === name)) {
    throw new BridgeError("NODE_TOOL_UNAVAILABLE", `Node ${nodeId} does not expose ${name}`, {
      details: { nodeId, name },
    });
  }
  return callCanvas(context, canvasId, "nodeTools", { nodeId, name, args }, signal);
}

function inlineText(item: ProjectionItem): { text: string; mimeType: string } | undefined {
  const metadata = item.metadata ?? {};
  const inline = metadata.inlineText;
  if (typeof inline === "string") {
    return { text: inline, mimeType: item.kind === "json" ? "application/json" : "text/plain" };
  }
  if (metadata.inlineJson !== undefined) {
    return { text: JSON.stringify(metadata.inlineJson, null, 2), mimeType: "application/json" };
  }
  return undefined;
}

async function materializeInlineArtifacts(
  context: ToolContext,
  config: BridgeConfig,
  manifest: CanvasProjectionManifest,
): Promise<CanvasProjectionManifest> {
  const items: ProjectionItem[] = [];
  for (const item of manifest.items) {
    if (item.artifacts.length || !["text", "json", "workflow"].includes(item.kind)) {
      items.push(item);
      continue;
    }
    const inline = inlineText(item);
    if (!inline) {
      if (item.status === "completed" || item.status === "approved") {
        throw new BridgeError(
          "PROJECTION_INVALID_MANIFEST",
          `Projection ${item.projectionId} is ${item.status} but has no artifact path or metadata.inlineText`,
          { details: { projectionId: item.projectionId } },
        );
      }
      items.push(item);
      continue;
    }
    const bytes = new TextEncoder().encode(inline.text).byteLength;
    if (bytes > config.maxInlineTextBytes) {
      throw new BridgeError(
        "PROJECTION_INVALID_MANIFEST",
        `Projection ${item.projectionId} inline text exceeds ${config.maxInlineTextBytes} bytes`,
        { details: { projectionId: item.projectionId, bytes } },
      );
    }
    const path = inlineArtifactPath(
      manifest.workflowId,
      manifest.runId,
      item.projectionId,
      extensionForMime(inline.mimeType),
    );
    const directory = path.split("/").slice(0, -1).join("/");
    if (directory) await context.files.mkdir(directory, true);
    await context.files.writeFile(path, inline.text);
    const artifact = await fileArtifact(
      context.files,
      path,
      inline.mimeType,
      item.kind === "json" ? "json" : "text",
      config.maxHashBytes,
    );
    items.push({ ...item, artifacts: [artifact] });
  }
  return { ...manifest, items };
}

async function validateItemArtifacts(context: ToolContext, item: ProjectionItem): Promise<void> {
  for (const artifact of item.artifacts) {
    if (artifact.provider !== "toonflow") {
      throw new BridgeError(
        "INVALID_ARTIFACT_REF",
        `Projection ${item.projectionId} references ${artifact.provider} path ${artifact.path}; only Toonflow workspace files can be displayed on a canvas`,
        { details: { projectionId: item.projectionId, path: artifact.path, provider: artifact.provider } },
      );
    }
    try {
      await context.files.access(artifact.path);
    } catch (error) {
      throw new BridgeError(
        "INVALID_ARTIFACT_REF",
        `Projection ${item.projectionId} artifact does not exist in the Toonflow workspace: ${artifact.path}`,
        { cause: error, details: { projectionId: item.projectionId, path: artifact.path } },
      );
    }
  }
}

function positionFor(index: number, config: BridgeConfig): { x: number; y: number } {
  const column = index % config.canvasLayoutColumns;
  const row = Math.floor(index / config.canvasLayoutColumns);
  return {
    x: config.canvasOriginX + column * config.canvasSpacingX,
    y: config.canvasOriginY + row * config.canvasSpacingY,
  };
}

function outputHandleFor(item: ProjectionItem): string {
  if (item.kind === "image") return "image";
  if (item.kind === "video") return "video";
  if (item.kind === "audio") return "audio";
  return "text";
}

function artifactNodeArgs(manifest: CanvasProjectionManifest, item: ProjectionItem): Record<string, unknown> {
  return {
    projectionId: item.projectionId,
    workflowId: manifest.workflowId,
    workflowVersion: manifest.workflowVersion,
    runId: manifest.runId,
    sourceNodeId: item.sourceNodeId,
    kind: item.kind,
    status: item.status,
    label: item.label,
    artifacts: item.artifacts,
    ...(item.summary ? { summary: item.summary } : {}),
    ...(item.group ? { group: item.group } : {}),
    ...(item.order !== undefined ? { order: item.order } : {}),
  };
}

function workflowNodeArgs(manifest: CanvasProjectionManifest, item: ProjectionItem): Record<string, unknown> {
  const status = item.status === "running" ? "running"
    : item.status === "completed" || item.status === "approved" ? "completed"
      : item.status === "failed" ? "failed"
        : item.status === "pending" ? "idle" : "unknown";
  return {
    workflowId: manifest.workflowId,
    workflowVersion: manifest.workflowVersion,
    runId: manifest.runId,
    status,
    currentStep: item.sourceNodeId,
    summary: item.summary ?? item.label,
    evidenceHint: "Authoritative status: FlowX get_run / get_evidence",
  };
}

export async function executeCanvasSync(
  context: ToolContext,
  config: BridgeConfig,
  input: { manifest: CanvasProjectionManifest; dryRun: boolean },
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!context.canvas) {
    throw new BridgeError("CANVAS_NOT_AVAILABLE", "No canvas is open in this turn; keep the FlowX run result and retry after opening a canvas");
  }
  if (!config.allowCanvasSync) {
    throw new BridgeError("CANVAS_SYNC_DISABLED", "Canvas synchronization is disabled by flowxBridge configuration");
  }
  const manifest = input.dryRun ? input.manifest : await materializeInlineArtifacts(context, config, input.manifest);
  const canvasId = manifest.canvasId ?? context.canvas.id;
  const types = await availableNodeTypes(context, canvasId, signal);
  if (!types.some(type => type.type === config.canvasNodeType)) {
    throw new BridgeError(
      "CANVAS_NODE_TYPE_MISSING",
      `Canvas node type ${config.canvasNodeType} is not available. Install/enable flowxArtifact and reopen the canvas.`,
      { details: { required: config.canvasNodeType, available: types } },
    );
  }

  let registry = await readProjectionRegistry(context.files, canvasId);
  const plan = await planProjectionSync(manifest, registry, { markStale: config.markStaleNodes });
  if (input.dryRun) {
    return {
      dryRun: true,
      canvasId,
      workflowId: manifest.workflowId,
      runId: manifest.runId,
      create: plan.operations.filter(operation => operation.type === "create").map(operation => operation.item.projectionId),
      update: plan.operations.filter(operation => operation.type === "update").map(operation => operation.item.projectionId),
      unchanged: plan.operations.filter(operation => operation.type === "unchanged").map(operation => operation.item.projectionId),
      conflict: plan.operations.filter(operation => operation.type === "conflict").map(operation => operation.item.projectionId),
      stale: plan.stale.map(item => item.projectionId),
    };
  }

  const created: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  const failed: Array<{ projectionId: string; code: string; message: string }> = [];
  const relationFailures: Array<{ relation: string; code: string; message: string }> = [];
  let registryPath = projectionRegistryPath(canvasId);

  for (const [index, operation] of plan.operations.entries()) {
    if (operation.type === "conflict") {
      failed.push({
        projectionId: operation.item.projectionId,
        code: "PROJECTION_CONFLICT",
        message: `projectionId already belongs to workflow ${operation.existing.workflowId}`,
      });
      continue;
    }
    if (operation.type === "unchanged") {
      unchanged.push(operation.item.projectionId);
      continue;
    }
    try {
      await validateItemArtifacts(context, operation.item);
    } catch (error) {
      const bridgeError = asBridgeError(error, "INVALID_ARTIFACT_REF");
      failed.push({
        projectionId: operation.item.projectionId,
        code: bridgeError.code,
        message: bridgeError.message,
      });
      continue;
    }
    const useWorkflowNode = operation.item.kind === "workflow"
      && types.some(type => type.type === "flowxWorkflow");
    const nodeType = useWorkflowNode ? "flowxWorkflow" : config.canvasNodeType;
    const existingNodeType = operation.type === "update"
      ? operation.existing.nodeType ?? (operation.existing.kind === "workflow" ? "flowxWorkflow" : "flowxArtifact")
      : "";
    let nodeId = operation.type === "update" && existingNodeType === nodeType
      ? operation.existing.nodeId
      : "";
    try {
      const exists = nodeId ? await nodeExists(context, canvasId, nodeId, signal) : false;
      if (!exists) {
        const added = await callCanvas(context, canvasId, "addNode", {
          type: nodeType,
          position: positionFor(index, config),
          label: operation.item.label,
        }, signal);
        const node = added.node && typeof added.node === "object" ? added.node as { id?: unknown } : undefined;
        const addedId = node?.id;
        if (typeof addedId !== "string" || !addedId) {
          throw new BridgeError("CANVAS_NODE_TYPE_MISSING", "addNode did not return a node id");
        }
        nodeId = addedId;
      }
      try {
        const toolName = useWorkflowNode ? "node:setWorkflowSnapshot" : "node:setArtifact";
        const toolArgs = useWorkflowNode
          ? workflowNodeArgs(manifest, operation.item)
          : artifactNodeArgs(manifest, operation.item);
        await callNodeTool(context, canvasId, nodeId, toolName, toolArgs, signal);
      } catch (error) {
        registry = await setRegistryEntry(
          registry, operation.item, nodeId, false, manifest.workflowId, manifest.runId, nodeType,
        );
        registryPath = await writeProjectionRegistry(context.files, registry);
        throw error;
      }
      registry = await setRegistryEntry(
        registry, operation.item, nodeId, true, manifest.workflowId, manifest.runId, nodeType,
      );
      registryPath = await writeProjectionRegistry(context.files, registry);
      if (exists) updated.push(operation.item.projectionId);
      else created.push(operation.item.projectionId);
    } catch (error) {
      const bridgeError = asBridgeError(error, "PROJECTION_PARTIAL_FAILURE");
      failed.push({
        projectionId: operation.item.projectionId,
        code: bridgeError.code,
        message: bridgeError.message,
      });
    }
  }

  for (const { projectionId, entry } of plan.stale) {
    try {
      await callNodeTool(context, canvasId, entry.nodeId, "node:setArtifactStatus", {
        status: "stale",
        summary: "Not present in the latest FlowX projection manifest.",
      }, signal);
    } catch {
      // Staleness is advisory; a missing/removed node must not fail the sync.
    }
    registry = {
      ...registry,
      updatedAt: new Date().toISOString(),
      items: {
        ...registry.items,
        [projectionId]: { ...entry, stale: true, updatedAt: new Date().toISOString() },
      },
    };
    registryPath = await writeProjectionRegistry(context.files, registry);
  }

  const itemById = new Map(manifest.items.map(item => [item.projectionId, item]));
  for (const relation of manifest.relations) {
    const sourceItem = itemById.get(relation.sourceProjectionId);
    const sourceEntry = registry.items[relation.sourceProjectionId];
    const targetEntry = registry.items[relation.targetProjectionId];
    if (!sourceItem || !sourceEntry || !targetEntry) continue;
    try {
      await callCanvas(context, canvasId, "connectNodes", {
        connections: [{
          source: sourceEntry.nodeId,
          sourceHandle: outputHandleFor(sourceItem),
          target: targetEntry.nodeId,
          targetHandle: "in",
        }],
      }, signal);
    } catch (error) {
      const bridgeError = asBridgeError(error, "PROJECTION_PARTIAL_FAILURE");
      relationFailures.push({
        relation: `${relation.sourceProjectionId}->${relation.targetProjectionId}`,
        code: bridgeError.code,
        message: bridgeError.message,
      });
    }
  }

  return {
    dryRun: false,
    canvasId,
    workflowId: manifest.workflowId,
    workflowVersion: manifest.workflowVersion,
    runId: manifest.runId,
    created,
    updated,
    unchanged,
    stale: plan.stale.map(item => item.projectionId),
    failed,
    relations: { failed: relationFailures },
    registryPath,
  };
}

export function createCanvasSyncTool(
  context: ToolContext,
  config: BridgeConfig,
): ToolDefinition {
  return createBridgeTool({
    name: "flowxSyncCanvas",
    label: "同步 FlowX 产物到画布",
    description: "Idempotently create or update flowxArtifact nodes from a CanvasProjectionManifest. Uses the live canvas tool context; never writes canvas JSON.",
    schema: syncCanvasInputSchema,
    executionMode: "sequential",
    promptSnippet: "Project selected FlowX artifacts onto the current Toonflow canvas; reuse projectionId across runs.",
    promptGuidelines: [
      "projectionId is the stable identity. Re-sync the same manifest to update nodes, not duplicate them.",
      "Only project valuable intermediate/final artifacts; do not create a canvas node for every FlowX Python step.",
      "Artifacts are workspace-relative references. Never pass blob:, http(s): or absolute file paths.",
      "For FlowX text that is not yet a Toonflow file, put it in item.metadata.inlineText; the bridge writes it to .flowx/artifacts and references the file.",
    ],
    async handler(input, signal) {
      return executeCanvasSync(context, config, input, signal);
    },
  });
}
