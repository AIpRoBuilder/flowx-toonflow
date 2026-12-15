import { z } from "zod";
import { workspacePathSchema } from "./schemas.ts";

const modelId = z.string().max(200).optional().transform(value => value?.trim() || undefined);
const optionalProviderId = z.string().max(200).optional().transform(value => value?.trim() || undefined);

export const bridgeConfigSchema = z.strictObject({
  outputRoot: workspacePathSchema.default("flowx"),
  defaultImageProviderId: optionalProviderId,
  defaultImageModelId: modelId,
  defaultVideoProviderId: optionalProviderId,
  defaultVideoModelId: modelId,
  defaultAudioProviderId: optionalProviderId,
  defaultAudioModelId: modelId,
  maxConcurrentMediaJobs: z.number().int().min(1).max(8).default(2),
  allowImage: z.boolean().default(true),
  allowVideo: z.boolean().default(true),
  allowAudio: z.boolean().default(true),
  allowFfmpeg: z.boolean().default(true),
  allowCanvasSync: z.boolean().default(true),
  markStaleNodes: z.boolean().default(true),
  maxHashBytes: z.number().int().min(0).max(100 * 1024 * 1024).default(8 * 1024 * 1024),
  maxInlineTextBytes: z.number().int().min(0).max(1024 * 1024).default(256 * 1024),
  canvasNodeType: z.string().min(1).max(96).default("flowxArtifact"),
  canvasLayoutColumns: z.number().int().min(1).max(10).default(3),
  canvasOriginX: z.number().finite().default(80),
  canvasOriginY: z.number().finite().default(80),
  canvasSpacingX: z.number().finite().min(120).max(2000).default(400),
  canvasSpacingY: z.number().finite().min(120).max(2000).default(360),
});

export type BridgeConfig = z.output<typeof bridgeConfigSchema>;
export type BridgeConfigInput = z.input<typeof bridgeConfigSchema>;

export function parseBridgeConfig(config: Record<string, unknown>): BridgeConfig {
  return bridgeConfigSchema.parse(config);
}

export function defaultModelFor(config: BridgeConfig, mediaType: "image" | "video" | "audio"): {
  providerId?: string;
  modelId?: string;
} {
  if (mediaType === "image") {
    return { providerId: config.defaultImageProviderId, modelId: config.defaultImageModelId };
  }
  if (mediaType === "video") {
    return { providerId: config.defaultVideoProviderId, modelId: config.defaultVideoModelId };
  }
  return { providerId: config.defaultAudioProviderId, modelId: config.defaultAudioModelId };
}
