import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
SCHEMAS = ROOT / "schemas"
EXAMPLES = ROOT / "examples"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def schema_dir():
    return SCHEMAS


@pytest.fixture(scope="session")
def example_dir():
    return EXAMPLES


@pytest.fixture(scope="session")
def artifact_schema():
    return read_json(SCHEMAS / "artifact-ref.schema.json")


@pytest.fixture(scope="session")
def media_action_schema():
    return read_json(SCHEMAS / "media-action.schema.json")


@pytest.fixture(scope="session")
def canvas_projection_schema():
    return read_json(SCHEMAS / "canvas-projection.schema.json")


@pytest.fixture(scope="session")
def media_action_example(example_dir):
    return read_json(example_dir / "comic_production" / "media-action.example.json")


@pytest.fixture(scope="session")
def canvas_projection_example(example_dir):
    return read_json(example_dir / "comic_production" / "canvas-projection.example.json")


def assert_valid(schema, instance):
    Draft202012Validator.check_schema(schema)
    errors = sorted(Draft202012Validator(schema).iter_errors(instance), key=lambda error: list(error.path))
    assert not errors, "\n".join(f"{list(error.path)}: {error.message}" for error in errors)


def assert_invalid(schema, instance):
    validator = Draft202012Validator(schema)
    assert list(validator.iter_errors(instance)), f"expected invalid: {instance}"
