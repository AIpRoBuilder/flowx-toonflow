# Architecture

## 1. Responsibility split

```mermaid
flowchart LR
  U[User] --> H[Toonflow Host Agent]
  H -->|FlowX MCP| F[FlowX Builder / Runtime]
  H -->|flowxBridge tools| T[Toonflow media + canvas + workspace]
  F -->|run journal / evidence| H
  T -->|ArtifactRef / Canvas nodes| H
  F -->|CanvasProjectionManifest| T
```

| Concern | Authority |
| --- | --- |
| Capability/workflow graph, node versions, build gates, runs, evidence | FlowX |
| Media providers, generated files, workspace paths, canvas nodes | Toonflow |
| Conversation, intent, approvals, action derivation | Toonflow Host Agent |
| Projection mapping rules | This repository's protocol |

The canvas is a projection, not a second workflow definition. FlowX files are never edited directly; Toonflow canvas
JSON is never edited directly.

## 2. Audited host APIs

The design uses the APIs that actually exist at the pinned Toonflow commit:

- `context.media.listModels()` and `generateImage/Video/Audio(request, signal)` return `GeneratedMedia[]`
  (`{ path, mimeType, mediaType }`, workspace-relative) only after the provider finishes.
- `context.canvas` is `{ id, tools, call({ name, args }, signal), getNodeLabel? }`. The guide's `currentCanvasId` is
  actually `id`.
- Canvas operations used: `getCanvas({ include: ["nodeTypes"] })`, `addNode`, `getCanvasNodes`, `getNodeTools`,
  `nodeTools`, `connectNodes`.
- Node functions are browser-side and permission-gated. The bridge treats a permission error as
  `NODE_TOOL_UNAVAILABLE`.
- `context.files` is the preferred workspace file API; `resolvePath`/`writeFile` remain compatibility entry points.
- Node media outputs are `{ dataType: "IMAGE"|"VIDEO"|"AUDIO", value: { url, mimeType } }`, where `url` is a
  workspace-relative path. Blob URLs are preview-only.

FlowX side:

- `run_step` returns `{ status, session_id, awaiting, final, events }`; `awaiting` currently contains only
  `stepId`, `title`, `prompt`.
- Run journal nodes contain `{ status, title, card, is_final }`; `card` is workflow-defined and opaque.
- `describe_workflow` exposes `input_mode` and examples.
- `begin_evolve` supports node/graph scope and fingerprint-based revalidation.

## 3. Media action lifecycle

```mermaid
stateDiagram-v2
  [*] --> prepared: validate + ledger
  prepared --> submitted: immediately before provider call
  submitted --> completed: provider returns files
  submitted --> failed: explicit provider error
  submitted --> unknown: abort/crash after submission
  completed --> [*]
  failed --> prepared: retryable + allowRetry + new attempt
  unknown --> [*]: manual/provider check only
  submitted --> cancel_requested: local abort requested
  cancel_requested --> unknown: provider may still finish
```

Rules enforced by the bridge:

- `actionId` is the idempotency key; the same key with a different request fingerprint is a conflict.
- `completed` returns the original artifact refs without re-calling the provider.
- `submitted` returns `running` only while this process owns the wait; after restart it becomes `unknown`.
- `failed` retries only when `error.retryable` and `allowRetry` are both true.
- `unknown` never auto-retries.
- The ledger is `.flowx/media-actions/<actionId>.json` and contains IDs, paths and errors only, never credentials.

Why not use a job id? `context.media` does not expose one. Claiming durable provider-job recovery would be false.

## 4. Canvas projection

```mermaid
sequenceDiagram
  participant H as Host Agent
  participant B as flowxBridge
  participant C as Toonflow Canvas
  H->>B: flowxSyncCanvas(manifest)
  B->>C: getCanvas(nodeTypes)
  B->>B: read .flowx/projection-registry/<canvas>.json
  B->>B: materialize metadata.inlineText
  loop each item
    B->>C: addNode(flowxArtifact) when missing
    B->>C: getNodeTools + nodeTools(node:setArtifact)
    B->>B: persist projectionId -> nodeId + fingerprint
  end
  B->>C: connectNodes for relations
  B-->>H: created/updated/unchanged/stale/failed
```

`kind: "workflow"` items use the `flowxWorkflow` node when it is installed; otherwise they fall back to a text
`flowxArtifact` node. All other kinds use `flowxArtifact`.

Idempotency:

- `projectionId` is the logical identity.
- A content fingerprint decides `unchanged` vs `update`.
- Missing registry nodes are re-created.
- Registry entries absent from the latest manifest are marked `stale`, not deleted.
- Cross-workflow ownership is a conflict.
- Partial failures are per item; retry only failed items.

Layout is a deterministic grid; users can move nodes afterwards. The bridge does not rename existing labels on update.

## 5. FlowX structured Host Action gap

The guide proposes an optional `awaiting.action`:

```json
{
  "kind": "host_tool_call",
  "tool": "flowxGenerateVideo",
  "action_id": "flowx_run_001_shot_003_a1",
  "arguments": {},
  "response_schema": {}
}
```

Current FlowX does not emit it. v1 therefore:

1. Reads `awaiting.stepId/title/prompt`.
2. Uses `describe_workflow` and the current run context to decide whether media is needed.
3. Derives a deterministic `actionId`.
4. Passes the completed ArtifactRef back to the same `workflow_id`/`step_id`/`session_id`.

A future backward-compatible FlowX patch can add `awaiting.action` without breaking this bridge; the skill already
prefers a structured action when one exists.

## 6. Build and distribution

- `flowxBridge` and both node packages are copied into a pinned Toonflow Bun workspace by
  `scripts/build-plugins.mjs`.
- Tool output is a single `.tool.js`; node output is a single `.umd.js`.
- The skill is copied as a directory into `data/skills/` or a workspace `skill/` directory.
- No Toonflow core patch is required.

## 7. Security boundaries

- Tool plugins are trusted server code; this bridge still validates every model-supplied path and argument.
- All paths are normalized to workspace-relative POSIX paths; absolute paths, schemes, backslashes and `..` are
  rejected.
- FlowX local paths are not passed to Toonflow; only Toonflow artifact refs are accepted as media inputs.
- Provider keys stay in Toonflow provider configuration and never enter prompts, ledgers, workflow output or canvas
  data.
- Canvas values persist only relative paths and MIME types.
- `flowxProcessMedia` is deliberately limited to `probe` and `concat`; it is not a general FFmpeg escape hatch.

## 8. Implementation phases

| Phase | Scope | State |
| --- | --- | --- |
| 0 | Audit + pinned upstream | Done |
| 1 | Tools + Skill + action ledger | Implemented; real provider run pending host validation |
| 2 | Artifact projection + registry | Implemented; real canvas run pending host validation |
| 3 | Workflow snapshot node | Implemented as a P1 display node |
| 4 | Durable provider jobs + targeted evolution UI | Not implemented; requires host/FlowX capabilities |
