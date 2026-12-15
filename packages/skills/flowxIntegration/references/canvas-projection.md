# 画布投影协议

## 原则

- FlowX Workflow 是执行逻辑的唯一权威来源。
- Toonflow Canvas 是视觉投影和创作操作空间，不是第二份 Workflow。
- 只投影有价值的中间产物、最终产物和可观察状态。
- 画布写入只通过 `context.canvas.call` 的结构操作与节点函数完成；禁止写 Canvas JSON 或 Vue Flow state。

## Manifest

```json
{
  "schemaVersion": "1.0",
  "integrationId": "flowx-toonflow",
  "workflowId": "comic_production",
  "workflowVersion": "v1",
  "runId": "run_001",
  "canvasId": "comic/canvas.json",
  "items": [
    {
      "projectionId": "comic.character_design",
      "sourceNodeId": "character_design",
      "label": "Character Design",
      "kind": "image",
      "status": "completed",
      "group": "characters",
      "order": 10,
      "summary": "Approved protagonist reference sheet.",
      "artifacts": [
        {
          "provider": "toonflow",
          "path": "flowx/comic/characters/character_001.png",
          "mimeType": "image/png",
          "mediaType": "image"
        }
      ]
    }
  ],
  "relations": [
    {
      "sourceProjectionId": "comic.shot_003_video",
      "targetProjectionId": "comic.storyboard",
      "relation": "derived_from"
    }
  ]
}
```

- `canvasId` 省略时使用当前绑定画布。
- `projectionId` 稳定、唯一、只含 `[A-Za-z0-9._-]`。
- `sourceNodeId` 保留 FlowX 节点/step 追溯。
- `status`：`pending | running | completed | failed | approved | stale`。
- `artifacts` 是工作区相对引用；不要放 Blob URL、绝对路径或大二进制。
- `order` 控制布局顺序；`group` 仅用于展示分组。

## 映射

| FlowX 内容 | kind |
| --- | --- |
| 角色/场景/道具图 | `image` |
| 分镜表、剧本、报告 | `text` |
| 结构化分镜 JSON | `json` |
| 镜头视频 / 最终视频 | `video` |
| 音频 | `audio` |
| Workflow 总览 | `workflow`：已安装 `flowxWorkflow` 时自动使用该节点，否则回退为 `flowxArtifact` 文本 |

内部 Python 步骤、校验步骤和临时中间值默认不建画布节点。

## 文本/JSON 传输

FlowX 本机文本不能直接交给 Toonflow 文件读取。两种方式：

1. 已经有 Toonflow 工作区文件：直接给 ArtifactRef。
2. 只有 FlowX 文本：把内容放入 `item.metadata.inlineText`（或 `inlineJson`），`artifacts` 留空。Bridge 会写入 `.flowx/artifacts/<workflowId>/<runId>/<projectionId>.<ext>`，再以该文件做投影。

`inlineText` 受 Bridge `maxInlineTextBytes` 限制；超限时先保存为文件或拆分。

## 幂等与冲突

- `.flowx/projection-registry/<canvas>.json` 保存 `projectionId → nodeId`。
- 已存在且内容指纹相同：`unchanged`。
- 内容变化：通过节点函数更新原节点。
- 节点被用户删除：重新创建节点。
- Manifest 中缺失、但 registry 中属于同一 workflow 的旧项：标记 `stale`，不删除。
- 同一 `projectionId` 属于不同 `workflowId`：`PROJECTION_CONFLICT`，不覆盖。
- 重复连接同一条边：Toonflow `connectNodes` 返回已有边，不重复创建。

## 关系方向

- `derived_from`：`sourceProjectionId` 依赖 `targetProjectionId`（target → source 连线）。
- `reference_asset`：source 使用 target 作为参考资产（target → source 连线）。
- `sequence`：source 在 target 之后（source → target 连线）。

Bridge 只连接 `flowxArtifact` 的 `in` 输入和与 source kind 对应的输出端口。

## 部分失败

`flowxSyncCanvas` 返回：

```json
{
  "created": ["..."],
  "updated": ["..."],
  "unchanged": ["..."],
  "stale": ["..."],
  "failed": [{ "projectionId": "...", "code": "...", "message": "..." }],
  "relations": { "failed": [] },
  "registryPath": ".flowx/projection-registry/..."
}
```

只重试 `failed` 项；不要因为一项失败重跑整个 Manifest。节点函数被用户禁用时返回 `NODE_TOOL_UNAVAILABLE`，应提示用户在画布顶部开启。

## 画布不可用

没有 `context.canvas` 时：

- 媒体生成和动作查询仍可用；
- `flowxSyncCanvas` 返回 `CANVAS_NOT_AVAILABLE`；
- 保留 FlowX run 结果和 Manifest，等用户打开画布后再同步；
- 不因画布不可用丢弃产物。
