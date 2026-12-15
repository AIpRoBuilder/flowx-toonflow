import type {
  GeneratedMedia,
  MediaContext,
  MediaGenerationRequest,
  MediaModel,
  MediaReference,
  ToolContext,
  ToolDefinition,
  VideoReference,
} from "@toonflow/tools-scaffold/runtime";
import {
  generatedMediaArtifact,
  ensureWithinRoot,
  validateToonflowReference,
} from "./artifacts.ts";
import { canonicalJson, sha256Hex, nowIso } from "./canonical.ts";
import type { BridgeConfig } from "./config.ts";
import { defaultModelFor } from "./config.ts";
import { BridgeError, asBridgeError } from "./errors.ts";
import {
  decideLedgerAction,
  makeActionRecord,
  readActionRecord,
  writeActionRecord,
  type MediaActionError,
  type MediaActionRecord,
} from "./ledger.ts";
import type { MediaAction, ArtifactRef } from "./schemas.ts";
import { generateMediaInputSchema, listMediaModelsInputSchema, mediaActionSchema } from "./schemas.ts";
import { createBridgeTool, type ToolUpdate } from "./tooling.ts";
import type { MediaActionResult, MediaActionResultStatus } from "./types.ts";
import type { Limiter } from "./concurrency.ts";

export interface ResolvedModel {
  providerId: string;
  modelId: string;
  model: MediaModel;
}

function modelSummary(model: MediaModel): Record<string, unknown> {
  return {
    providerId: model.providerId,
    providerLabel: model.providerLabel,
    modelId: model.modelId,
    label: model.label,
    type: model.type,
    ...(model.imageSizes ? { imageSizes: model.imageSizes } : {}),
    ...(model.imageRatios ? { imageRatios: model.imageRatios } : {}),
    ...(model.durationResolutionMap ? { durationResolutionMap: model.durationResolutionMap } : {}),
    ...(model.audio !== undefined ? { audio: model.audio } : {}),
    ...(model.voices ? { voices: model.voices } : {}),
  };
}

function modelCandidates(models: MediaModel[]): Array<Record<string, unknown>> {
  return models.slice(0, 20).map(model => ({
    providerId: model.providerId,
    providerLabel: model.providerLabel,
    modelId: model.modelId,
    label: model.label,
  }));
}

export async function resolveMediaModel(
  media: MediaContext,
  config: BridgeConfig,
  action: MediaAction,
): Promise<ResolvedModel> {
  const all = await media.listModels();
  const candidates = all.filter(model => model.type === action.mediaType);
  if (!candidates.length) {
    throw new BridgeError("MEDIA_MODEL_REQUIRED", `No ${action.mediaType} model is configured in Toonflow`, {
      details: { mediaType: action.mediaType },
    });
  }
  const defaults = defaultModelFor(config, action.mediaType);
  const providerId = action.providerId ?? defaults.providerId;
  const modelId = action.modelId ?? defaults.modelId;
  if (!providerId && !modelId) {
    const first = candidates[0]!;
    return { providerId: first.providerId, modelId: first.modelId, model: first };
  }
  const matches = candidates.filter(model =>
    (!providerId || model.providerId === providerId) && (!modelId || model.modelId === modelId));
  if (matches.length === 1) {
    const model = matches[0]!;
    return { providerId: model.providerId, modelId: model.modelId, model };
  }
  if (!matches.length) {
    throw new BridgeError(
      "MEDIA_MODEL_NOT_FOUND",
      `No ${action.mediaType} model matches ${providerId ?? "*"}/${modelId ?? "*"} in Toonflow`,
      { details: { mediaType: action.mediaType, candidates: modelCandidates(candidates) } },
    );
  }
  const model = matches[0]!;
  return { providerId: model.providerId, modelId: model.modelId, model };
}

