<template>
  <nodeSkeleton v-bind="nodeProps">
    <div class="flowxWorkflow">
      <div class="workflowHeader">
        <el-tag :type="statusType" size="small" effect="light">{{ statusLabel }}</el-tag>
        <span class="workflowTitle">{{ snapshot?.workflowId || "未同步" }}</span>
      </div>
      <div v-if="snapshot" class="workflowMeta">
        <span v-if="snapshot.workflowVersion">version {{ snapshot.workflowVersion }}</span>
        <span v-if="snapshot.runId">· run {{ snapshot.runId }}</span>
      </div>
      <div v-if="snapshot?.currentStep" class="workflowStep">
        当前步骤：<strong>{{ snapshot.currentStep }}</strong>
      </div>
      <div v-if="snapshot" class="workflowCounts">
        <div><span>完成</span><strong>{{ snapshot.counts?.completed ?? 0 }}</strong></div>
        <div><span>运行</span><strong>{{ snapshot.counts?.running ?? 0 }}</strong></div>
        <div><span>等待</span><strong>{{ snapshot.counts?.waiting ?? 0 }}</strong></div>
        <div><span>失败</span><strong>{{ snapshot.counts?.failed ?? 0 }}</strong></div>
      </div>
      <div v-if="snapshot?.summary" class="workflowSummary">{{ snapshot.summary }}</div>
      <div v-if="snapshot?.evidenceHint" class="workflowEvidence">{{ snapshot.evidenceHint }}</div>
      <div v-if="!snapshot" class="workflowEmpty">等待 Host Agent 写入 FlowX run 快照</div>
    </div>
  </nodeSkeleton>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElTag } from "element-plus";
import { nodeSkeleton, useNode, z, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";

type WorkflowStatus = "idle" | "running" | "input_required" | "completed" | "failed" | "unknown";

interface WorkflowSnapshot {
  workflowId: string;
  workflowVersion?: string;
  runId?: string;
  status: WorkflowStatus;
  currentStep?: string;
  counts?: {
    completed?: number;
    running?: number;
    waiting?: number;
    failed?: number;
    blocked?: number;
    total?: number;
  };
  summary?: string;
  evidenceHint?: string;
  updatedAt: string;
}

defineOptions({
  inheritAttrs: false,
  handles: [
    { id: "in", type: "target", dataType: "*", label: "关系输入" },
    { id: "text", type: "source", dataType: "STRING", label: "状态摘要" },
  ] satisfies NodeHandle[],
});

const { node, nodeProps, outputs, nodeTools } = useNode({ label: "FlowX 工作流" });
const snapshot = computed(() => {
  const value = (node.data as Record<string, unknown>).flowxWorkflow;
  return value && typeof value === "object" ? value as WorkflowSnapshot : undefined;
});
const statusLabel = computed(() => {
  const labels: Record<WorkflowStatus, string> = {
    idle: "空闲",
    running: "运行中",
    input_required: "等待输入",
    completed: "已完成",
    failed: "失败",
    unknown: "未知",
  };
  return snapshot.value ? labels[snapshot.value.status] : "未同步";
});
const statusType = computed<"success" | "danger" | "info" | "warning">(() => {
  const status = snapshot.value?.status;
  if (status === "completed") return "success";
  if (status === "failed") return "danger";
  if (status === "idle") return "info";
  return "warning";
});

const countSchema = z.strictObject({
  completed: z.number().int().nonnegative().optional(),
  running: z.number().int().nonnegative().optional(),
  waiting: z.number().int().nonnegative().optional(),
  failed: z.number().int().nonnegative().optional(),
  blocked: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
});
const snapshotSchema = z.strictObject({
  workflowId: z.string().min(1).max(200),
  workflowVersion: z.string().min(1).max(100).optional(),
  runId: z.string().min(1).max(200).optional(),
  status: z.enum(["idle", "running", "input_required", "completed", "failed", "unknown"]),
  currentStep: z.string().max(200).optional(),
  counts: countSchema.optional(),
  summary: z.string().max(4000).optional(),
  evidenceHint: z.string().max(500).optional(),
});

function publish(next: WorkflowSnapshot): void {
  (node.data as unknown as Record<string, unknown>).flowxWorkflow = next;
  outputs.value.text = {
    dataType: "STRING",
    value: JSON.stringify({
      workflowId: next.workflowId,
      workflowVersion: next.workflowVersion,
      runId: next.runId,
      status: next.status,
      currentStep: next.currentStep,
      counts: next.counts,
      summary: next.summary,
    }),
  };
}

nodeTools.register({
  name: "setWorkflowSnapshot",
  description: "Set the displayed FlowX workflow/run snapshot. This does not execute or change the FlowX workflow.",
  parameters: snapshotSchema,
  execute(input) {
    const next: WorkflowSnapshot = { ...input, updatedAt: new Date().toISOString() };
    publish(next);
    return { ok: true, workflowId: next.workflowId, runId: next.runId ?? null };
  },
});
</script>

<style scoped>
.flowxWorkflow {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 240px;
  max-width: 380px;
  padding: 4px 2px;
}
.workflowHeader {
  display: flex;
  align-items: center;
  gap: 8px;
}
.workflowTitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}
.workflowMeta,
.workflowStep,
.workflowEvidence {
  color: var(--el-text-color-secondary);
  font-size: 11px;
}
.workflowCounts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.workflowCounts div {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 6px 4px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}
.workflowCounts span {
  color: var(--el-text-color-placeholder);
  font-size: 10px;
}
.workflowCounts strong {
  font-size: 15px;
}
.workflowSummary {
  max-height: 140px;
  overflow: auto;
  color: var(--el-text-color-regular);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
}
.workflowEmpty {
  padding: 14px 8px;
  border: 1px dashed var(--el-border-color);
  border-radius: 6px;
  color: var(--el-text-color-placeholder);
  font-size: 12px;
  text-align: center;
}
</style>
