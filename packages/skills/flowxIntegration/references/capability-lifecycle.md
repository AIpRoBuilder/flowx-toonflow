# Capability 生命周期

## 1. 创建

```
create_workflow({ name: "comic_production", brief: "30 秒 AI 漫剧，先角色/分镜审核，再生成图片和视频" })
```

返回 `workflow_id`。复用已有 Capability 时先 `list_workflows` / `describe_workflow`，不要重复创建同名流程。

## 2. 构建

```
begin_build({ workflow_id, intent: "新增角色设计、分镜审核、镜头图片/视频和最终合成" })
```

返回 state 和 `next_tasks`。每个 task 有 `task_id` 和槽位要求。使用 `submit_task({ workflow_id, task_id, artifacts })` 提交内联产物：

- Requirement：`{ requirement: "<markdown>" }`
- Graph：`{ graph: { nodes: [...], edges: [...] } }`（JSON 对象）
- Node：`{ code: "<python>", test: "<pytest>", markdown?: "<doc>" }`

MCP 不接受文件路径占位符。提交后检查：

- `accepted`
- `findings`（含 `rule_id`、`message`、`remediation`）
- `test`
- `published`
- `next_tasks`

失败时按 findings 修复并重新提交受影响 task。不要绕过 Audit/Test Gate。

## 3. 完成检查

```
get_build_state({ workflow_id })
```

确认状态为完成、没有未解决错误、节点版本已发布。然后：

```
describe_workflow({ workflow_id })
```

记录每个 step 的 `step_id`、`input_mode`、输入 schema、示例和是否 `input_required`。这决定后续如何驱动 run。

## 4. 启动与驱动

```
run_service({ workflow_id })
run_step({ workflow_id, step_id, input, session_id })
```

- 首次调用可省略 `session_id`；用返回的 `session_id` 继续。
- `status="input_required"` 时读取 `awaiting`，完成媒体或用户确认后，用同一 `workflow_id`、`step_id`、`session_id` 再次调用。
- `status="completed"` 时读取 `final` 和 `events`。
- 不要用新的 `session_id` 偷偷重开一个 run；需要放弃时调用 `reset_session` 并明确告知用户。

## 5. 证据

```
get_run({ workflow_id, run_id: "latest" })
get_evidence({ workflow_id, run_id: "latest" })
```

Run journal 包含 run/session/version/status、`awaiting`、每 step 的 `status/title/card/is_final`。`card` 由工作流节点自定义，不能假设固定媒体结构；需要投影时从 `card`、最终输出和本次 ArtifactRef 中提取。

## 6. 定向演化

```
begin_evolve({ workflow_id, intent, scope: "node" | "graph", node?, update_requirement?, cascade: "revalidate" })
```

- `scope="node"`：拓扑冻结，只改指定节点实现。
- `scope="graph"`：可改拓扑；提供 `update_requirement=true` 时同步改 Requirement。
- 默认 `cascade="revalidate"`，让兼容的子节点只重新验证。
- 演化后重新走 `submit_task`、Audit/Test、`run_service`（FlowX 会替换运行中的服务）。

## 7. 失败处理

| 现象 | 处理 |
| --- | --- |
| Build findings | 按 `remediation` 改产物，重新提交 |
| Node test 失败 | 读取返回的 test log，修代码/测试 |
| Service 启动失败 | 读取 `get_evidence().service_log_tail`，不要手改发布文件 |
| `input_required` 但没有结构化 action | 根据 `awaiting` 和 `describe_workflow` 推导，记录推导依据 |
| Run failed | 用 `get_run` 找到失败 step，再决定重跑输入或 `begin_evolve` |
