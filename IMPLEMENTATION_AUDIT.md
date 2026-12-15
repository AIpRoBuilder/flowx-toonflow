# Implementation Audit

Audited on 2026-12-09 against pinned upstream checkouts:

| Repository | Branch | Commit | Commit date |
| --- | --- | --- | --- |
| `HBAI-Ltd/Toonflow-app` | `master` | `4c38a988cf15864603b322baa1cf23be2e4f1bad` | 2026-12-08 |
| `AIpRoBuilder/FlowX` | `main` | `f03defcb50254fa73c431fa0df2a6b8ad3a6279f` | 2026-12-07 |

The pinned revisions are recorded in `upstream/toonflow.lock.json`; build scripts refuse a different checkout unless
`ALLOW_TOONFLOW_DRIFT=1` is set.

## 1. Toonflow plugin APIs

### Tools

Source: `packages/toolScaffold/src/runtime.ts`, `packages/toolScaffold/readme.md`, `apps/server/src/agent/tools/index.ts`.

- A tool package exports a `ToolPlugin` from `src/index.ts`:
  ```ts
  interface ToolPlugin {
    validateConfig(config: Record<string, unknown>): Record<string, unknown>;
    createTools(context: ToolContext): ToolDefinition[] | Promise<ToolDefinition[]>;
  }
  ```
- `build.ts` calls `createToolConfig(metadata, import.meta.url)` from `@toonflow/tools-scaffold`.
  Metadata includes `name`, `displayName`, `description`, optional `prompt`, `configRules` (JSON `Rule[]`),
  `author`, `github`. Version comes from the package's `package.json`.
- Tools are built with Bun to `build/tools/<name>.tool.js` (single file). In development
  `NODE_ENV=dev bun run --filter './packages/tools/*' build` also copies to `data/tools/`.
- A `ToolDefinition` uses:
  - `name`, `label?`, `description`
  - optional `promptSnippet`, `promptGuidelines`
  - `parameters`: a Draft-07 JSON Schema (existing plugins use
    `z.toJSONSchema(schema, { io: "input", target: "draft-07" })`)
  - optional `executionMode: "parallel" | "sequential"`
  - `execute(toolCallId, params, signal, onUpdate, context)` returning
    `{ content: [{ type: "text", text }], details }`
- `onUpdate` receives the same `{ content, details }` shape and is suitable for progress; it is not the final result.
- Tool names must be lower camel case and globally unique in a turn.

### Tool context actually provided

Source: `apps/server/src/agent/tools/index.ts`, `packages/toolScaffold/src/runtime.ts`.

| Capability | Actual API | Audit notes |
| --- | --- | --- |
| Media | `context.media.listModels()`, `.generateImage(request, signal)`, `.generateVideo(...)`, `.generateAudio(...)` | Returns `GeneratedMedia[]` **after** the provider finishes. No `assetId`, no long-running job handle, no durable task id exposed to tools. |
| Generated media | `{ path, mimeType, mediaType }` | `path` is workspace-relative; written to `request.outputDirectory` (default `assets/generated`). |
| Media references | `{ path, mimeType }` | Workspace-relative paths; the host validates the workspace and reads them. |
| Media model catalog | `MediaModel[]` | Includes `providerId`, `modelId`, `type`, labels, image sizes/ratios, video duration/resolution map, audio capabilities. No secrets. |
| Canvas | `context.canvas.id`, `.tools`, `.call({ name, args }, signal)`, optional `.getNodeLabel` | The guide's `currentCanvasId` does **not** exist; the field is `id`. |
| Files | `context.files.*` | New code should use `files` (`readFile`, `stat`, `writeFile`, `mkdir`, `remove`, ...). `resolvePath` and `writeFile` remain as compatibility entry points. |
| FFmpeg | `context.ffmpeg(signal?)` | Returns a workspace-bound fluent-ffmpeg factory. It is not a sandbox for indirect file access. |
| Question | `context.question.ask(toolCallId, request, signal)` | Only for genuine user questions; normal coordination belongs to the Host Agent. |
| Skills | `context.skills.*` | Skill listing/read/write, not execution. |
| Workspace | `context.cwd` | Absolute host path. Never expose or persist it as a cross-process path. |

### Canvas operations

Source: `packages/tools/canvas/src/runtime.ts`, `apps/web/src/pages/workspace/panels/canvas/useCanvasTools.ts`.

Relevant operations exposed through `context.canvas.call`:

- Read: `getCanvas` (optionally `include: ["nodeTypes"]`), `findCanvasNodes`, `getCanvasNodes`, `getCanvasEdges`,
  `getNodeTools`.
- Structural changes: `addCanvas`, `switchCanvas`, `renameCanvas`, `addNode`, `deleteNodes`, `moveNodes`,
  `renameNodes`, `connectNodes`, `deleteEdges`, `selectNodes`, `arrangeCanvas`, `fitCanvas`.
