import type { ToolContext, ToolDefinition } from "@toonflow/tools-scaffold/runtime";
import type { BridgeConfig } from "./config.ts";
import { BridgeError, asBridgeError } from "./errors.ts";
import { fileArtifact } from "./artifacts.ts";
import { processMediaInputSchema, type ProcessMediaInput } from "./schemas.ts";
import { createBridgeTool } from "./tooling.ts";

function mimeForOutput(output: string, mediaType: "video" | "audio"): string {
  const extension = output.toLowerCase().split(".").pop() ?? "";
  if (mediaType === "audio") {
    if (extension === "wav") return "audio/wav";
    if (extension === "ogg" || extension === "oga") return "audio/ogg";
    if (extension === "m4a" || extension === "mp4") return "audio/mp4";
    if (extension === "flac") return "audio/flac";
    return "audio/mpeg";
  }
  if (extension === "webm") return "video/webm";
  if (extension === "mov") return "video/quicktime";
  return "video/mp4";
}

function sanitizeProbe(data: any): Record<string, unknown> {
  const format = data?.format && typeof data.format === "object" ? data.format : {};
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  return {
    format: {
      formatName: format.format_name,
      duration: format.duration,
      size: format.size,
      bitRate: format.bit_rate,
    },
    streams: streams.slice(0, 32).map((stream: any) => ({
      index: stream.index,
      type: stream.codec_type,
      codec: stream.codec_name,
      width: stream.width,
      height: stream.height,
      duration: stream.duration,
      sampleRate: stream.sample_rate,
      channels: stream.channels,
    })),
  };
}

function escapeConcatPath(path: string): string {
  return path.replace(/'/g, "'\\''");
}

export async function executeProcessMedia(
  context: ToolContext,
  config: BridgeConfig,
  input: ProcessMediaInput,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!config.allowFfmpeg) {
    throw new BridgeError("FFMPEG_DISABLED", "FFmpeg processing is disabled by flowxBridge configuration");
  }
  if (!context.ffmpeg) {
    throw new BridgeError("FFMPEG_UNAVAILABLE", "FFmpeg is not available in this Toonflow host");
  }
  for (const path of input.inputs) {
    try {
      await context.files.access(path);
    } catch (error) {
      throw new BridgeError("PROCESS_INPUT_INVALID", `Input does not exist in the Toonflow workspace: ${path}`, {
        cause: error, details: { path },
      });
    }
  }
  if (input.operation === "probe") {
    try {
      const ffmpeg = await context.ffmpeg(signal);
      const data = await new Promise<unknown>((resolve, reject) => {
        ffmpeg.ffprobe(input.inputs[0]!, (error: Error | null, probe: unknown) => {
          if (error) reject(error);
          else resolve(probe);
        });
      });
      return { operation: "probe", input: input.inputs[0], ...sanitizeProbe(data) };
    } catch (error) {
      throw asBridgeError(error, "FFMPEG_UNAVAILABLE");
    }
  }

  if (!input.output) {
    throw new BridgeError("PROCESS_INPUT_INVALID", "concat requires an output path");
  }
  const output = input.output;
  const mediaType = input.mediaType ?? (["mp3", "wav", "ogg", "m4a", "flac"].includes(output.split(".").pop()!.toLowerCase()) ? "audio" : "video");
  let outputExists = false;
  try {
    await context.files.access(output);
    outputExists = true;
  } catch {
    outputExists = false;
  }
  if (outputExists && !input.overwrite) {
    throw new BridgeError("PROCESS_OUTPUT_EXISTS", `Output already exists: ${output}. Pass overwrite=true only when intentional.`, {
      details: { output },
    });
  }
  const outputDirectory = output.split("/").slice(0, -1).join("/");
  if (outputDirectory) await context.files.mkdir(outputDirectory, true);

  const tempDirectory = ".flowx/tmp";
  await context.files.mkdir(tempDirectory, true);
  const listPath = `${tempDirectory}/concat-${crypto.randomUUID()}.txt`;
  const absoluteInputs: string[] = [];
  for (const path of input.inputs) absoluteInputs.push(await context.resolvePath(path));
  await context.files.writeFile(listPath, `${absoluteInputs.map(path => `file '${escapeConcatPath(path)}'`).join("\n")}\n`);
  const absoluteList = await context.resolvePath(listPath);
  const absoluteOutput = await context.resolvePath(output);
  let command: any;
  try {
    const ffmpeg = await context.ffmpeg(signal);
    command = ffmpeg(absoluteList).inputOptions(["-f", "concat", "-safe", "0"]);
    if (input.reencode) command.videoCodec("libx264").audioCodec("aac");
    else command.outputOptions(["-c", "copy"]);
    command.outputOptions([input.overwrite ? "-y" : "-n"]);
    const onAbort = () => {
      try {
        command?.kill?.("SIGKILL");
      } catch {
        // The running command may already have exited.
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await new Promise<void>((resolve, reject) => {
        command
          .on("error", (error: Error) => reject(error))
          .on("end", () => resolve())
          .save(absoluteOutput);
      });
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  } catch (error) {
    throw asBridgeError(error, "FFMPEG_UNAVAILABLE");
  } finally {
    try {
      await context.files.remove(listPath);
    } catch {
      // Best-effort cleanup; a leftover concat list contains paths but no media bytes.
    }
  }
  signal?.throwIfAborted();
  const artifact = await fileArtifact(context.files, output, mimeForOutput(output, mediaType), mediaType, config.maxHashBytes);
  return { operation: "concat", output: artifact };
}

export function createProcessMediaTool(context: ToolContext, config: BridgeConfig): ToolDefinition | undefined {
  if (!context.ffmpeg) return undefined;
  return createBridgeTool({
    name: "flowxProcessMedia",
    label: "处理 Toonflow 媒体",
    description: "Probe a workspace media file or concatenate same-format inputs into one file. This is a deliberately small, typed FFmpeg surface for FlowX composition steps.",
    schema: processMediaInputSchema,
    executionMode: "sequential",
    promptSnippet: "Probe or concatenate Toonflow workspace media; use new output names and verify the file exists before reporting completion.",
    promptGuidelines: [
      "This tool supports only probe and concat. Do not expect arbitrary FFmpeg arguments.",
      "Provide workspace-relative inputs and output. Use overwrite=true only after the user explicitly accepts replacing the file.",
      "For concat, all inputs should share compatible codecs; set reencode=true when a uniform H.264/AAC MP4 is required.",
    ],
    async handler(input, signal) {
      return executeProcessMedia(context, config, input, signal);
    },
  });
}
