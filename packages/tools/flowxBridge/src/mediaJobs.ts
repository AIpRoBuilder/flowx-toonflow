import type { ToolContext, ToolDefinition } from "@toonflow/tools-scaffold/runtime";
import type { BridgeConfig } from "./config.ts";
import { BridgeError } from "./errors.ts";
import { readActionRecord, writeActionRecord, type MediaActionRecord } from "./ledger.ts";
import { sha256Bytes, statSize } from "./artifacts.ts";
import {
  cancelMediaActionInputSchema,
  getArtifactsInputSchema,
  getMediaActionInputSchema,
} from "./schemas.ts";
import { createBridgeTool } from "./tooling.ts";
import type { MediaActionResult, MediaActionResultStatus } from "./types.ts";

function statusOf(record: MediaActionRecord): MediaActionResultStatus {
  if (record.status === "prepared") return "queued";
  if (record.status === "submitted" || record.status === "cancel_requested") return "running";
  if (record.status === "completed") return "completed";
  if (record.status === "failed") return "failed";
  if (record.status === "cancelled") return "cancelled";
  return "unknown";
}

function resultOf(record: MediaActionRecord, note?: string): MediaActionResult {
  return {
    actionId: record.actionId,
    status: statusOf(record),
    artifacts: record.artifacts,
    attempt: record.attempt,
    ...(record.error ? { error: record.error } : {}),
    ...(note ? { note } : {}),
  };
}

export function createMediaJobTools(
  context: ToolContext,
  _config: BridgeConfig,
  running: Map<string, AbortController>,
): ToolDefinition[] {
  return [
    createBridgeTool({
      name: "flowxGetMediaAction",
      label: "查询 FlowX 媒体动作",
      description: "Read the durable ledger entry for a FlowX media action. Use this after a timeout, abort or lost session instead of resubmitting the action.",
      schema: getMediaActionInputSchema,
      promptSnippet: "Query a FlowX media action by actionId; never infer completion from a lost call.",
      promptGuidelines: [
        "If the result is unknown or running, do not submit the same logical action again unless the user explicitly accepts the risk of duplicate billing.",
      ],
      async handler(input) {
        const record = await readActionRecord(context.files, input.actionId);
        if (!record) {
          return {
            actionId: input.actionId,
            status: "unknown",
            artifacts: [],
            error: {
              code: "MEDIA_ACTION_NOT_FOUND",
              message: "No ledger entry exists for this actionId. Check the FlowX step and the Toonflow workspace before retrying.",
              retryable: false,
            },
          } satisfies MediaActionResult;
        }
        return resultOf(record);
      },
    }),
    createBridgeTool({
      name: "flowxCancelMediaAction",
      label: "取消 FlowX 媒体动作",
      description: "Abort the in-process wait for a media action. This cannot guarantee provider-side cancellation or refund; the ledger becomes unknown when the wait was already submitted.",
      schema: cancelMediaActionInputSchema,
      promptSnippet: "Cancel only the local wait; verify provider state before retrying.",
      executionMode: "sequential",
      async handler(input) {
        const record = await readActionRecord(context.files, input.actionId);
        if (!record) {
          throw new BridgeError("MEDIA_ACTION_NOT_FOUND", `No ledger entry exists for ${input.actionId}`);
        }
        const controller = running.get(input.actionId);
        if (!controller) {
          return {
            actionId: input.actionId,
            status: statusOf(record),
            artifacts: record.artifacts,
            note: "No in-process wait is owned by this turn. Provider-side cancellation is unavailable; check Toonflow/provider state.",
          };
        }
        controller.abort(input.reason ?? "Cancelled by flowxCancelMediaAction");
        const updated: MediaActionRecord = {
          ...record,
          status: "cancel_requested",
          updatedAt: new Date().toISOString(),
          error: {
            code: "MEDIA_ACTION_UNKNOWN",
            message: "Cancellation was requested after submission. The provider may still finish; do not resubmit without checking.",
            retryable: false,
          },
        };
        try {
          await writeActionRecord(context.files, updated);
        } catch {
          // The abort was delivered; a ledger write failure does not change that fact.
        }
        return resultOf(updated, "Cancel requested for the local wait only; provider-side cancellation is not guaranteed.");
      },
    }),
    createBridgeTool({
      name: "flowxGetArtifacts",
      label: "查询 FlowX 产物",
      description: "Return artifact refs for a media action, or size/digest metadata for a workspace path.",
      schema: getArtifactsInputSchema,
      async handler(input) {
        if (input.actionId) {
          const record = await readActionRecord(context.files, input.actionId);
          if (!record) {
            throw new BridgeError("MEDIA_ACTION_NOT_FOUND", `No ledger entry exists for ${input.actionId}`);
          }
          return { actionId: record.actionId, status: statusOf(record), artifacts: record.artifacts };
        }
        const path = input.path!;
        const sizeBytes = await statSize(context.files, path);
        const result: Record<string, unknown> = { path, sizeBytes };
        if (sizeBytes <= 32 * 1024 * 1024) {
          result.sha256 = await sha256Bytes(await context.files.readFile(path));
        }
        return result;
      },
    }),
  ];
}
