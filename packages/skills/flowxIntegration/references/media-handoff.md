# 媒体交接协议

## 职责

FlowX 决定“要生成什么”；Toonflow `flowxBridge` 使用宿主已配置的 Provider 真正生成并落盘。不要从 FlowX 节点直接调用 Provider URL，也不要把 API Key 传给 Toonflow。

## actionId

`actionId` 是幂等键，必须稳定：

```
flowx_<runId>_<stepId>_a<attempt>
```

- 只保留 `[A-Za-z0-9._-]`，长度不超过 128。
- 同一个逻辑请求重试时保持 actionId 不变；只有用户明确要求“再生成一版”或前一次已明确失败且允许重试时才增加 attempt。
- 不同 prompt、参考图、模型、输出目录必须使用不同 actionId；Bridge 会把同一 actionId 的不同请求判为冲突。

## Media Action

```json
{
  "actionId": "flowx_run_001_shot_003_a1",
  "workflowId": "comic_production",
  "workflowVersion": "v1",
  "runId": "run_001",
  "stepId": "generate_shot_videos",
  "mediaType": "video",
  "providerId": "toonflow",
  "modelId": "seedance-1",
  "prompt": "Rooftop jump, 5 seconds, consistent character design, {{ref 1}}",
  "outputDirectory": "flowx/comic/shots",
  "duration": 5,
  "resolution": "720p",
  "ratio": "16:9",
  "references": [
    {
      "provider": "toonflow",
      "path": "flowx/comic/characters/character_001.png",
      "mimeType": "image/png",
      "mediaType": "image"
    }
  ]
}
```

规则：

- `outputDirectory` 必须是工作区相对路径，并位于 Bridge 配置的 `outputRoot` 下。
- `references`、`firstFrame`、`lastFrame` 只接受 `provider="toonflow"` 的工作区文件。
- 首帧/尾帧必须是图片；图片动作只接受图片参考；音频动作只接受音频参考。
- 模型能力由 `flowxListMediaModels` 返回；不要猜测不存在的 duration/resolution/ratio/voice。
- `providerId` 与 `modelId` 要么都省略（使用默认模型），要么都提供。

工具：

| 工具 | 用途 |
| --- | --- |
| `flowxListMediaModels` | 列出可用模型和能力 |
| `flowxGenerateImage` | 图片 |
| `flowxGenerateVideo` | 视频 |
| `flowxGenerateAudio` | 音频 |
| `flowxGetMediaAction` | 查询账本 |
| `flowxCancelMediaAction` | 取消本地等待（不保证 Provider 取消） |
| `flowxGetArtifacts` | 按 actionId 或路径查询产物 |
| `flowxProcessMedia` | 严格限制的 probe / concat |

## 结果状态

```json
{
  "actionId": "flowx_run_001_shot_003_a1",
  "status": "completed",
  "artifacts": [
    {
      "provider": "toonflow",
      "path": "flowx/comic/shots/videoabc1230.mp4",
      "mimeType": "video/mp4",
      "mediaType": "video",
      "sizeBytes": 5242880,
      "sha256": "..."
    }
  ],
  "attempt": 1
}
```

- `queued`：已写入 prepared 账本，尚未确认提交。
- `running`：已提交，当前进程仍在等待。
- `completed`：Provider 完成且文件已落盘，ArtifactRef 有效。
- `failed`：Provider 明确失败；只有 `error.retryable=true` 且调用方显式 `allowRetry` 才可新 attempt。
- `cancelled`：已知未成功或已取消。
- `unknown`：提交后等待丢失/中断，Provider 可能仍在运行或已计费。**禁止自动重试**。

## 重试决策

```
completed         → 复用原结果
running           → 继续等待/查询，不重新提交
unknown           → 先 flowxGetMediaAction；仍未知则让用户核对 Provider 后台
failed + 可重试   → 新 attempt（保留同一 action 关联）
failed + 不可重试 → 修 prompt/参考/模型后使用新 actionId
```

## 恢复 FlowX Run

1. 保留原 `workflow_id`、`step_id`、`session_id`。
2. 把媒体结果整理为该等待步骤需要的输入（ArtifactRef 数组或结构化对象）。
3. 再次调用 `run_step`。
4. FlowX 继续执行并写入 run journal / evidence。
5. 用新的 `get_run` 结果更新画布投影。

## 取消

`flowxCancelMediaAction` 只中止当前进程的等待。`context.media` 不暴露 Provider 任务 id，因此无法保证 Provider 侧停止或退款。返回后仍应使用 `flowxGetMediaAction` 查询，并向用户说明不确定性。

## 合成

`flowxProcessMedia({ operation: "concat", inputs: [...], output: "flowx/comic/final.mp4", reencode: true })`：

- 输入必须在 Toonflow 工作区；
- 输出默认不允许覆盖；
- 成功后返回新的 ArtifactRef；
- 失败/取消时不要把声明的输出路径当作已生成文件。

跨系统媒体（FlowX 本机生成的文件）不能直接作为 Toonflow 输入；需要先实现明确的上传/传输，当前版本不假设共享文件系统。
