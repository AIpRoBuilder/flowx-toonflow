# comic_production Runbook

这是一条 Host Agent 可复现的端到端路径。

## 1. 构建

```text
create_workflow({ name: "comic_production", brief: <BRIEF.md> })
begin_build({ workflow_id, intent: "实现 BRIEF 中的角色设计、分镜审核、镜头图片/视频和最终合成" })
get_tasks({ workflow_id })
submit_task({ workflow_id, task_id, artifacts: { requirement: "..." } })
submit_task({ workflow_id, task_id, artifacts: { graph: { nodes: [...], edges: [...] } } })
submit_task({ workflow_id, task_id, artifacts: { code: "...", test: "..." } })   # 每个节点
get_build_state({ workflow_id })
describe_workflow({ workflow_id })
```

## 2. 启动

```text
run_service({ workflow_id })
run_step({ workflow_id, step_id: "analyze_script", input: { text: "<小说>" } })
```

## 3. 角色图

1. `run_step` 返回 `input_required`，`awaiting.stepId = "generate_character_refs"`。
2. 调用 `flowxListMediaModels({ mediaType: "image" })` 选择模型。
3. 调用 `flowxGenerateImage`：

```json
{
  "actionId": "flowx_run_001_generate_character_refs_a1",
  "workflowId": "comic_production",
  "workflowVersion": "v1",
  "runId": "run_001",
  "stepId": "generate_character_refs",
  "prompt": "...",
  "outputDirectory": "flowx/comic/characters",
  "ratio": "3:4",
  "metadata": { "projectionId": "comic.character_design" }
}
```

4. 得到 `status: "completed"` 和 ArtifactRef 后，用同一 `session_id` 恢复：

```text
run_step({
  workflow_id: "comic_production",
  step_id: "generate_character_refs",
  session_id: "<same>",
  input: { artifacts: [<ArtifactRef>] }
})
```

## 4. 分镜审核与画布

```text
flowxSyncCanvas({ manifest: <canvas-projection.example.json> })
```

用户调整意见后：

```text
run_step({ workflow_id, step_id: "approve_storyboard", session_id: "<same>", input: { approved: false, revision_notes: "..." } })
```

## 5. 镜头视频

对每个 shot 使用独立 actionId（包含 shot 编号），完成后回到同一 FlowX step。不要因为等待时间长而换 actionId 重新提交。

## 6. 局部重做

```text
begin_evolve({
  workflow_id: "comic_production",
  scope: "node",
  node: "generate_shot_videos",
  intent: "只调整 shot_003 的视频提示词和首帧参考"
})
```

重新构建、启动、生成 shot_003 的新 revision；其他已审核素材不覆盖。同步画布时复用原 `projectionId`，让节点更新而不是新建重复节点。

## 7. 最终合成

```text
flowxProcessMedia({
  operation: "concat",
  inputs: ["flowx/comic/shots/shot_001.mp4", "...", "flowx/comic/shots/shot_006.mp4"],
  output: "flowx/comic/final.mp4",
  mediaType: "video",
  reencode: true
})
```

确认返回的 ArtifactRef 存在后，再把它投影为最终视频节点，并向用户报告完成。
