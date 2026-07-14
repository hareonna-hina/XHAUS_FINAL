from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from xhaus.utils.editor import resolve_editor_command


class ResolveEditorCommandTests(unittest.TestCase):
    @patch.dict(os.environ, {"EDITOR": "code --wait"}, clear=False)
    def test_explicit_editor_takes_priority(self) -> None:
        self.assertEqual(resolve_editor_command(), ["code", "--wait"])

    @patch.dict(os.environ, {}, clear=True)
    @patch("xhaus.utils.editor.sys.platform", "win32")
    def test_windows_uses_notepad_executable(self) -> None:
        self.assertEqual(resolve_editor_command(), ["notepad.exe"])

    @patch.dict(os.environ, {}, clear=True)
    @patch("xhaus.utils.editor.shutil.which", return_value="/usr/bin/open")
    @patch("xhaus.utils.editor.sys.platform", "darwin")
    def test_macos_waits_for_textedit(self, _which) -> None:
        self.assertEqual(
            resolve_editor_command(),
            ["open", "-W", "-a", "TextEdit"],
        )


if __name__ == "__main__":
    unittest.main()