- Node functions: `nodeTools` with `{ canvasId?, nodeId, name: "node:<fn>", args }`.

Important details:

- `addNode` requires `{ type, position, label? }`; `type` must come from
  `getCanvas({ include: ["nodeTypes"] })` and available node types equal the node plugin names.
- Node functions are registered by the node only in the browser; `nodeTools` requires the user to allow that function
  in the canvas "node tools" permissions. `isNodeToolAllowed` currently auto-allows image/video/audio generation
  tools and requires explicit permission for other node functions.
- `connectNodes` reuses existing identical edges (`isNew: false`), so repeated sync is naturally idempotent for edges.
- All canvas calls eventually use the live Vue Flow instance and the normal save flow. Direct JSON edits are not an
  option and were not used.

### Nodes

Source: `packages/nodeScaffold/readme.md`, `packages/nodes/imageNode/*`.

- Node packages live in `packages/nodes/<name>` and build to `build/nodes/<name>.umd.js` via
  `createNodeConfig({ name, displayName, author, github }, import.meta.url)`.
- The VueFlow node type is the `name` in `createNodeConfig`.
- `useNode()` returns `node`, `nodeProps`, `handles`, `outputs`, `nodeTools`, `files`, `config`, etc.
- Output ports use data types `STRING`, `INT`, `FLOAT`, `BOOLEAN`, `IMAGE`, `MASK`, `VIDEO`, `AUDIO`, ...
  Media values are `{ url: "<workspace-relative path>", mimeType }`.
- `files.useFileUrl(mediaRef, onError)` produces a temporary preview URL. Blob URLs must never be persisted.
- Node tools are registered with `nodeTools.register({ name, description, parameters: <Zod>, execute })`.
- Node data is persisted in `node.data`; outputs are persisted in `node.data.outputs`. Large text should live in a
  workspace file and be referenced, not embedded wholesale in canvas JSON.

### Skills

Source: `packages/skills/canvas/SKILL.md`, `packages/skills/workflow/SKILL.md`.

- A skill is a directory containing `SKILL.md` with YAML frontmatter: `name`, `description`, and `metadata`
  (`version`, `displayName`, `author`, `github`).
- Skills are copied into `data/skills/` or the workspace `skill/` directory. They do not grant tools or execute code.

### Build constraints

- `packages/toolScaffold` and `packages/nodeScaffold` are `"private": true` and depend on `workspace:*`.
  They are not installable from npm.
- Therefore this repository does not vendor or reimplement the Toonflow runtime. It is built from a pinned Toonflow
  checkout by copying the plugin packages into that workspace and running its Bun scripts.
- Bun is required for the real build. The bridge and both nodes were built and typechecked successfully against the
  pinned checkout with Bun 1.4.5 (`bun build.ts`, `tsc`, `vue-tsc --noEmit`). Schema and protocol tests also run with
  Node/Python without Bun.

## 2. FlowX interfaces

Source: `packages/mcp/flowx_mcp/server.py`, `packages/sdk/flowx_sdk/client.py`,
`packages/core/flowx_core/service/manager.py`, `packages/core/flowx_core/service/run_journal.py`,
`docs/DYNAMIC_WORKFLOW.md`.

### MCP tools

| Tool | Actual parameters (highlights) | Returns |
| --- | --- | --- |
| `create_workflow` | `name?`, `brief` | `{ workflow_id, next_action }` |
| `begin_build` | `workflow_id`, `intent`, `target?`, `stages?`, `runtime_evidence?`, `smoke_test?` | build state + `next_tasks` |
| `begin_evolve` | `workflow_id`, `intent`, `scope: "graph"|"node"`, `node?`, `update_requirement?`, `cascade?` | revision state + tasks |
| `get_build_state` | `workflow_id` | stages, per-node status, open tasks, errors |
| `get_tasks` | `workflow_id`, `compact?` | open contract tasks |
| `submit_task` | `workflow_id`, `task_id`, `artifacts` | accepted/findings/test/published/next tasks |
| `describe_workflow` | `workflow_id` | purpose, per-step description, input format, `input_mode`, examples |
| `run_service` | `workflow_id` | service status + base URL |
| `run_step` | `workflow_id`, `step_id`, `input?`, `session_id?`, `file_path?`, `timeout?` | `{ status, session_id, awaiting, final, events }` |
| `get_run` | `workflow_id`, `run_id = "latest"` | run journal |
| `get_evidence` | `workflow_id`, `run_id = "latest"` | `{ run, service_log_tail, errors }` |

`submit_task` only accepts inline text artifacts (`requirement`, `graph`, `code`, `test`, optional `markdown`),
never file paths through MCP.