export function validateModelCapabilities(model: MediaModel, action: MediaAction): void {
  if (action.generateAudio === true && model.audio === false) {
    throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", "The selected model does not generate audio", {
      details: { providerId: model.providerId, modelId: model.modelId },
    });
  }
  if (action.mediaType === "image") {
    if (action.size && model.imageSizes?.length && !model.imageSizes.includes(action.size)) {
      throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported image size: ${action.size}`, {
        details: { supported: model.imageSizes },
      });
    }
    if (action.ratio && model.imageRatios?.length && !model.imageRatios.includes(action.ratio)) {
      throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported image ratio: ${action.ratio}`, {
        details: { supported: model.imageRatios },
      });
    }
  }
  if (action.mediaType === "video" && model.durationResolutionMap?.length) {
    const rows = model.durationResolutionMap.filter(row =>
      action.duration === undefined || row.duration.includes(action.duration));
    if (!rows.length) {
      throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported video duration: ${action.duration}`, {
        details: { supported: model.durationResolutionMap },
      });
    }
    if (action.resolution && !rows.some(row => row.resolution.includes(action.resolution!))) {
      throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported video resolution: ${action.resolution}`, {
        details: { supported: model.durationResolutionMap },
      });
    }
    if (action.ratio && !rows.some(row => !row.ratio?.length || row.ratio.includes(action.ratio!))) {
      throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported video ratio: ${action.ratio}`, {
        details: { supported: model.durationResolutionMap },
      });
    }
  }
  if (action.mediaType === "audio" && action.voice && model.voices?.length
      && !model.voices.some(voice => voice.voice === action.voice)) {
    throw new BridgeError("MEDIA_MODEL_CAPABILITY_MISMATCH", `Unsupported voice: ${action.voice}`, {
      details: { supported: model.voices.map(voice => voice.voice) },
    });
  }
}

export async function actionFingerprint(action: MediaAction, model?: ResolvedModel): Promise<string> {
  const { allowRetry: _allowRetry, metadata: _metadata, ...stable } = action;
  return sha256Hex(canonicalJson({
    ...stable,
    providerId: model?.providerId ?? stable.providerId,
    modelId: model?.modelId ?? stable.modelId,
  }));
}

function referenceOf(ref: { path: string; mimeType: string }): MediaReference {
  return { path: ref.path, mimeType: ref.mimeType };
}

export function buildGenerationRequest(action: MediaAction, model: ResolvedModel): MediaGenerationRequest {
  const images: MediaReference[] = [];
  const videos: MediaReference[] = [];
  const audios: MediaReference[] = [];
  const referenceOrder: VideoReference[] = [];
  for (const ref of action.references) {
    if (ref.mediaType === "image") {
      images.push(referenceOf(ref));
      referenceOrder.push({ type: "image", index: images.length - 1 });
    } else if (ref.mediaType === "video") {
      videos.push(referenceOf(ref));
      referenceOrder.push({ type: "video", index: videos.length - 1 });
    } else if (ref.mediaType === "audio") {
      audios.push(referenceOf(ref));
      referenceOrder.push({ type: "audio", index: audios.length - 1 });
    }
  }
  const request: MediaGenerationRequest = {
    providerId: model.providerId,
    modelId: model.modelId,
    prompt: action.prompt,
    outputDirectory: action.outputDirectory,
  };
  if (images.length) request.images = images;
  if (videos.length) request.videos = videos;
  if (audios.length) request.audios = audios;
  if (referenceOrder.length) request.referenceOrder = referenceOrder;
  if (action.firstFrame) request.firstFrame = referenceOf(action.firstFrame);
  if (action.lastFrame) request.lastFrame = referenceOf(action.lastFrame);
  if (action.ratio) request.ratio = action.ratio;
  if (action.size) request.size = action.size;
  if (action.resolution) request.resolution = action.resolution;
  if (action.duration !== undefined) request.duration = action.duration;
  if (action.generateAudio !== undefined) request.generateAudio = action.generateAudio;
  if (action.voice) request.voice = action.voice;
  if (action.speed !== undefined) request.speed = action.speed;
  if (action.volume !== undefined) request.volume = action.volume;
  if (action.pitch !== undefined) request.pitch = action.pitch;
  if (action.language) request.language = action.language;
  if (action.format) request.format = action.format;
  if (action.sampleRate !== undefined) request.sampleRate = action.sampleRate;
  return request;
}

function mapRecordStatus(status: MediaActionRecord["status"]): MediaActionResultStatus {
  if (status === "prepared") return "queued";
  if (status === "submitted" || status === "cancel_requested") return "running";
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "cancelled";
  return "unknown";
}

function resultFromRecord(record: MediaActionRecord, note?: string): MediaActionResult {
  return {
    actionId: record.actionId,
    status: mapRecordStatus(record.status),
    artifacts: record.artifacts,
    attempt: record.attempt,
    ...(record.error ? { error: record.error } : {}),
    ...(note ? { note } : {}),
  };
}

function providerError(error: unknown): MediaActionError {
  const bridgeError = asBridgeError(error, "MEDIA_PROVIDER_ERROR");
  return { code: bridgeError.code, message: bridgeError.message, retryable: bridgeError.retryable };
}

export async function executeMediaAction(
  context: ToolContext,
  config: BridgeConfig,
  action: MediaAction,
  limiter: Limiter,
  running: Map<string, AbortController>,
  signal: AbortSignal | undefined,
  onUpdate: ToolUpdate | undefined,
): Promise<MediaActionResult> {
  const media = context.media;
  if (!media) {
    throw new BridgeError("TOONFLOW_CONTEXT_UNAVAILABLE", "Toonflow media context is not available in this turn");
  }
  if (action.mediaType === "image" && !config.allowImage) {
    throw new BridgeError("MEDIA_TYPE_DISABLED", "Image generation is disabled by flowxBridge configuration");
  }
  if (action.mediaType === "video" && !config.allowVideo) {
    throw new BridgeError("MEDIA_TYPE_DISABLED", "Video generation is disabled by flowxBridge configuration");
  }
  if (action.mediaType === "audio" && !config.allowAudio) {
    throw new BridgeError("MEDIA_TYPE_DISABLED", "Audio generation is disabled by flowxBridge configuration");
  }
  ensureWithinRoot(action.outputDirectory, config.outputRoot);
  for (const reference of action.references) await validateToonflowReference(context.files, reference);
  if (action.firstFrame) await validateToonflowReference(context.files, action.firstFrame);
  if (action.lastFrame) await validateToonflowReference(context.files, action.lastFrame);
  signal?.throwIfAborted();

  const model = await resolveMediaModel(media, config, action);
  validateModelCapabilities(model.model, action);
  const fingerprint = await actionFingerprint(action, model);
  if (running.has(action.actionId)) {
    return {
      actionId: action.actionId,
      status: "running",
      artifacts: [],
      note: "This action is already running in the current turn; use flowxGetMediaAction for the durable status.",
    };
  }
  const existing = await readActionRecord(context.files, action.actionId);
  const decision = decideLedgerAction(existing, fingerprint, action.allowRetry, running.has(action.actionId));
  if (decision.kind === "reuse" || decision.kind === "running" || decision.kind === "unknown") {
    return resultFromRecord(decision.record, decision.kind === "unknown" ? decision.reason : undefined);
  }
  if (decision.kind === "conflict") {
    throw new BridgeError(
      "MEDIA_ACTION_CONFLICT",
      `actionId ${action.actionId} already belongs to a different request`,
      { details: { actionId: action.actionId } },
    );
  }

  const createdAt = existing?.createdAt ?? nowIso();
  const prepared = makeActionRecord({
    actionId: action.actionId,
    status: "prepared",
    attempt: decision.attempt,
    fingerprint,
    mediaType: action.mediaType,
    workflowId: action.workflowId,
    workflowVersion: action.workflowVersion,
    runId: action.runId,
    stepId: action.stepId,
    providerId: model.providerId,
    modelId: model.modelId,
    outputDirectory: action.outputDirectory,
    createdAt,
    updatedAt: nowIso(),
  });
  await writeActionRecord(context.files, prepared);
  onUpdate?.({
    content: [{ type: "text" as const, text: `FlowX action ${action.actionId} accepted; submitting to Toonflow.` }],
    details: { actionId: action.actionId, stage: "submitting", providerId: model.providerId, modelId: model.modelId },
  });

  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", abortFromCaller, { once: true });
  }
  running.set(action.actionId, controller);
  let submittedAt: string | undefined;
  let providerCompleted = false;
  try {
    submittedAt = nowIso();
    const submitted = makeActionRecord({
      ...prepared,
      status: "submitted",
      submittedAt,
      updatedAt: submittedAt,
    });
    await writeActionRecord(context.files, submitted);
    controller.signal.throwIfAborted();

    const request = buildGenerationRequest(action, model);
    const generated = await limiter.run<GeneratedMedia[]>(() => {
      if (action.mediaType === "image") return media.generateImage(request, controller.signal);
      if (action.mediaType === "video") return media.generateVideo(request, controller.signal);
      return media.generateAudio(request, controller.signal);
    });
    if (!generated.length) {
      throw new BridgeError("MEDIA_PROVIDER_ERROR", "Toonflow returned no generated artifacts", { retryable: false });
    }
    providerCompleted = true;
    const artifacts: ArtifactRef[] = [];
    for (const item of generated) {
      artifacts.push(await generatedMediaArtifact(context.files, item, config.maxHashBytes));
    }
    const completedAt = nowIso();
    const completed = makeActionRecord({
      ...submitted,
      status: "completed",
      artifacts,
      completedAt,
      updatedAt: completedAt,
    });
    let note: string | undefined;
    try {
      await writeActionRecord(context.files, completed);
    } catch {
      note = "Media was generated, but the action ledger could not be updated; use the returned artifact paths.";
    }
    return { actionId: action.actionId, status: "completed", artifacts, attempt: decision.attempt, ...(note ? { note } : {}) };
  } catch (error) {
    if (controller.signal.aborted) {
      const abortedAt = nowIso();
      const unknown = makeActionRecord({
        ...prepared,
        status: "unknown",
        submittedAt,
        updatedAt: abortedAt,
        error: {
          code: "MEDIA_ACTION_UNKNOWN",
          message: "The wait was aborted after submission. The provider may still be generating; check Toonflow/provider state before retrying.",
          retryable: false,
        },
      });
      try {
        await writeActionRecord(context.files, unknown);
      } catch {
        // The original abort reason is more useful to the caller than a ledger write error.
      }
      return resultFromRecord(unknown);
    }
    if (providerCompleted) {
      const unknown = makeActionRecord({
        ...prepared,
        status: "unknown",
        submittedAt,
        updatedAt: nowIso(),
        error: {
          code: "MEDIA_ACTION_UNKNOWN",
          message: `The provider returned media, but artifact validation failed: ${error instanceof Error ? error.message : String(error)}`,
          retryable: false,
        },
      });
      try {
        await writeActionRecord(context.files, unknown);
      } catch {
        // Return the provider-completion uncertainty even if the ledger write failed.
      }
      return resultFromRecord(unknown);
    }
    const failure = providerError(error);
    const failedAt = nowIso();
    const failed = makeActionRecord({
      ...prepared,
      status: "failed",
      submittedAt,
      updatedAt: failedAt,
      error: failure,
    });
    try {
      await writeActionRecord(context.files, failed);
    } catch {
      return { actionId: action.actionId, status: "failed", artifacts: [], attempt: decision.attempt, error: failure, note: "The failure could not be written to the action ledger." };
    }
    return { actionId: action.actionId, status: "failed", artifacts: [], attempt: decision.attempt, error: failure };
  } finally {
    signal?.removeEventListener("abort", abortFromCaller);
    if (running.get(action.actionId) === controller) running.delete(action.actionId);
  }
}

function generateTool(
  context: ToolContext,
  config: BridgeConfig,
  limiter: Limiter,
  running: Map<string, AbortController>,
  mediaType: "image" | "video" | "audio",
): ToolDefinition {
  const names = {
    image: "flowxGenerateImage",
    video: "flowxGenerateVideo",
    audio: "flowxGenerateAudio",
  } as const;
  const labels = {
    image: "生成 FlowX 图片",
    video: "生成 FlowX 视频",
    audio: "生成 FlowX 音频",
  } as const;
  return createBridgeTool({
    name: names[mediaType],
    label: labels[mediaType],
    description: `Generate ${mediaType} through Toonflow's configured providers for a FlowX run. actionId is the idempotency key; reuse it when resuming the same FlowX step.`,
    schema: generateMediaInputSchema,
    executionMode: "parallel",
    promptSnippet: `Generate Toonflow ${mediaType} for a FlowX action; keep actionId stable across retries.`,
    promptGuidelines: [
      "Pass a stable actionId derived from workflowId, runId and stepId. Never generate a new actionId merely because a previous call timed out.",
      "A completed result contains Toonflow artifact refs. A submitted/running result is not a generated file.",
      "Do not put provider API keys or credentials into this tool's input.",
    ],
    async handler(input, signal, onUpdate) {
      const action = mediaActionSchema.parse({ ...input, mediaType });
      return executeMediaAction(context, config, action, limiter, running, signal, onUpdate);
    },
  });
}

export function createMediaTools(
  context: ToolContext,
  config: BridgeConfig,
  limiter: Limiter,
  running: Map<string, AbortController>,
): ToolDefinition[] {
  if (!context.media) return [];
  const tools: ToolDefinition[] = [
    createBridgeTool({
      name: "flowxListMediaModels",
      label: "列出 Toonflow 媒体模型",
      description: "List the image, video and audio models currently configured in Toonflow, including capabilities relevant to FlowX requests.",
      schema: listMediaModelsInputSchema,
      executionMode: "parallel",
      promptSnippet: "List available Toonflow media models before choosing providerId/modelId.",
      async handler(input) {
        const models = await context.media!.listModels();
        return {
          models: models
            .filter(model => !input.mediaType || model.type === input.mediaType)
            .map(modelSummary),
        };
      },
    }),
  ];
  if (config.allowImage) tools.push(generateTool(context, config, limiter, running, "image"));
  if (config.allowVideo) tools.push(generateTool(context, config, limiter, running, "video"));
  if (config.allowAudio) tools.push(generateTool(context, config, limiter, running, "audio"));
  return tools;
}
