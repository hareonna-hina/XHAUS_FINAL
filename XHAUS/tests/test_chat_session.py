from __future__ import annotations

import unittest

from xhaus.core.chat.session import OpenClawChatSession
from xhaus.core.connector.gateway_ws import GatewayWsError


class FakeWsClient:
    def __init__(self) -> None:
        self.handlers = []

    def add_event_handler(self, handler) -> None:
        self.handlers.append(handler)

    def remove_event_handler(self, handler) -> None:
        self.handlers.remove(handler)

    def emit(self, frame: dict) -> None:
        for handler in list(self.handlers):
            handler(frame)


class EmptyFinalConnector:
    agent_id = "main"
    session_key = "agent:main:test"

    def __init__(self) -> None:
        self.ws_client = FakeWsClient()

    def granted_scopes(self) -> list[str]:
        return ["operator.write"]

    def send_chat(self, _message: str, *, run_id: str) -> None:
        self.ws_client.emit(
            {
                "event": "chat",
                "payload": {
                    "runId": run_id,
                    "state": "final",
                    "message": {"role": "assistant", "content": []},
                },
            }
        )


class OpenClawChatSessionTests(unittest.TestCase):
    def test_empty_final_response_is_an_error(self) -> None:
        session = OpenClawChatSession(EmptyFinalConnector())

        with self.assertRaisesRegex(GatewayWsError, "没有返回可渲染内容"):
            session.send("hi", timeout=0.1)


if __name__ == "__main__":
    unittest.main()