### `run_step` and `awaiting`

`ServiceManager.run_step` returns:

```json
{
  "workflow_id": "...",
  "session_id": "...",
  "step_id": "...",
  "status": "input_required",
  "awaiting": { "stepId": "...", "title": "...", "prompt": "..." },
  "final": {},
  "events": []
}
```

The run journal (`runs/<run_id>/run.json`) records:

- `run_id`, `session_id`, `workflow_version`, `status` (`running`, `input_required`, `completed`, `failed`, `cancelled`)
- `awaiting`: only `{ stepId, title, prompt }`
- `nodes`: per-step `{ status, title, card, is_final, updated_at }`

`step_card` events carry an arbitrary JSON `card` object chosen by the generated node. There is no standardized
media card or projection schema in the current runtime.

### Gap: structured Host Action

The current FlowX runtime does **not** emit `awaiting.action`. The guide's proposed `host_tool_call` payload is a
future, backward-compatible extension. This first version therefore:

- keeps FlowX core unmodified;
- has the Toonflow Host Agent derive a structured media action from `awaiting.stepId/title/prompt` plus the workflow's
  `describe_workflow` input schema and prior run context;
- stores the derived action under a deterministic `actionId` so retries remain idempotent;
- documents the optional `awaiting.action` extension in `docs/ARCHITECTURE.md` for a later FlowX patch.

## 3. Canvas node mapping decisions

| FlowX content | First-version mapping |
| --- | --- |
| Internal Python/analysis steps | Not mapped; visible through FlowX `get_run` only |
| Character/scene images | `flowxArtifact` node (`image`) |
| Storyboard/script/report text | `flowxArtifact` node (`text`/`json`) |
| Shot videos | `flowxArtifact` node (`video`) |
| Audio | `flowxArtifact` node (`audio`) |
| Final composition | `flowxArtifact` node (`video`) |
| Workflow summary | `flowxWorkflow` node |

Native Toonflow image/video nodes are intentionally not targeted in v1: their write tools and output schemas are
plugin-internal and may change. `flowxArtifact` gives this integration a controlled, persistent write surface.

## 4. Media durability and status

`context.media.generateVideo` is a promise that resolves after the file is written. It does not expose a provider task
id or a resume/cancel primitive. Consequently:

- The bridge writes an action ledger under `.flowx/media-actions/<actionId>.json`.
- It marks the action `submitted` immediately before calling the provider.
- On success it records artifacts; on a crash or abort after submission it records `unknown` rather than pretending the
  action failed or retrying it.
- A repeated `actionId`:
  - returns the original result if `completed`;
  - reports `running` if the same process still owns it;
  - returns `unknown` if the ledger says it was submitted but no in-process handle remains;
  - allows a retry only when the prior action is `prepared` or explicitly failed with `retryable: true` and the caller
    passes `allowRetry: true`.
- `flowxGetMediaAction` is the readback path. `flowxCancelMediaAction` can only abort an in-process wait; it cannot
  guarantee provider-side cancellation. The tool reports this honestly.

## 5. Security boundaries confirmed

- Tool plugins run in the Bun server process and are trusted code, not a sandbox.
- `context.files` and `resolvePath` enforce workspace boundaries; the bridge still normalizes every path and rejects
  absolute paths, `..`, backslashes, URL schemes, and non-workspace artifacts.
- Media references from FlowX are not accepted unless `provider === "toonflow"`; FlowX local absolute paths are never
  passed to Toonflow.
- No provider API key is read, stored, logged, or returned by the bridge. Media generation reuses Toonflow's
  configured providers.
- Canvas values persist workspace-relative paths and MIME types only. Blob URLs are preview-only.
- The bridge never writes canvas JSON or Vue Flow state directly.

## 6. Deliverables and remaining risks

Delivered in this repository:

- `flowxBridge.tool.js` source (media generation, action ledger, artifact readback, FFmpeg probe/concat, canvas sync)
- `flowxArtifact.umd.js` source (real media/text artifact node with node tools)
- `flowxWorkflow.umd.js` source (workflow/run status snapshot node, P1)
- `flowxIntegration` skill and protocol references
- JSON Schemas, examples, contract tests, and build/install scripts

Risks / follow-ups:

- Real provider calls, canvas sync, and node UMD loading require a Toonflow host with configured providers and an
  enabled canvas tool. These cannot be validated in this repository alone.
- The build/typecheck were verified against commit `4c38a988`; a different Toonflow checkout requires re-auditing and
  `ALLOW_TOONFLOW_DRIFT=1`.
- FlowX `awaiting.action` remains a proposed core extension; the first version relies on Host Agent interpretation.
- Canvas node tools must be enabled by the user for `node:setArtifact*`; otherwise sync returns a partial failure with
  the host's permission error.
