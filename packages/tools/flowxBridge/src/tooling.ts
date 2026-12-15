import type { ToolDefinition } from "@toonflow/tools-scaffold/runtime";
import { z } from "zod";
import { toolError } from "./errors.ts";

export type ToolUpdate = Parameters<ToolDefinition["execute"]>[3];

export interface BridgeToolOptions {
  name: string;
  label: string;
  description: string;
  schema: z.ZodType;
  executionMode?: "parallel" | "sequential";
  promptSnippet?: string;
  promptGuidelines?: string[];
  handler: (input: any, signal: AbortSignal | undefined, onUpdate: ToolUpdate | undefined) => Promise<unknown>;
}

export function createBridgeTool(options: BridgeToolOptions): ToolDefinition {
  return {
    name: options.name,
    label: options.label,
    description: options.description,
    ...(options.promptSnippet ? { promptSnippet: options.promptSnippet } : {}),
    ...(options.promptGuidelines ? { promptGuidelines: options.promptGuidelines } : {}),
    parameters: z.toJSONSchema(options.schema, { io: "input", target: "draft-07" }),
    executionMode: options.executionMode ?? "parallel",
    async execute(_id, params, signal, onUpdate) {
      try {
        const input = options.schema.parse(params);
        const result = await options.handler(input, signal, onUpdate);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result ?? null) }],
          details: result ?? null,
        };
      } catch (error) {
        throw toolError(error);
      }
    },
  };
}
