"""Behavior checks for the OpenAI-compatible code-generation boundary."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import os

from llm import OpenAICompatibleCodeGenerationClient, code_generation_client_from_environment


class _Response:
    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None

    def read(self) -> bytes:
        content = json.dumps(
            {
                "executor_py": "def run(**kwargs):\n    return {'success': True}\n",
                "skill_md": "# Generated Skill\n",
            }
        )
        return json.dumps(
            {"choices": [{"message": {"content": content}}]}
        ).encode("utf-8")


def test_openai_compatible_client_calls_chat_completions() -> None:
    received: dict = {}

    def open_request(request, timeout):
        received.update(
            {
                "url": request.full_url,
                "authorization": request.get_header("Authorization"),
                "payload": json.loads(request.data),
                "timeout": timeout,
            }
        )
        return _Response()

    client = OpenAICompatibleCodeGenerationClient(
        base_url="https://provider.invalid/v1",
        api_key="Bearer test-token",
        model="code-model",
        timeout_seconds=5,
        open_request=open_request,
    )
    result = client.generate_implementation(
        system_prompt="Implement safely.",
        user_prompt="Generate the package.",
    )

    assert json.loads(result)["executor_py"].startswith("def run")
    assert received["url"] == "https://provider.invalid/v1/chat/completions"
    assert received["authorization"] == "Bearer test-token"
    assert received["payload"]["model"] == "code-model"
    assert received["payload"]["messages"] == [
        {"role": "system", "content": "Implement safely."},
        {"role": "user", "content": "Generate the package."},
    ]
    assert "test-token" not in repr(client)


def test_explicit_empty_environment_disables_ambient_credentials() -> None:
    previous = os.environ.get("OPENAI_API_KEY")
    os.environ["OPENAI_API_KEY"] = "ambient-secret-that-must-not-be-used"
    try:
        client = code_generation_client_from_environment(environ={})
    finally:
        if previous is None:
            os.environ.pop("OPENAI_API_KEY", None)
        else:
            os.environ["OPENAI_API_KEY"] = previous
    assert client is None


def main() -> int:
    test_openai_compatible_client_calls_chat_completions()
    print("[PASS] test_openai_compatible_client_calls_chat_completions")
    test_explicit_empty_environment_disables_ambient_credentials()
    print("[PASS] test_explicit_empty_environment_disables_ambient_credentials")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
