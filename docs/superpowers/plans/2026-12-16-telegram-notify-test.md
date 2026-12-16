# Telegram Notify Test Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Отправить одно тестовое сообщение в Telegram пользователю, запустившему своего бота через `/start`, скриптом на чистом stdlib.

**Architecture:** Один файл `scripts/telegram_notify.py`: читает конфиг из `~/.config/telegram-notify/env`, при отсутствии `chat_id` берёт последний приватный чат из `getUpdates`, шлёт `sendMessage` через `urllib`. Токен ни в stdout, ни в исключения не попадает.

**Tech Stack:** Python 3 stdlib (`urllib`, `json`, `pathlib`), `unittest`. Без `jq`, без внешних зависимостей.

**Spec:** Дизайн из чата от 2026-12-16, утверждён пользователем («да»); отдельного файла спецификации нет, размер работы — маленькое изменение, показанное целиком.

## Global Constraints

- Токен — только в `~/.config/telegram-notify/env` с правами `600`, вне git; в чат и в репозиторий токен не писать.
- Только Python 3 stdlib; новых зависимостей не добавлять.
- Файлы проекта создавать только внутри `module3/`; единственное исключение — секретный env-файл вне репозитория.
- Коммиты и push — только по явной просьбе (шаг коммита в план не включён).
- `@RustamBurambaev` в коде не используется: доставка идёт в приватный чат, начатый пользователем через `/start` боту.
- Скрипты проекта: `snake_case` в `scripts/`, результат — в stdout.

## Review Focus

- Токен остался заглушкой или отсутствует в env-файле → понятная ошибка конфига, а не запрос в Telegram.
- Пользователь не нажимал `/start` → `getUpdates` пуст → ошибка с подсказкой нажать `/start`, а не молчание.
- Ошибка Telegram API или сети (`HTTPError`/`URLError`/таймаут) → текст исключения не содержит токен и URL с ним.
- В `getUpdates` есть групповые/канальные апдейты → выбирается только последний приватный (`type == "private"`) чат.
- Сеть висит → запрос ограничен `timeout=10`, терминал не блокируется дольше.

---

### Task 1: Скрипт отправки и его тесты

**Files:**
- Create: `scripts/telegram_notify.py`
- Test: `tests/test_telegram_notify.py`

**Interfaces:**
- Consumes: env-файл `~/.config/telegram-notify/env` (`TELEGRAM_BOT_TOKEN=`, необязательный `TELEGRAM_CHAT_ID=`).
- Produces:
  - `load_config(path: Path) -> tuple[str, str | None]` — бросает `ConfigError` при пустом/заглавном токене.
  - `resolve_chat_id(updates: dict) -> str | None` — последний `message.chat` с `type == "private"`, приведённый к `str`.
  - `api_call(token: str, method: str, params: dict, opener=urllib.request.urlopen) -> dict` — бросает `NotifyError` без токена в тексте.
  - `send_message(token, chat_id, text, opener=...) -> None`
  - `main(argv: list[str] | None = None) -> int` — 0 успех, 2 ошибка конфига/`chat_id`, 1 ошибка Telegram/сети.

- [x] **Step 1: Написать падающие тесты**

`tests/test_telegram_notify.py` на `unittest`, импорт `telegram_notify` из `scripts/` (подмешать `scripts` в `sys.path` от `__file__`). Кейсы:
  - `test_load_config_rejects_placeholder_and_missing` — файл с `TELEGRAM_BOT_TOKEN=` и с `...` → `ConfigError`; валидный файл → `(token, None)` при пустом `chat_id`.
  - `test_resolve_chat_id_picks_last_private` — два приватных чата в `result` → id последнего, тип `str`.
  - `test_resolve_chat_id_ignores_group_and_channel` — апдейты только `group`/`channel` → `None`; пустой `result` → `None` (это ветка «нет `/start`» в `main`).
  - `test_api_call_error_does_not_leak_token` — фейковый opener бросает `HTTPError` с URL, содержащим токен, и отдельно `TimeoutError` → в `str(NotifyError)` токена нет; захваченный вызов opener содержит `timeout=10`.
  - `test_send_message_posts_expected_params` — фейковый opener возвращает `{"ok": true, "result": {}}` и захватывает запрос; разобранный body содержит `chat_id` и `text`.

