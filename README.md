# flowx-toonflow

Toonflow plugins and protocol for building and running [FlowX](https://github.com/AIpRoBuilder/FlowX) creative
workflows inside Toonflow.

FlowX owns the workflow graph, versions, runs and evidence. Toonflow owns media providers, workspace files and the
canvas. This repository does not fork either runtime; it adds a bridge plugin, artifact nodes, an integration skill and
versioned contracts between them.

## Status

First integration version (`0.1.0`), implemented against audited upstream revisions:

- Toonflow-app `4c38a988cf15864603b322baa1cf23be2e4f1bad`
- FlowX `f03defcb50254fa73c431fa0df2a6b8ad3a6279f`

See [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md) for the API findings and decisions, and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the runtime design.

Validated in this repository:

- JSON Schema contract tests (Python `jsonschema`)
- Type/Zod protocol tests (Node native TypeScript runner)
- Projection planning/idempotency tests
- Bun build + `tsc` / `vue-tsc` against the pinned Toonflow checkout

Not validated here because they need a real Toonflow host: provider generation, canvas rendering, UMD loading in the
host, and skill discovery.

## Deliverables

```text
packages/
  tools/flowxBridge/        flowxBridge.tool.js source
    src/
      index.ts              ToolPlugin entry
      media.ts              image/video/audio generation + action ledger
      mediaJobs.ts          action query/cancel/artifact readback
      canvasSync.ts         idempotent canvas projection
      processMedia.ts       strict FFmpeg probe/concat
      schemas.ts            Zod protocol schemas
      projectionRegistry.ts projectionId -> canvas node registry
  nodes/
    flowxArtifact/          flowxArtifact.umd.js source
    flowxWorkflow/          flowxWorkflow.umd.js source
  skills/
    flowxIntegration/       SKILL.md + protocol references
schemas/                    JSON Schema contracts
examples/comic_production/  brief, runbook and protocol examples
tests/                      contract, projection and media-mock tests
scripts/                    upstream check, build, skill install, pack
```

## Protocol

Three versioned contracts live in `schemas/`:

- `artifact-ref.schema.json`: workspace-relative file reference.
- `media-action.schema.json`: idempotent media request (`actionId` is the key).
- `canvas-projection.schema.json`: selective projection of FlowX results onto a Toonflow canvas.

The bridge generates only through `context.media` and writes the canvas only through `context.canvas` tools. It never
edits canvas JSON, stores provider keys, or treats a submitted media task as a finished file.

## Build

The Toonflow tool/node scaffolds are private Bun workspace packages (`workspace:*`), so plugins are built inside a
matching Toonflow checkout.

Requirements:

- Bun (https://bun.sh)
- A Toonflow-app checkout at the audit pin, or `ALLOW_TOONFLOW_DRIFT=1` for an experimental build
- Network access for `bun install`

```bash
export TOONFLOW_HOME=/path/to/Toonflow-app
npm run verify:upstream
npm run build                 # sync packages, bun install, build, copy to dist/
npm run build -- --typecheck  # also run tsc / vue-tsc for all three packages
npm run build -- --sync-data  # also copy to Toonflow data/tools and data/nodes
```

The build copies:

- `dist/tools/flowxBridge.tool.js`
- `dist/nodes/flowxArtifact.umd.js`
- `dist/nodes/flowxWorkflow.umd.js`

Install the `.tool.js` / `.umd.js` files through the Toonflow plugin market, or use `--sync-data` for local
development.

## Install the skill

```bash
# Into the Toonflow global skills directory
TOONFLOW_HOME=/path/to/Toonflow-app npm run install:skill

# Or into a specific workspace's skill/ directory
npm run install:skill -- --workspace /path/to/toonflow-project
```

## Package

```bash
npm run pack
```

Creates `dist/flowx-toonflow-0.1.0.zip` containing the tool, both node UMD files, the skill and the schemas.

## Tools

Registered only when the corresponding host context exists:

| Tool | Context | Purpose |
| --- | --- | --- |
| `flowxListMediaModels` | `context.media` | List configured image/video/audio models and capabilities |
| `flowxGenerateImage` | `context.media` | Generate an image for a FlowX action |
| `flowxGenerateVideo` | `context.media` | Generate a video for a FlowX action |
| `flowxGenerateAudio` | `context.media` | Generate audio for a FlowX action |
| `flowxGetMediaAction` | `context.files` | Read the durable action ledger |
| `flowxCancelMediaAction` | `context.files` | Abort the in-process wait (provider cancellation is not guaranteed) |
| `flowxGetArtifacts` | `context.files` | Read artifact refs or file metadata |
| `flowxSyncCanvas` | `context.canvas` | Idempotently project a manifest into `flowxArtifact` nodes |
| `flowxProcessMedia` | `context.ffmpeg` | Probe or concatenate workspace media |

Media generation uses Toonflow's configured providers. There is no API key configuration in this plugin.

## Nodes

- `flowxArtifact`: image/video/audio/text/JSON artifact display with `setArtifact`, `setArtifactStatus`,
  `setArtifactTitle` node functions and typed outputs.
- `flowxWorkflow`: workflow/run snapshot display with `setWorkflowSnapshot`.

Node functions must be allowed in the canvas agent-node-tools permissions; otherwise sync reports
`NODE_TOOL_UNAVAILABLE`.

## Tests

```bash
npm install
npm test
npm run test:runtime   # requires Bun
```

- `test:contract` runs Python `pytest` + `jsonschema` over schemas, examples and error codes.
- `test:types` runs Node's native TypeScript test runner over the bridge's Zod schemas, ledger state machine and
  projection planner.
- `test:runtime` runs the real bridge source with mock media/canvas contexts: generate-once, conflict, idempotent sync,
  inline text and relations.

## Known limitations

- FlowX does not yet emit a structured `awaiting.action`. The Host Agent derives an action from `awaiting` and
  `describe_workflow`; see the audit.
- `context.media` returns finished files only; no provider task id or resume/cancel primitive is exposed. On a crash
  after submission the ledger records `unknown` and refuses automatic retry.
- Native Toonflow image/video nodes are not targeted in v1; `flowxArtifact` is the controlled write surface.
- Cross-system FlowX media files require an explicit transfer; this version does not assume a shared filesystem.
- The checked-in source is version `0.1.0`; built artifacts under `dist/` are generated, not committed.
