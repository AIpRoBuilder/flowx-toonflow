# comic_production Capability Brief

## 目标

根据用户提供的一段小说，制作 30 秒 AI 漫剧。先产出角色设计、场景设计和分镜，等待用户审核；审核通过后生成镜头图片与视频；最后合成并交付。

## 硬性要求

- 角色外观在分镜、图片、视频中保持一致。
- 每个镜头 = 一个视频提示词 + 一个视频产物；默认 5 秒。
- 审核前不批量生成视频。
- 只重做用户指定的镜头；其他已审核素材保持不变。
- 所有媒体生成通过 Toonflow `flowxBridge`，不直接配置 Provider Key。
- 画布只展示角色图、场景图、分镜、镜头视频、最终视频和工作流状态。

## 建议步骤

| step_id | 执行位置 | 输入 | 输出 | 投影 |
| --- | --- | --- | --- | --- |
| `analyze_script` | FlowX Python | 小说文本 | 结构化故事/角色/场景 | 不投影 |
| `extract_assets` | FlowX Python | 故事数据 | 角色、场景、道具清单 | 可选文本 |
| `generate_character_refs` | Host Action → `flowxGenerateImage` | 角色提示词 | 角色图 ArtifactRef | `image` |
| `create_storyboard` | FlowX Python | 故事 + 角色 | 分镜 JSON/Markdown | `text`/`json` |
| `validate_storyboard` | FlowX Python | 分镜 | 校验结果 | 不投影 |
| `approve_storyboard` | Host Agent / 用户 | 分镜摘要 | approved / revision_notes | Workflow 状态 |
| `generate_shot_images` | Host Action → `flowxGenerateImage` | 分镜 + 角色参考 | 每个 shot 的图片 | `image` |
| `generate_shot_videos` | Host Action → `flowxGenerateVideo` | 分镜 + 参考帧 | 每个 shot 的视频 | `video` |
| `evaluate_outputs` | FlowX Python + Host Agent | 视频 ArtifactRef | 质量报告 | `text` |
| `compose_final_video` | `flowxProcessMedia({operation:"concat"})` | 镜头视频 | 最终视频 ArtifactRef | `video` |

## 审核点

1. 故事/角色/场景摘要。
2. 分镜表（含每个镜头的画面、时长、对白、参考资产）。
3. 最终视频。

审核结果建议结构：

```json
{
  "approved": true,
  "approved_artifact_ids": ["comic.storyboard"],
  "revision_notes": "",
  "approved_by": "user",
  "approved_at": "2026-12-09T12:00:00Z"
}
```

## Action ID 约定

```
flowx_<runId>_<stepId>_a<attempt>
```

例如：`flowx_run_001_generate_shot_videos_shot_003_a1`。镜头级动作把 shot 编号放在 `metadata`，不要用随机 UUID 代替稳定逻辑键。
