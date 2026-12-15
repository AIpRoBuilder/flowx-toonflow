import re
from pathlib import PurePosixPath

from conftest import read_json


def walk_keys(value):
    if isinstance(value, dict):
        for key, child in value.items():
            yield key
            yield from walk_keys(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk_keys(child)


def test_media_action_id_is_stable_shape(media_action_example):
    action_id = media_action_example["actionId"]
    assert re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", action_id)
    assert media_action_example["runId"] in action_id
    assert media_action_example["stepId"] in action_id


def test_media_output_stays_under_flowx_root(media_action_example):
    path = PurePosixPath(media_action_example["outputDirectory"])
    assert not path.is_absolute()
    assert ".." not in path.parts
    assert path.parts[0] == "flowx"


def test_media_action_contains_no_secret_fields(media_action_example):
    keys = {key.lower() for key in walk_keys(media_action_example)}
    forbidden = {"apikey", "api_key", "token", "access_token", "secret", "password", "cookie"}
    assert not (keys & forbidden)


def test_media_references_are_toonflow(media_action_example):
    for reference in media_action_example.get("references", []):
        assert reference["provider"] == "toonflow"
