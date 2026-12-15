# Error Codes

Tool errors carry a stable `code`, a readable `message` and a `retryable` flag. The same codes are used in the bridge source and protocol docs.

| Code | Meaning | Safe automatic retry |
| --- | --- | --- |
| `TOONFLOW_CONTEXT_UNAVAILABLE` | Media/canvas/files context is missing in this turn | No; change context |
| `INVALID_ARTIFACT_REF` | Artifact ref is malformed, mismatched, or outside the Toonflow workspace | No |
| `WORKSPACE_PATH_DENIED` | Path escapes the configured workspace/output root | No |
| `MEDIA_MODEL_REQUIRED` | No model of the requested media type is configured | No; configure a provider |
| `MEDIA_MODEL_NOT_FOUND` | Explicit provider/model does not exist | No; choose from `flowxListMediaModels` |
| `MEDIA_MODEL_CAPABILITY_MISMATCH` | Duration/resolution/ratio/voice not supported by the model | No; fix the request |
| `MEDIA_TYPE_DISABLED` | Image/video/audio disabled in bridge config | No |
| `MEDIA_ACTION_CONFLICT` | Same `actionId` used for a different request | No; use a new actionId |
| `MEDIA_ACTION_UNKNOWN` | Provider state unknown after submission | No; check provider state |
| `MEDIA_ACTION_NOT_FOUND` | No ledger entry for the actionId | No; verify the action/run |
| `MEDIA_PROVIDER_ERROR` | Provider returned an explicit failure | Only if `retryable: true` |
| `MEDIA_NOT_SUBMITTED` | Provider confirmed the request was not submitted (reserved for hosts that expose it) | Yes, with the same actionId |
| `CANVAS_NOT_AVAILABLE` | No canvas context is attached | Retry later after opening a canvas |
| `CANVAS_NODE_TYPE_MISSING` | `flowxArtifact` is not installed/enabled on the canvas | No; install/enable the node |
| `CANVAS_SYNC_DISABLED` | Canvas sync disabled in bridge config | No |
| `NODE_TOOL_UNAVAILABLE` | Node does not expose the requested function, or the user disabled it | No; enable node tools |
| `PROJECTION_CONFLICT` | `projectionId` owned by another workflow or registry corrupt | No; resolve explicitly |
| `PROJECTION_PARTIAL_FAILURE` | One projection item failed while others may have succeeded | Retry only failed items |
| `PROJECTION_INVALID_MANIFEST` | Manifest semantics invalid (duplicate IDs, missing text, etc.) | No |
| `FFMPEG_DISABLED` | FFmpeg disabled in bridge config | No |
| `FFMPEG_UNAVAILABLE` | FFmpeg/FFprobe unavailable or command failed | Inspect the error |
| `PROCESS_INPUT_INVALID` | Media processing input missing/invalid | No |
| `PROCESS_OUTPUT_EXISTS` | Output exists and `overwrite` was not set | Use a new name or explicit overwrite |
| `FLOWX_SESSION_MISMATCH` | Resume uses a different workflow/step/session | No; resume the original session |

## Status mapping

| Ledger status | Tool status | Meaning |
| --- | --- | --- |
| `prepared` | `queued` | Validated, not yet submitted |
| `submitted` | `running` | Submitted; current process waiting |
| `completed` | `completed` | Files exist and refs are valid |
| `failed` | `failed` | Provider failure recorded |
| `cancelled` | `cancelled` | Known not completed |
| `cancel_requested` | `running` | Cancel requested; provider may still finish |
| `unknown` | `unknown` | May have been submitted; never auto-retry |
