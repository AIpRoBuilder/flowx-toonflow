import { z } from "zod";
import { normalizeWorkspacePath } from "./paths.ts";

export const actionIdSchema = z.string().min(1).max(128).regex(
  /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
  "actionId must start with a letter or digit and contain only letters, digits, '.', '_' or '-'",
);

function safeNormalize(value: string): string {
  try {
    return normalizeWorkspacePath(value);
  } catch {
    return value;
  }
}

export const workspacePathSchema = z.string().min(1).max(4096)
  .superRefine((value, ctx) => {
    try {
      normalizeWorkspacePath(value);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid workspace path" });
    }
  })
  .transform(safeNormalize);

export const artifactRefSchema = z.strictObject({
  provider: z.enum(["toonflow", "flowx"]),
  assetId: z.string().min(1).max(256).optional(),
  workspaceId: z.string().min(1).max(256).optional(),
  path: workspacePathSchema,
  mimeType: z.string().min(1).max(128).regex(/^[A-Za-z0-9.+-]+\/[A-Za-z0-9.+-]+$/),
  mediaType: z.enum(["image", "video", "audio", "text", "json"]),
  sizeBytes: z.number().int().nonnegative().optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: z.number().nonnegative().optional(),
});

export const toonflowArtifactRefSchema = artifactRefSchema.extend({
  provider: z.literal("toonflow"),
});

const mediaActionFields = {
  actionId: actionIdSchema,
  workflowId: z.string().min(1).max(200),
  workflowVersion: z.string().min(1).max(100),
  runId: z.string().min(1).max(200),
  stepId: z.string().min(1).max(200),
  providerId: z.string().min(1).max(200).optional(),
  modelId: z.string().min(1).max(200).optional(),
  prompt: z.string().trim().min(1).max(20_000),
  outputDirectory: workspacePathSchema,
  references: z.array(toonflowArtifactRefSchema).max(12).default([]),
  firstFrame: toonflowArtifactRefSchema.optional(),
  lastFrame: toonflowArtifactRefSchema.optional(),
  ratio: z.string().max(32).optional(),
  resolution: z.string().max(32).optional(),
  size: z.string().max(32).optional(),
  duration: z.number().int().min(1).max(600).optional(),
  generateAudio: z.boolean().optional(),
  voice: z.string().max(200).optional(),
  speed: z.number().min(0.25).max(4).optional(),
  volume: z.number().min(0).max(4).optional(),
  pitch: z.number().min(-12).max(12).optional(),
  language: z.string().max(100).optional(),
  format: z.string().max(32).optional(),
  sampleRate: z.number().int().min(8000).max(192_000).optional(),
  allowRetry: z.boolean().default(false),
  metadata: z.record(z.string(), z.json()).optional(),
};

const mediaActionBaseSchema = z.strictObject(mediaActionFields);

function refineMediaAction(
  value: z.infer<typeof mediaActionBaseSchema> & { mediaType: "image" | "video" | "audio" },
  ctx: z.RefinementCtx,
): void {
  if (value.mediaType === "image") {
    if (value.duration !== undefined) ctx.addIssue({ code: "custom", message: "image actions do not accept duration" });
    if (value.firstFrame || value.lastFrame) ctx.addIssue({ code: "custom", message: "image actions do not accept firstFrame/lastFrame" });
    if (value.generateAudio !== undefined) ctx.addIssue({ code: "custom", message: "image actions do not accept generateAudio" });
    for (const [index, reference] of value.references.entries()) {
      if (reference.mediaType !== "image") {
        ctx.addIssue({ code: "custom", path: ["references", index], message: "image actions only accept image references" });
      }
    }
  }
  if (value.mediaType === "audio") {
    if (value.firstFrame || value.lastFrame) ctx.addIssue({ code: "custom", message: "audio actions do not accept firstFrame/lastFrame" });
    for (const [index, reference] of value.references.entries()) {
      if (reference.mediaType !== "audio") {
        ctx.addIssue({ code: "custom", path: ["references", index], message: "audio actions only accept audio references" });
      }
    }
  }
  if (value.firstFrame && value.firstFrame.mediaType !== "image") {
    ctx.addIssue({ code: "custom", path: ["firstFrame"], message: "firstFrame must be an image artifact" });
  }
  if (value.lastFrame && value.lastFrame.mediaType !== "image") {
    ctx.addIssue({ code: "custom", path: ["lastFrame"], message: "lastFrame must be an image artifact" });
  }
  if (value.providerId && !value.modelId) {
    ctx.addIssue({ code: "custom", path: ["modelId"], message: "modelId is required when providerId is set" });
  }
  if (value.modelId && !value.providerId) {
    ctx.addIssue({ code: "custom", path: ["providerId"], message: "providerId is required when modelId is set" });
  }
}

export const mediaActionSchema = mediaActionBaseSchema.extend({
  mediaType: z.enum(["image", "video", "audio"]),
}).superRefine(refineMediaAction);

