# FlowX 产物节点

在 Toonflow 画布上展示经过 FlowX 投影的图片、视频、音频、文本或 JSON 产物。

## 端口

- 输入：`in`（`*`），用于表示产物关系。
- 输出：`text`（`STRING`）、`image`（`IMAGE`）、`video`（`VIDEO`）、`audio`（`AUDIO`）。

## 节点函数

- `setArtifact`：写入产物状态、标题、摘要、工作区相对 Artifact 引用，并更新对应输出。
- `setArtifactStatus`：只更新状态和摘要。
- `setArtifactTitle`：更新节点内显示的标题。

`flowxSyncCanvas` 通过 `projectionId` 幂等更新本节点。Blob URL、绝对路径和 FlowX 本机路径都不会被接受；文本/JSON 的大内容应保存在工作区文件中，只把路径写入节点状态。
