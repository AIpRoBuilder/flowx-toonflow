import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ERRORS_TS = ROOT / "packages" / "tools" / "flowxBridge" / "src" / "errors.ts"
ERROR_DOC = ROOT / "docs" / "ERROR_CODES.md"

EXPECTED = {
    "TOONFLOW_CONTEXT_UNAVAILABLE",
    "INVALID_ARTIFACT_REF",
    "WORKSPACE_PATH_DENIED",
    "MEDIA_MODEL_REQUIRED",
    "MEDIA_MODEL_NOT_FOUND",
    "MEDIA_MODEL_CAPABILITY_MISMATCH",
    "MEDIA_TYPE_DISABLED",
    "MEDIA_ACTION_CONFLICT",
    "MEDIA_ACTION_UNKNOWN",
    "MEDIA_ACTION_NOT_FOUND",
    "MEDIA_PROVIDER_ERROR",
    "MEDIA_NOT_SUBMITTED",
    "CANVAS_NOT_AVAILABLE",
    "CANVAS_NODE_TYPE_MISSING",
    "CANVAS_SYNC_DISABLED",
    "NODE_TOOL_UNAVAILABLE",
    "PROJECTION_CONFLICT",
    "PROJECTION_PARTIAL_FAILURE",
    "PROJECTION_INVALID_MANIFEST",
    "FFMPEG_DISABLED",
    "FFMPEG_UNAVAILABLE",
    "PROCESS_INPUT_INVALID",
    "PROCESS_OUTPUT_EXISTS",
    "FLOWX_SESSION_MISMATCH",
}


def test_error_codes_are_unique_and_expected():
    body = ERRORS_TS.read_text(encoding="utf-8")
    block = body.split("export const ERROR_CODES = [", 1)[1].split("] as const;", 1)[0]
    codes = re.findall(r'"([A-Z][A-Z0-9_]+)"', block)
    assert len(codes) == len(set(codes)), "duplicate error codes"
    assert EXPECTED <= set(codes), f"missing error codes: {sorted(EXPECTED - set(codes))}"


def test_error_codes_are_documented():
    text = ERROR_DOC.read_text(encoding="utf-8")
    for code in EXPECTED:
        assert code in text, f"{code} is not documented in docs/ERROR_CODES.md"