- [x] **Step 2: Запустить тесты, убедиться, что падают**

Run: `python3 -m unittest discover -s tests -v`
Expected: FAIL — `ModuleNotFoundError: telegram_notify`.

- [x] **Step 3: Реализовать `scripts/telegram_notify.py`**

- `load_config`: строки `KEY=VAL`, игнор пустых и `#`; токен отсутствует, пуст или равен заглушкам (`...`, `<token>`, `YOUR_TOKEN_HERE`) → `ConfigError("не задан TELEGRAM_BOT_TOKEN в <path>")` без значения токена.
- `resolve_chat_id`: по `updates["result"][*]["message"]["chat"]`, фильтр `type == "private"`, брать последний.
- `api_call`: POST `https://api.telegram.org/bot{token}/{method}`, `urlencode(params)`, `timeout=10`; при `ok != True` → `NotifyError` с `description` из ответа; `HTTPError`/`URLError`/`TimeoutError` → `NotifyError("Telegram API недоступен: <тип ошибки>")`, URL не печатать, токен из любых строк вырезать `replace(token, "***")`.
- `main`: путь конфига `Path.home() / ".config/telegram-notify/env"`; текст — аргументы или дефолт `Тест из терминала: <hostname>, <iso-время>`; нет `chat_id` → `api_call(token, "getUpdates", {})` + `resolve_chat_id`, нет чата → код 2 и подсказка про `/start`; успех → `print(f"OK chat_id={chat_id}")`, код 0.

- [x] **Step 4: Запустить тесты, убедиться, что проходят**

Run: `python3 -m unittest discover -s tests -v`
Expected: PASS, все 5 тестов.

### Task 2: Секретный конфиг и живой тест

**Files:**
- Create (вне репозитория): `~/.config/telegram-notify/env`

**Interfaces:**
- Consumes: `telegram_notify.main` из Task 1.
- Produces: доставленное тестовое сообщение в приватный чат пользователя.

- [x] **Step 1: Создать env-файл с заглушкой, права 600**

```bash
install -d -m 700 ~/.config/telegram-notify
printf 'TELEGRAM_BOT_TOKEN=\nTELEGRAM_CHAT_ID=\n' > ~/.config/telegram-notify/env
chmod 600 ~/.config/telegram-notify/env
```

- [ ] **Step 2: Пользователь создаёт бота и вписывает токен сам**

Шаги пользователя вне агента: `/newbot` у @BotFather → имя и username на `bot` → `/start` созданному боту → вписать токен в `~/.config/telegram-notify/env` своим редактором (`TELEGRAM_CHAT_ID` оставить пустым). Токен в чат не присылать.

- [ ] **Step 3: Живой тест**

Run: `python3 scripts/telegram_notify.py "Тест из терминала"`
Expected: exit 0, stdout `OK chat_id=<цифры>`, сообщение пришло в Telegram. При ошибке — код 1/2 и подсказка из Task 1 Step 3 (нет `/start` или не вписан токен).

## Final review (partial — до живого теста)

Fresh reviewer (subagent, read-only): **Approve for test-only use, Critical/Important нет**, тесты 6/6. Re-grade находок по эффекту для пользователя: все пять — Minor, в fix pass не идут.

Deferred minors:
- Заглушки токена сравниваются точно и с учётом регистра (`your_token_here`, `xxx`, `changeme` пройдут валидацию и упадут уже в API).
- При невалидном/отозванном токене `HTTPError` отбрасывается целиком: пользователь видит «API недоступен», а не HTTP-статус/`description`.
- Экзотические сбои уходят трейсбэком мимо кодов 1/2: `Request` строится вне `try`, не ловится `http.client.HTTPException`, `resolve_chat_id` предполагает dict-формы.
- Скрипт не проверяет права env-файла (сейчас `600`); файл с `644` будет использован молча.
- Нет тестов на `main()` (коды 0/1/2, подсказка про `/start`), на ветку `ok: false` с заменой токена и на отсутствующий файл конфига.

Живой тест (Task 2 Steps 2–3) ещё не выполнен: ждёт создания бота пользователем.
