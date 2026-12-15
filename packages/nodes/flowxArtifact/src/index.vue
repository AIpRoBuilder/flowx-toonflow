<template>
  <nodeSkeleton v-bind="nodeProps">
    <div class="flowxArtifact">
      <div class="artifactHeader">
        <el-tag :type="statusType" size="small" effect="light">{{ statusLabel }}</el-tag>
        <span class="artifactTitle">{{ state?.label || nodeProps.label }}</span>
      </div>
      <div v-if="state?.summary" class="artifactSummary">{{ state.summary }}</div>
      <el-alert v-if="previewError" :title="previewError" type="warning" :closable="false" show-icon />
      <div v-if="state?.kind === 'image' && previewUrl" class="artifactMedia">
        <img :src="previewUrl" alt="FlowX image artifact" />
      </div>
      <div v-else-if="state?.kind === 'video' && previewUrl" class="artifactMedia">
        <video :src="previewUrl" controls preload="metadata" />
      </div>
      <div v-else-if="state?.kind === 'audio' && previewUrl" class="artifactMedia">
        <audio :src="previewUrl" controls preload="metadata" />
      </div>
      <pre v-else-if="textPreview" class="artifactText">{{ textPreview }}</pre>
      <div v-else class="artifactEmpty">
        等待 flowxSyncCanvas 写入产物
      </div>
      <div v-if="primaryPath" class="artifactPath" :title="primaryPath">{{ primaryPath }}</div>
      <div v-if="state?.workflowId || state?.runId" class="artifactMeta">
        <span v-if="state?.workflowId">{{ state.workflowId }}</span>
        <span v-if="state?.workflowVersion">@{{ state.workflowVersion }}</span>
        <span v-if="state?.runId">· {{ state.runId }}</span>
      </div>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElAlert, ElTag } from "element-plus";
