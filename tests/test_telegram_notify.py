import io
import json
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import telegram_notify as tg

TOKEN = "123456:ABC-secret-token-for-tests"


class FakeResponse:
    def __init__(self, payload):
        self._data = json.dumps(payload).encode()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self._data


def write_config(tmp, body):
    path = Path(tmp) / "env"
    path.write_text(body, encoding="utf-8")
    return path


class LoadConfigTest(unittest.TestCase):
    def test_load_config_rejects_placeholder_and_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            for body in (
                "TELEGRAM_BOT_TOKEN=\n",
                "TELEGRAM_BOT_TOKEN=...\n",
                "TELEGRAM_BOT_TOKEN=<token>\n",
                "TELEGRAM_BOT_TOKEN=YOUR_TOKEN_HERE\n",
                "TELEGRAM_CHAT_ID=42\n",
            ):
                with self.subTest(body=body):
                    with self.assertRaises(tg.ConfigError):
                        tg.load_config(write_config(tmp, body))

    def test_load_config_parses_valid_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_config(
                tmp, "# comment\n\nTELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=\n" % TOKEN
            )
            self.assertEqual(tg.load_config(path), (TOKEN, None))
            path = write_config(
                tmp, "TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=42\n" % TOKEN
            )
            self.assertEqual(tg.load_config(path), (TOKEN, "42"))


class ResolveChatIdTest(unittest.TestCase):
    def test_resolve_chat_id_picks_last_private(self):
        updates = {
            "result": [
                {"message": {"chat": {"id": 111, "type": "private"}}},
                {"message": {"chat": {"id": 222, "type": "private"}}},
            ]
        }
        self.assertEqual(tg.resolve_chat_id(updates), "222")

    def test_resolve_chat_id_ignores_group_and_channel(self):
        for updates in (
            {"result": []},
            {
                "result": [
                    {"message": {"chat": {"id": -5, "type": "group"}}},
                    {"message": {"chat": {"id": -6, "type": "channel"}}},
                ]
            },
        ):
            with self.subTest(updates=updates):
                self.assertIsNone(tg.resolve_chat_id(updates))


class ApiCallTest(unittest.TestCase):
    def test_api_call_error_does_not_leak_token(self):
        url = f"https://api.telegram.org/bot{TOKEN}/sendMessage"
        calls = []

        created = []

        def http_opener(request, timeout=None):
            calls.append(timeout)
            err = urllib.error.HTTPError(
                url, 401, "Unauthorized", None, io.BytesIO(b"{}")
            )
            created.append(err)
            raise err

        def timeout_opener(request, timeout=None):
            calls.append(timeout)
            raise TimeoutError(f"timed out on {url}")

        for opener in (http_opener, timeout_opener):
            with self.subTest(opener=opener.__name__):
                with self.assertRaises(tg.NotifyError) as cm:
                    tg.api_call(TOKEN, "sendMessage", {"chat_id": "1"}, opener=opener)
                self.assertNotIn(TOKEN, str(cm.exception))
                self.assertNotIn("api.telegram.org", str(cm.exception))
        self.assertEqual(calls, [10, 10])
        for err in created:
            err.close()

    def test_send_message_posts_expected_params(self):
        captured = {}

        def opener(request, timeout=None):
            captured["timeout"] = timeout
            captured["url"] = request.full_url
            captured["params"] = urllib.parse.parse_qs(request.data.decode())
            return FakeResponse({"ok": True, "result": {}})

        tg.send_message(TOKEN, "4242", "привет из терминала", opener=opener)

        self.assertTrue(captured["url"].endswith("/sendMessage"))
        self.assertEqual(captured["params"]["chat_id"], ["4242"])
        self.assertEqual(captured["params"]["text"], ["привет из терминала"])
        self.assertEqual(captured["timeout"], 10)


if __name__ == "__main__":
    unittest.main()
