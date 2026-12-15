# FlowX 工作流状态节点

在画布上展示一个 FlowX Capability / Workflow 的整体状态快照，不替代 FlowX 内部执行。

## 节点函数

- `setWorkflowSnapshot`：写入 workflowId、version、runId、状态、当前步骤、计数和摘要。

执行状态仍以 FlowX `get_run` / `get_evidence` 为准；本节点只保存展示快照。`flowxSyncCanvas` 不强制使用本节点，工作流总览可以在 P1 阶段由 Host Agent 单独创建。
