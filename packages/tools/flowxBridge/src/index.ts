import type { ToolDefinition, ToolPlugin } from "@toonflow/tools-scaffold/runtime";
import { createLimiter } from "./concurrency.ts";
import { bridgeConfigSchema, parseBridgeConfig } from "./config.ts";
import { createMediaTools } from "./media.ts";
import { createMediaJobTools } from "./mediaJobs.ts";
import { createCanvasSyncTool } from "./canvasSync.ts";
import { createProcessMediaTool } from "./processMedia.ts";

const plugin: ToolPlugin = {
  validateConfig(config) {
    return bridgeConfigSchema.parse(config) as unknown as Record<string, unknown>;
  },
  createTools(context) {
    const config = parseBridgeConfig(context.config);
    const limiter = createLimiter(config.maxConcurrentMediaJobs);
    const running = new Map<string, AbortController>();
    const tools: ToolDefinition[] = [
      ...createMediaTools(context, config, limiter, running),
      ...createMediaJobTools(context, config, running),
    ];
    if (context.canvas && config.allowCanvasSync) {
      tools.push(createCanvasSyncTool(context, config));
    }
    const processMedia = createProcessMediaTool(context, config);
    if (processMedia) tools.push(processMedia);
    return tools;
  },
};

export default plugin;
