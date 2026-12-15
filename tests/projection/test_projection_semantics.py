from pathlib import PurePosixPath


def test_projection_ids_and_relations(canvas_projection_example):
    manifest = canvas_projection_example
    ids = [item["projectionId"] for item in manifest["items"]]
    assert len(ids) == len(set(ids))
    for relation in manifest.get("relations", []):
        assert relation["sourceProjectionId"] in ids
        assert relation["targetProjectionId"] in ids


def test_projection_artifacts_are_workspace_relative(canvas_projection_example):
    for item in canvas_projection_example["items"]:
        assert isinstance(item["artifacts"], list)
        for artifact in item["artifacts"]:
            path = artifact["path"]
            pure = PurePosixPath(path)
            assert not pure.is_absolute()
            assert ".." not in pure.parts
            assert "\\" not in path
            assert not path.lower().startswith(("blob:", "http:", "https:", "file:"))


def test_inline_text_items_have_no_artifacts(canvas_projection_example):
    for item in canvas_projection_example["items"]:
        metadata = item.get("metadata", {})
        if "inlineText" in metadata or "inlineJson" in metadata:
            assert item["artifacts"] == [], "inline text should be materialized by the bridge, not also supplied as a path"