export const generateMediaInputSchema = mediaActionBaseSchema;

export const listMediaModelsInputSchema = z.strictObject({
  mediaType: z.enum(["image", "video", "audio"]).optional(),
});

export const getMediaActionInputSchema = z.strictObject({
  actionId: actionIdSchema,
});

export const cancelMediaActionInputSchema = z.strictObject({
  actionId: actionIdSchema,
  reason: z.string().max(1000).optional(),
});

export const getArtifactsInputSchema = z.strictObject({
  actionId: actionIdSchema.optional(),
  path: workspacePathSchema.optional(),
}).superRefine((value, ctx) => {
  if (!value.actionId && !value.path) {
    ctx.addIssue({ code: "custom", message: "provide actionId or path" });
  }
});

export const projectionStatusSchema = z.enum(["pending", "running", "completed", "failed", "approved", "stale"]);
export const projectionKindSchema = z.enum(["image", "video", "audio", "text", "json", "workflow"]);

export const projectionItemSchema = z.strictObject({
  projectionId: actionIdSchema,
  sourceNodeId: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  kind: projectionKindSchema,
  status: projectionStatusSchema,
  artifacts: z.array(artifactRefSchema).max(32),
  summary: z.string().max(4000).optional(),
  group: z.string().max(100).optional(),
  order: z.number().int().min(-100_000).max(100_000).optional(),
  metadata: z.record(z.string(), z.json()).optional(),
});

export const projectionRelationSchema = z.strictObject({
  sourceProjectionId: actionIdSchema,
  targetProjectionId: actionIdSchema,
  relation: z.enum(["derived_from", "reference_asset", "sequence"]),
});

export const canvasProjectionSchema = z.strictObject({
  schemaVersion: z.literal("1.0"),
  integrationId: z.literal("flowx-toonflow"),
  workflowId: z.string().min(1).max(200),
  workflowVersion: z.string().min(1).max(100),
  runId: z.string().min(1).max(200),
  canvasId: workspacePathSchema.optional(),
  items: z.array(projectionItemSchema).min(1).max(200),
  relations: z.array(projectionRelationSchema).max(500).default([]),
}).superRefine((value, ctx) => {
  const ids = new Set<string>();
  for (const [index, item] of value.items.entries()) {
    if (ids.has(item.projectionId)) {
      ctx.addIssue({ code: "custom", path: ["items", index, "projectionId"], message: "projectionId must be unique" });
    }
    ids.add(item.projectionId);
  }
  for (const [index, relation] of value.relations.entries()) {
    if (!ids.has(relation.sourceProjectionId)) {
      ctx.addIssue({
        code: "custom", path: ["relations", index, "sourceProjectionId"],
        message: "sourceProjectionId must reference an item in this manifest",
      });
    }
    if (!ids.has(relation.targetProjectionId)) {
      ctx.addIssue({
        code: "custom", path: ["relations", index, "targetProjectionId"],
        message: "targetProjectionId must reference an item in this manifest",
      });
    }
  }
});

export const syncCanvasInputSchema = z.strictObject({
  manifest: canvasProjectionSchema,
  dryRun: z.boolean().default(false),
});

export const processMediaInputSchema = z.strictObject({
  operation: z.enum(["probe", "concat"]),
  inputs: z.array(workspacePathSchema).min(1).max(100),
  output: workspacePathSchema.optional(),
  mediaType: z.enum(["video", "audio"]).optional(),
  reencode: z.boolean().default(false),
  overwrite: z.boolean().default(false),
}).superRefine((value, ctx) => {
  if (value.operation === "probe") {
    if (value.inputs.length !== 1) ctx.addIssue({ code: "custom", path: ["inputs"], message: "probe accepts exactly one input" });
    if (value.output) ctx.addIssue({ code: "custom", path: ["output"], message: "probe does not accept output" });
  }
  if (value.operation === "concat") {
    if (value.inputs.length < 2) ctx.addIssue({ code: "custom", path: ["inputs"], message: "concat requires at least two inputs" });
    if (!value.output) ctx.addIssue({ code: "custom", path: ["output"], message: "concat requires output" });
  }
});

export type ArtifactRef = z.infer<typeof artifactRefSchema>;
export type MediaAction = z.infer<typeof mediaActionSchema>;
export type GenerateMediaInput = z.infer<typeof generateMediaInputSchema>;
export type CanvasProjectionManifest = z.infer<typeof canvasProjectionSchema>;
export type ProjectionItem = z.infer<typeof projectionItemSchema>;
export type ProjectionRelation = z.infer<typeof projectionRelationSchema>;
export type ProcessMediaInput = z.infer<typeof processMediaInputSchema>;
export type ProjectionStatus = z.infer<typeof projectionStatusSchema>;
export type ProjectionKind = z.infer<typeof projectionKindSchema>;
