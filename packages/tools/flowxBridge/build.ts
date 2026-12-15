import { createToolConfig } from "@toonflow/tools-scaffold";

await createToolConfig({
  name: "flowxBridge",
  displayName: "FlowX Bridge",
  description: "Bridge FlowX media actions, artifact readback and canvas projection into Toonflow's configured providers and live canvas.",
  author: "AIpRoBuilder",
  github: "https://github.com/AIpRoBuilder/flowx-toonflow",
  prompt: `FlowX owns workflow logic, versions, runs and evidence. Toonflow owns media providers, workspace files and the canvas.
Use flowxListMediaModels before choosing a model, then flowxGenerateImage/Video/Audio with a stable actionId derived from workflowId, runId and stepId.
An action that is queued, running or unknown is not a generated artifact. Never resubmit the same logical action just because a call timed out; use flowxGetMediaAction and check the ledger first.
Only report completion when the result status is completed and artifact refs are returned. Artifact paths are Toonflow workspace-relative; never use blob:, http(s): or absolute paths.
Projection is selective: use flowxSyncCanvas for valuable images, videos, audio, storyboards or reports, not for every internal Python step. projectionId is stable across runs; re-sync updates nodes instead of duplicating them.
FlowX-generated text with no Toonflow file can be passed as item.metadata.inlineText; the bridge writes a workspace file and projects that file.
flowxProcessMedia is intentionally limited to probe and concat. New output names are preferred; use overwrite only when the user explicitly accepts it.`,
  configRules: [
    { type: "input", field: "outputRoot", title: "媒体输出根目录（工作区相对）", value: "flowx" },
    { type: "input", field: "defaultImageProviderId", title: "默认图片 Provider ID", value: "" },
    { type: "input", field: "defaultImageModelId", title: "默认图片 Model ID", value: "" },
    { type: "input", field: "defaultVideoProviderId", title: "默认视频 Provider ID", value: "" },
    { type: "input", field: "defaultVideoModelId", title: "默认视频 Model ID", value: "" },
    { type: "input", field: "defaultAudioProviderId", title: "默认音频 Provider ID", value: "" },
    { type: "input", field: "defaultAudioModelId", title: "默认音频 Model ID", value: "" },
    { type: "inputNumber", field: "maxConcurrentMediaJobs", title: "最大并发媒体任务", value: 2, props: { min: 1, max: 8 } },
    { type: "switch", field: "allowImage", title: "允许图片生成", value: true },
    { type: "switch", field: "allowVideo", title: "允许视频生成", value: true },
    { type: "switch", field: "allowAudio", title: "允许音频生成", value: true },
    { type: "switch", field: "allowFfmpeg", title: "允许 FFmpeg（probe/concat）", value: true },
    { type: "switch", field: "allowCanvasSync", title: "允许 FlowX 画布同步", value: true },
    { type: "switch", field: "markStaleNodes", title: "将缺失投影标记为 stale", value: true },
    { type: "input", field: "canvasNodeType", title: "画布产物节点类型", value: "flowxArtifact" },
    { type: "inputNumber", field: "canvasLayoutColumns", title: "画布投影列数", value: 3, props: { min: 1, max: 10 } },
    { type: "inputNumber", field: "maxHashBytes", title: "计算 SHA-256 的最大文件字节数", value: 8388608, props: { min: 0 } },
  ],
}, import.meta.url);
