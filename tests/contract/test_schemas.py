from copy import deepcopy

import pytest
from conftest import assert_invalid, assert_valid


def test_artifact_schema_valid(artifact_schema):
    assert_valid(artifact_schema, {
        "provider": "toonflow",
        "path": "flowx/comic/characters/character_001.png",
        "mimeType": "image/png",
        "mediaType": "image",
        "sizeBytes": 1024,
    })


@pytest.mark.parametrize("path", [
    "/etc/passwd",
    "C:/Windows/system32",
    "../outside.png",
    "flowx/../outside.png",
    "assets\\image.png",
    "blob:https://example.com/123",
    "https://example.com/image.png",
    "flowx//image.png",
])
def test_artifact_schema_rejects_unsafe_paths(artifact_schema, path):
    assert_invalid(artifact_schema, {
        "provider": "toonflow",
        "path": path,
        "mimeType": "image/png",
        "mediaType": "image",
    })


def test_artifact_schema_rejects_mime_mismatch(artifact_schema):
    assert_invalid(artifact_schema, {
        "provider": "toonflow",
        "path": "flowx/a.mp4",
        "mimeType": "video/mp4",
        "mediaType": "audio",
    })


def test_media_action_example(media_action_schema, media_action_example):
    assert_valid(media_action_schema, media_action_example)


def test_media_action_rejects_absolute_output(media_action_schema, media_action_example):
    value = deepcopy(media_action_example)
    value["outputDirectory"] = "/tmp/flowx"
    assert_invalid(media_action_schema, value)


def test_media_action_rejects_flowx_reference(media_action_schema, media_action_example):
    value = deepcopy(media_action_example)
    value["references"] = [{
        "provider": "flowx",
        "path": "runs/run_001/character.png",
        "mimeType": "image/png",
        "mediaType": "image",
    }]
    assert_invalid(media_action_schema, value)


def test_media_action_rejects_image_duration(media_action_schema, media_action_example):
    value = deepcopy(media_action_example)
    value["duration"] = 5
    assert_invalid(media_action_schema, value)


def test_media_action_rejects_bad_action_id(media_action_schema, media_action_example):
    value = deepcopy(media_action_example)
    value["actionId"] = "run with spaces"
    assert_invalid(media_action_schema, value)


def test_media_action_requires_action_id(media_action_schema, media_action_example):
    value = deepcopy(media_action_example)
    del value["actionId"]
    assert_invalid(media_action_schema, value)


def test_canvas_projection_example(canvas_projection_schema, canvas_projection_example):
    assert_valid(canvas_projection_schema, canvas_projection_example)


def test_canvas_projection_rejects_invalid_status(canvas_projection_schema, canvas_projection_example):
    value = deepcopy(canvas_projection_example)
    value["items"][0]["status"] = "done"
    assert_invalid(canvas_projection_schema, value)


def test_canvas_projection_semantics_are_enforced_by_the_bridge(canvas_projection_schema, canvas_projection_example):
    # JSON Schema cannot express uniqueness of a property across array items.
    # The structural schema accepts the document; the Zod schema in
    # packages/tools/flowxBridge/src/schemas.ts rejects duplicate IDs and
    # dangling relations (covered by tests/types/schemas.test.ts).
    value = deepcopy(canvas_projection_example)
    value["items"][1]["projectionId"] = value["items"][0]["projectionId"]
    assert_valid(canvas_projection_schema, value)


def test_canvas_projection_rejects_blob_artifact(canvas_projection_schema, canvas_projection_example):
    value = deepcopy(canvas_projection_example)
    value["items"][0]["artifacts"][0]["path"] = "blob:https://example.com/123"
    assert_invalid(canvas_projection_schema, value)
