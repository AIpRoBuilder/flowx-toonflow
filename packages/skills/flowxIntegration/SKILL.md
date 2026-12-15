---
name: flowxIntegration
description: 通过 FlowX MCP 构建、审核、运行和演化创作工作流，并用 Toonflow flowxBridge 工具生成媒体、查询动作和同步画布产物。用户在 Toonflow 中要求多步骤、可复用、需要审核或局部重做的漫剧/视频/图片创作流程时使用。
metadata:
  version: "0.1.0"
  displayName: FlowX 创作工作流集成
  author: AIpRoBuilder
  github: https://github.com/AIpRoBuilder/flowx-toonflow
---

# FlowX 创作工作流集成

## 角色

Toonflow Host Agent 是唯一的对话协调者。FlowX 负责工作流逻辑、版本、运行和证据；Toonflow 负责媒体 Provider、工作区文件和画布。

```
用户 → Toonflow Host Agent
        ├── FlowX MCP：构建 / 审核 / 运行 / 演化
        └── Toonflow flowxBridge：媒体生成 / 动作查询 / 画布同步
```

不要启动第二个“FlowX LLM Agent”，也不要手工用 `addNode`/`connectNodes` 搭建整套业务 DAG。业务执行图由 FlowX 编译，画布只展示有价值的产物和工作流状态。

## 何时使用

满足任一条件时优先创建或复用 FlowX Capability：

- 任务包含多个阶段、需要明确质量检查或测试；
- 用户要求“先分镜/角色让我审核，再生成图片和视频”；
- 需要局部重做某个镜头、节点或 Graph；
- 同一套流程会重复使用、需要版本和运行证据。

单张图片、单次提示词改写等一次性小任务直接用 Toonflow 已有能力，不必创建 Capability。

## 构建流程

1. `create_workflow(name, brief)` 创建或复用 Capability。
2. `begin_build(workflow_id, intent)`，读取 `next_tasks`。
3. 按 Requirement → Graph → Node 的顺序生成内联文本产物，用 `submit_task` 提交；Graph 用 JSON 对象。
4. 读取 `findings` / `test` / `published`，修复后继续，直到 `get_build_state` 报告完成。
5. `describe_workflow` 检查每个 step 的 `input_mode`、输入格式和示例。
6. `run_service` 启动已发布版本。不要直接写 FlowX 发布目录或伪造 published version。

需要修改已构建流程时使用 `begin_evolve`，不要编辑 FlowX 文件：

- 只改某个 step 的实现：`scope="node"`；
- 改步骤拓扑/要求：`scope="graph"`；
- 未受影响的子节点交给 FlowX 的 fingerprint/revalidation 机制复用。

## 运行与媒体交接

`run_step` 返回 `status`、`session_id`、`awaiting`、`final`、`events`。

- `status="input_required"` 时，读取 `awaiting.stepId/title/prompt`，结合 `describe_workflow` 和本次 run 的上下文判断是否需要 Toonflow 媒体动作或用户确认。
- 当前 FlowX 版本没有结构化的 `awaiting.action`。需要媒体时，由你构造 Media Action，并生成稳定的 `actionId`：
  `flowx_<runId>_<stepId>_a<attempt>`，只保留 `[A-Za-z0-9._-]`。
- 调用 `flowxGenerateImage` / `flowxGenerateVideo` / `flowxGenerateAudio` 前，先用 `flowxListMediaModels` 确认可用模型；未指定模型时使用 Bridge 默认配置。
- 只有 `status="completed"` 且返回 ArtifactRef 才算生成完成。`queued`、`running`、`unknown` 都不是产物。
- 超时、断线、会话丢失时先调用 `flowxGetMediaAction({ actionId })`。不要因为一次调用失败就换一个新 actionId 重新生成，避免重复计费。
- 恢复同一个 FlowX Run 时，使用相同的 `workflow_id`、`step_id`、`session_id` 和 `actionId`，把结构化结果作为同一等待步骤的输入交回。
- 已审核产物视为不可变。修改时创建新的 Artifact/revision，不覆盖已审核文件。

详细协议见 [media-handoff.md](references/media-handoff.md)。

## 画布投影

1. 从 FlowX `get_run` / `get_evidence` 和本次 ArtifactRef 汇总 Projection Manifest。
2. 只投影角色/场景图、分镜、镜头视频、音频、最终视频、报告和工作流状态；内部 Python 步骤默认不建节点。
3. `projectionId` 在同一 Capability 内稳定；再次同步同一 Manifest 应更新节点，不重复创建。
4. 文本/JSON 若还没有 Toonflow 工作区文件，放入 `item.metadata.inlineText`，Bridge 会写文件并引用；不要传 FlowX 本机绝对路径。
5. 调用 `flowxSyncCanvas({ manifest })`。部分失败时只重试失败项；缺失的旧投影标为 `stale`，不自动删除用户可能已修改的节点。
6. 同一 `projectionId` 属于不同 `workflowId` 时拒绝覆盖，除非用户明确要求新的命名空间。

画布节点函数需要用户在画布顶部允许；若返回 `NODE_TOOL_UNAVAILABLE`，提示用户开启 `flowxArtifact` 的节点函数，不要把拒绝当成生成失败。

详细规则见 [canvas-projection.md](references/canvas-projection.md)。

## 审核与演化

- 需要用户决定时，FlowX 返回 `input_required` 或用户审核步骤。向用户展示分镜、角色或视频预览，并结构化记录 `approved`、`revision_notes`、`approved_artifact_ids`。
- 用户要求只重做某个镜头时，定位对应 FlowX step / node，优先重跑已允许的输入；需要改代码或拓扑时用 `begin_evolve`。
- 修改后生成新 Artifact 和新投影 revision；其他已审核素材保持不变。
- 不要覆盖用户手工创建或手工修改的画布节点。

## 安全底线

- 不把 Provider API Key、Cookie、Token 写入提示词、Workflow、Canvas JSON 或产物路径。
- 只使用 Toonflow 工作区相对路径；拒绝绝对路径、`..`、`blob:`、`http(s):`。
- 不把“任务已提交”报告成“视频已生成”。
- 不因媒体超时自动重试；先查账本/Provider 状态。
- 不直接编辑 Toonflow 画布 JSON、Vue Flow 状态或 FlowX 发布文件。
- 不假设 FlowX Python Runtime 与 Toonflow Server 共享文件系统。

## 参考

- [Capability 生命周期](references/capability-lifecycle.md)
- [媒体交接协议](references/media-handoff.md)
- [画布投影协议](references/canvas-projection.md)
