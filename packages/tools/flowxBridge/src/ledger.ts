import { z } from "zod";
import type { ToolFiles } from "@toonflow/tools-scaffold/runtime";
import { artifactRefSchema, type ArtifactRef } from "./schemas.ts";
import { actionLedgerPath } from "./paths.ts";
import { BridgeError } from "./errors.ts";

export const mediaActionStatusSchema = z.enum([
  "prepared",
  "submitted",
  "completed",
  "failed",
  "cancelled",
  "cancel_requested",
  "unknown",
]);

export type MediaActionStatus = z.infer<typeof mediaActionStatusSchema>;

export const mediaActionErrorSchema = z.strictObject({
  code: z.string().min(1).max(100),
  message: z.string().min(1).max(4000),
  retryable: z.boolean(),
});

export type MediaActionError = z.infer<typeof mediaActionErrorSchema>;

export const mediaActionRecordSchema = z.strictObject({
  schemaVersion: z.literal("1.0"),
  actionId: z.string().min(1).max(128),
  status: mediaActionStatusSchema,
  attempt: z.number().int().positive(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  mediaType: z.enum(["image", "video", "audio"]),
  workflowId: z.string().min(1).max(200),
  workflowVersion: z.string().min(1).max(100),
  runId: z.string().min(1).max(200),
  stepId: z.string().min(1).max(200),
  providerId: z.string().min(1).max(200).optional(),
  modelId: z.string().min(1).max(200).optional(),
  outputDirectory: z.string().min(1).max(4096),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  submittedAt: z.string().min(1).optional(),
  completedAt: z.string().min(1).optional(),
  artifacts: z.array(artifactRefSchema).max(32),
  error: mediaActionErrorSchema.optional(),
});

export type MediaActionRecord = z.infer<typeof mediaActionRecordSchema>;

export type LedgerDecision =
  | { kind: "run"; attempt: number }
  | { kind: "reuse"; record: MediaActionRecord }
  | { kind: "running"; record: MediaActionRecord }
  | { kind: "unknown"; record: MediaActionRecord; reason: string }
  | { kind: "conflict"; record: MediaActionRecord };

/**
 * Decide what a repeated actionId may do. This function is pure so it can be
 * tested without a host context.
 */
export function decideLedgerAction(
  record: MediaActionRecord | undefined,
  fingerprint: string,
  allowRetry: boolean,
  isRunningInProcess: boolean,
): LedgerDecision {
  if (!record) return { kind: "run", attempt: 1 };
  if (record.fingerprint !== fingerprint) return { kind: "conflict", record };
  if (record.status === "completed") return { kind: "reuse", record };
  if (record.status === "prepared") return { kind: "run", attempt: record.attempt + 1 };
  if (record.status === "submitted" || record.status === "cancel_requested") {
    return isRunningInProcess
      ? { kind: "running", record }
      : {
          kind: "unknown", record,
          reason: "The action was submitted but this server process no longer owns its wait. Check Toonflow/provider state before retrying.",
        };
  }
  if (record.status === "unknown") {
    return { kind: "unknown", record, reason: "Provider state is unknown; do not resubmit automatically." };
  }
  if (record.status === "failed") {
    if (allowRetry && record.error?.retryable) return { kind: "run", attempt: record.attempt + 1 };
    return { kind: "reuse", record };
  }
  if (record.status === "cancelled") {
    if (allowRetry) return { kind: "run", attempt: record.attempt + 1 };
    return { kind: "reuse", record };
  }
  return { kind: "unknown", record, reason: "Unknown ledger status." };
}

export async function readActionRecord(files: ToolFiles, actionId: string): Promise<MediaActionRecord | undefined> {
  const path = actionLedgerPath(actionId);
  try {
    await files.access(path);
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
  try {
    const bytes = await files.readFile(path);
    const parsed = JSON.parse(bytes.toString("utf8"));
    const result = mediaActionRecordSchema.safeParse(parsed);
    if (!result.success) {
      throw new BridgeError("MEDIA_ACTION_UNKNOWN", `Media action ledger ${actionId} is corrupt`, {
        details: { actionId, issues: result.error.issues.map(issue => issue.message) },
      });
    }
    return result.data;
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError("MEDIA_ACTION_UNKNOWN", `Cannot read media action ledger ${actionId}`, { cause: error });
  }
}

export async function writeActionRecord(files: ToolFiles, record: MediaActionRecord): Promise<void> {
  await files.mkdir(".flowx/media-actions", true);
  await files.writeFile(actionLedgerPath(record.actionId), `${JSON.stringify(record, null, 2)}\n`);
}

export function makeActionRecord(input: {
  actionId: string;
  status: MediaActionStatus;
  attempt: number;
  fingerprint: string;
  mediaType: "image" | "video" | "audio";
  workflowId: string;
  workflowVersion: string;
  runId: string;
  stepId: string;
  providerId?: string;
  modelId?: string;
  outputDirectory: string;
  artifacts?: ArtifactRef[];
  error?: MediaActionError;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  completedAt?: string;
}): MediaActionRecord {
  return {
    schemaVersion: "1.0",
    actionId: input.actionId,
    status: input.status,
    attempt: input.attempt,
    fingerprint: input.fingerprint,
    mediaType: input.mediaType,
    workflowId: input.workflowId,
    workflowVersion: input.workflowVersion,
    runId: input.runId,
    stepId: input.stepId,
    providerId: input.providerId,
    modelId: input.modelId,
    outputDirectory: input.outputDirectory,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    submittedAt: input.submittedAt,
    completedAt: input.completedAt,
    artifacts: input.artifacts ?? [],
    error: input.error,
  };
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error
    && (error as { code?: unknown }).code === "ENOENT";
}
