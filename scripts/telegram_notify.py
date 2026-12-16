"""Тестовое уведомление в Telegram из терминала.

Токен читается из ~/.config/telegram-notify/env (вне git), в вывод
и в тексты ошибок не попадает.
"""

import json
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

DEFAULT_CONFIG = Path.home() / ".config" / "telegram-notify" / "env"
_API = "https://api.telegram.org/bot{token}/{method}"
_PLACEHOLDERS = {"", "...", "<token>", "YOUR_TOKEN_HERE"}


class ConfigError(Exception):
    pass


class NotifyError(Exception):
    pass


def load_config(path: Path) -> tuple[str, str | None]:
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        raise ConfigError(f"не найден файл конфигурации: {path}") from None
    values = {}
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip("\"'")
    token = values.get("TELEGRAM_BOT_TOKEN", "")
    if token in _PLACEHOLDERS:
        raise ConfigError(f"не задан TELEGRAM_BOT_TOKEN в {path}")
    chat_id = values.get("TELEGRAM_CHAT_ID") or None
    return token, chat_id


def resolve_chat_id(updates: dict) -> str | None:
    chat_id = None
    for update in updates.get("result") or []:
        chat = (update.get("message") or {}).get("chat") or {}
        if chat.get("type") == "private" and "id" in chat:
            chat_id = str(chat["id"])
    return chat_id


def api_call(token: str, method: str, params: dict, opener=urllib.request.urlopen) -> dict:
    request = urllib.request.Request(
        _API.format(token=token, method=method),
        data=urllib.parse.urlencode(params).encode(),
        method="POST",
    )
    try:
        with opener(request, timeout=10) as response:
            payload = json.loads(response.read().decode())
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        raise NotifyError(f"Telegram API недоступен ({type(exc).__name__})") from None
    if not isinstance(payload, dict):
        raise NotifyError("неожиданный ответ Telegram API")
    if payload.get("ok") is not True:
        description = str(payload.get("description") or "неизвестная ошибка")
        raise NotifyError(description.replace(token, "***"))
    return payload


def send_message(token, chat_id, text, opener=urllib.request.urlopen) -> None:
    api_call(token, "sendMessage", {"chat_id": chat_id, "text": text}, opener=opener)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    try:
        token, chat_id = load_config(DEFAULT_CONFIG)
    except ConfigError as exc:
        print(f"Ошибка конфигурации: {exc}", file=sys.stderr)
        return 2

    text = " ".join(args).strip() or (
        f"Тест из терминала: {socket.gethostname()}, "
        f"{datetime.now().astimezone().isoformat(timespec='seconds')}"
    )

    try:
        if not chat_id:
            updates = api_call(token, "getUpdates", {})
            chat_id = resolve_chat_id(updates)
            if not chat_id:
                print(
                    "Чат не найден: нажмите /start созданному боту, затем повторите.",
                    file=sys.stderr,
                )
                return 2
        send_message(token, chat_id, text)
    except NotifyError as exc:
        print(f"Ошибка Telegram: {exc}", file=sys.stderr)
        return 1

    print(f"OK chat_id={chat_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
