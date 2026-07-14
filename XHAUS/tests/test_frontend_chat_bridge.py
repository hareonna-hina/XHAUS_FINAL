from __future__ import annotations

import os
import unittest
from unittest.mock import MagicMock, patch

import frontend_chat_bridge as bridge


class FrontendChatBridgeTests(unittest.TestCase):
    def test_connect_forwards_the_web_session_key(self) -> None:
        connector = MagicMock()
        with (
            patch.dict(os.environ, {"OPENCLAW_GATEWAY_TOKEN": "test-token"}),
            patch.object(bridge, "OpenClawWebSocketConnector", return_value=connector) as constructor,
        ):
            connected, url = bridge.connect(
                {
                    "gateway_url": "ws://127.0.0.1:21658",
                    "agent_id": "main",
                    "session_key": "agent:main:xhaus-web-test",
                }
            )

        self.assertIs(connected, connector)
        self.assertEqual(url, "ws://127.0.0.1:21658")
        constructor.assert_called_once_with(
            "ws://127.0.0.1:21658",
            token="test-token",
            agent_id="main",
            session_key="agent:main:xhaus-web-test",
            connection_profile="chat",
        )
        connector.connect.assert_called_once_with()

    def test_empty_gateway_final_uses_cli_fallback(self) -> None:
        self.assertTrue(
            bridge.should_use_cli_fallback(
                "OpenClaw 没有返回可渲染内容，请检查模型 Provider 的配额"
            )
        )

    def test_chat_applies_model_override_before_sending(self) -> None:
        connector = MagicMock()
        connector.can_chat.return_value = True
        connector.session_key = "agent:emma:xhaus-web-test"
        session = MagicMock()
        session.send.return_value = "OK"
        with (
            patch.object(bridge, "connect", return_value=(connector, "ws://gateway")),
            patch.object(bridge, "OpenClawChatSession", return_value=session),
            patch.object(bridge, "emit"),
        ):
            result = bridge.run_chat(
                {
                    "message": "hello",
                    "model": "xhaus-glm/glm-api-model",
                    "timeout": 3,
                }
            )

        self.assertEqual(result, 0)
        connector.ws_client.request.assert_called_once_with(
            "sessions.patch",
            {
                "key": "agent:emma:xhaus-web-test",
                "model": "xhaus-glm/glm-api-model",
            },
        )
        session.send.assert_called_once()


if __name__ == "__main__":
    unittest.main()