import { nodeSkeleton, useNode, z, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";

type FlowxArtifactKind = "image" | "video" | "audio" | "text" | "json" | "workflow";
type FlowxArtifactStatus = "pending" | "running" | "completed" | "failed" | "approved" | "stale";

interface FlowxArtifactRef {
  provider: "toonflow" | "flowx";
  assetId?: string;
  workspaceId?: string;
  path: string;
  mimeType: string;
  mediaType: "image" | "video" | "audio" | "text" | "json";
  sizeBytes?: number;
  sha256?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

interface FlowxArtifactState {
  projectionId?: string;
  workflowId?: string;
  workflowVersion?: string;
  runId?: string;
  sourceNodeId?: string;
  kind: FlowxArtifactKind;
  status: FlowxArtifactStatus;
  label?: string;
  summary?: string;
  artifacts: FlowxArtifactRef[];
  group?: string;
  order?: number;
  updatedAt: string;
}

defineOptions({
  inheritAttrs: false,
  handles: [
    { id: "in", type: "target", dataType: "*", label: "关系输入" },
    { id: "text", type: "source", dataType: "STRING", label: "文本" },
    { id: "image", type: "source", dataType: "IMAGE", label: "图片" },
    { id: "video", type: "source", dataType: "VIDEO", label: "视频" },
    { id: "audio", type: "source", dataType: "AUDIO", label: "音频" },
  ] satisfies NodeHandle[],
});

const { node, nodeProps, outputs, files, nodeTools: tools } = useNode({ label: "FlowX 产物" });
const workspaceFiles = files.getWorkspaceFiles();
const previewError = ref("");
const textPreview = ref("");

function isWorkspaceRelative(value: string): boolean {
  if (!value.trim() || value.startsWith("/") || value.includes("\\")) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  return !value.split("/").some(part => part === "" || part === "." || part === "..");
}

const workspacePathSchema = z.string().min(1).max(4096).refine(isWorkspaceRelative, "必须是工作区相对路径");
const artifactRefSchema = z.strictObject({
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
const statusSchema = z.enum(["pending", "running", "completed", "failed", "approved", "stale"]);
const setArtifactSchema = z.strictObject({
  projectionId: z.string().min(1).max(128).optional(),
  workflowId: z.string().min(1).max(200).optional(),
  workflowVersion: z.string().min(1).max(100).optional(),
  runId: z.string().min(1).max(200).optional(),
  sourceNodeId: z.string().min(1).max(200).optional(),
  kind: z.enum(["image", "video", "audio", "text", "json", "workflow"]),
  status: statusSchema,
  label: z.string().min(1).max(200).optional(),
  summary: z.string().max(4000).optional(),
  artifacts: z.array(artifactRefSchema).max(32).default([]),
  group: z.string().max(100).optional(),
  order: z.number().int().min(-100000).max(100000).optional(),
});

const state = computed(() => {
  const value = (node.data as Record<string, unknown>).flowxArtifact;
  return value && typeof value === "object" ? value as FlowxArtifactState : undefined;
});
const statusLabel = computed(() => {
  const labels: Record<FlowxArtifactStatus, string> = {
    pending: "等待中",
    running: "生成中",
    completed: "已完成",
    failed: "失败",
    approved: "已审核",
    stale: "已过期",
  };
  return state.value ? labels[state.value.status] : "未同步";
});
const statusType = computed<"success" | "danger" | "info" | "warning">(() => {
  const status = state.value?.status;
  if (status === "completed" || status === "approved") return "success";
  if (status === "failed") return "danger";
  if (status === "stale") return "info";
  return "warning";
});
const primaryPath = computed(() => state.value?.artifacts[0]?.path ?? "");
const primaryMedia = computed(() => {
  const current = state.value;
  if (!current) return undefined;
  if (current.kind !== "image" && current.kind !== "video" && current.kind !== "audio") return undefined;
  const artifact = current.artifacts[0];
  return artifact ? { url: artifact.path, mimeType: artifact.mimeType } : undefined;
});
const previewUrl = files.useFileUrl(primaryMedia, error => {
  previewError.value = error instanceof Error ? error.message : "媒体读取失败";
});

async function applyOutputs(current: FlowxArtifactState): Promise<void> {
  const artifact = current.artifacts[0];
  if (current.kind === "image") {
    outputs.value.image = artifact
      ? { dataType: "IMAGE", value: { url: artifact.path, mimeType: artifact.mimeType } }
      : undefined;
    return;
  }
  if (current.kind === "video") {
    outputs.value.video = artifact
      ? { dataType: "VIDEO", value: { url: artifact.path, mimeType: artifact.mimeType } }
      : undefined;
    return;
  }
  if (current.kind === "audio") {
    outputs.value.audio = artifact
      ? { dataType: "AUDIO", value: { url: artifact.path, mimeType: artifact.mimeType } }
      : undefined;
    return;
  }
  if (!artifact) {
    outputs.value.text = undefined;
    return;
  }
  try {
    const bytes = new Uint8Array(await workspaceFiles.read(artifact.path));
    const limit = 64 * 1024;
    const text = new TextDecoder().decode(bytes.subarray(0, limit));
    outputs.value.text = {
      dataType: "STRING",
      value: text + (bytes.byteLength > limit ? "\n…[truncated; read the artifact file for full content]" : ""),
    };
  } catch {
    outputs.value.text = { dataType: "STRING", value: `[artifact] ${artifact.path}` };
  }
}

watch(state, current => {
  if (current) void applyOutputs(current);
}, { immediate: true });

watch(() => {
  const current = state.value;
  if (!current || !["text", "json", "workflow"].includes(current.kind)) return "";
  return current.artifacts[0]?.path ?? "";
}, async path => {
  textPreview.value = "";
  previewError.value = "";
  if (!path) return;
  try {
    const bytes = new Uint8Array(await workspaceFiles.read(path));
    textPreview.value = new TextDecoder().decode(bytes.subarray(0, 8000));
  } catch (error) {
    previewError.value = error instanceof Error ? error.message : "文本读取失败";
  }
}, { immediate: true });

tools.register({
  name: "setArtifact",
  description: "Set the FlowX artifact state and concrete output exposed by this node.",
  parameters: setArtifactSchema,
  async execute(input) {
    const incompatible = input.artifacts.find(artifact => artifact.provider !== "toonflow");
    if (incompatible) {
      throw new Error(`Only Toonflow workspace artifacts can be displayed; got ${incompatible.provider}:${incompatible.path}`);
    }
    const next: FlowxArtifactState = { ...input, updatedAt: new Date().toISOString() };
    (node.data as unknown as Record<string, unknown>).flowxArtifact = next;
    await applyOutputs(next);
    return { ok: true, projectionId: next.projectionId ?? null };
  },
});

tools.register({
  name: "setArtifactStatus",
  description: "Update the FlowX artifact status and optional summary without replacing artifacts.",
  parameters: z.strictObject({
    status: statusSchema,
    summary: z.string().max(4000).optional(),
  }),
  execute(input) {
    const current = state.value;
    if (!current) throw new Error("No FlowX artifact state exists on this node yet");
    (node.data as unknown as Record<string, unknown>).flowxArtifact = {
      ...current,
      status: input.status,
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      updatedAt: new Date().toISOString(),
    };
    return { ok: true, status: input.status };
  },
});

tools.register({
  name: "setArtifactTitle",
  description: "Update the displayed title of this FlowX artifact.",
  parameters: z.strictObject({ title: z.string().trim().min(1).max(200) }),
  execute(input) {
    const current = state.value;
    if (!current) throw new Error("No FlowX artifact state exists on this node yet");
    (node.data as unknown as Record<string, unknown>).flowxArtifact = { ...current, label: input.title, updatedAt: new Date().toISOString() };
    return { ok: true, title: input.title };
  },
});
</script>

<style scoped>
.flowxArtifact {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 220px;
  max-width: 360px;
  padding: 4px 2px;
}
.artifactHeader {
  display: flex;
  align-items: center;
  gap: 8px;
}
.artifactTitle {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.artifactSummary {
  font-size: 12px;
  line-height: 1.45;
  color: var(--el-text-color-secondary);
  white-space: pre-wrap;
}
.artifactMedia img,
.artifactMedia video {
  width: 100%;
  max-height: 220px;
  object-fit: contain;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}
.artifactMedia audio {
  width: 100%;
}
.artifactText {
  margin: 0;
  max-height: 180px;
  overflow: auto;
  padding: 8px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.artifactEmpty {
  padding: 14px 8px;
  border: 1px dashed var(--el-border-color);
  border-radius: 6px;
  color: var(--el-text-color-placeholder);
  font-size: 12px;
  text-align: center;
}
.artifactPath {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--el-text-color-placeholder);
  font-size: 10px;
}
.artifactMeta {
  display: flex;
  gap: 4px;
  color: var(--el-text-color-placeholder);
  font-size: 10px;
}
</style>
