# flowxBridge 工具插件

Toonflow 服务端工具插件，在 FlowX Host Agent 与 Toonflow 媒体、工作区和画布能力之间做桥接。

## 工具

- `flowxListMediaModels`
- `flowxGenerateImage` / `flowxGenerateVideo` / `flowxGenerateAudio`
- `flowxGetMediaAction` / `flowxCancelMediaAction` / `flowxGetArtifacts`
- `flowxSyncCanvas`
- `flowxProcessMedia`（只支持 `probe` / `concat`）

## 关键约束

- `actionId` 是幂等键；`completed` 才代表产物存在。
- 提交后丢失等待会记录为 `unknown`，不自动重试。
- 所有路径必须是 Toonflow 工作区相对路径。
- 画布只通过 `context.canvas` 工具和节点函数写入，不直接改 JSON。
- 不读取或返回 Provider API Key。

配置项在插件市场通过 `configRules` 表单填写，默认输出根目录为 `flowx`。
