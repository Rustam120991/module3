# Telegram replies for OpenCode (variant A)

Status: pending approval. Date: 2026-12-16.

## Intent

Owner is away from the terminal and wants to answer agent questions and
permission requests from the phone, in the existing bot chat
(@Ya_est1_grut_bot), and also send free-form messages into the agent session.

## Goals

- Reply (Telegram reply_to) to a question notification -> the text settles
  the pending form via `ctx.session.form.reply`.
- Reply to a permission notification -> parsed to `once` / `always` /
  `reject` via `ctx.permission.reply`.
- Plain message (no reply to a known notification) -> new queued user prompt
  in the last active session via `ctx.session.prompt` (delivery "queue").
- `/help` and `/pending` commands in the chat.
- Short acknowledgement message back to Telegram for every handled message.
- Security: only messages with `chat.id` and `from.id` equal to
  `TELEGRAM_CHAT_ID` from `~/.config/telegram-notify/env` are processed;
  everything else is silently ignored. Token is never logged.

## Non-goals

- Inline buttons (variant B/C, rejected for v1).
- Native Zed Agent Panel notifications (not via OpenCode plugin).
- Webhook / public URL. Polling long-poll `getUpdates` only.
- Working while OpenCode is closed.
- Group chats / multi-user.

## Constraints

- The plugin loads per location (multiple instances). Shared state must live
  in `ctx.storage`, not memory: pending map, getUpdates offset, last session.
- Deduplication: existing `claim(eventID)` file lock for event side effects;
  per-update `claim("tg-<update_id>")`; `session.prompt` idempotency id
  `msg_tg<update_id>`; form/permission second replies fail server-side and
  are caught.
- On startup, if no stored offset exists, drain the Telegram backlog once
  and discard it (set offset past it), so stale messages never replay.
- Poll loop starts in `setup()`, aborts on cleanup (`AbortController`
  signal into fetch). Errors back off 2 s and never throw out of the loop.
- Forms: `answer` is `{fieldKey: value}` checked by the server. Coercion:
  string -> trimmed text; number/integer -> `Number`, must be finite;
  boolean -> да/нет/true/false/yes/no/1/0; multiselect -> split by comma or
  newline, values validated against field options when options exist and
  `custom` is not true. Multi-field forms: one answer line per field, in
  field order; wrong line count -> error ack, form stays pending.
- Permission text parsing (trimmed, lower-case): `да|разреши|allow|ok|once|1`
  -> once; `всегда|always` -> always; `нет|запрети|reject|стоп` -> reject;
  anything else -> error ack listing formats, request stays pending.

## Approach (chosen: A, reply-text)

1. `telegram(title, msg)` now returns the Telegram `message_id` (or null).
   In the form and permission branches, after sending, register a pending
   entry in storage key `tg-pending`:
   `{[message_id]: {kind, sessionID, formID|requestID, fields?, label, at}}`.
   Entries older than 24 h are pruned; cap 50, oldest dropped.
2. Event loop records `tg-last-session` in storage from form
   (`data.form.sessionID`), permission (`data.sessionID`) and root
   execution events.
3. Poll loop (`getUpdates`, `timeout=25`, `allowed_updates=["message"]`):
   for each update, claim it, advance and store offset, then handle:
   - non-owner chat/from -> ignore;
   - `/help` -> help text; `/pending` -> list pending labels;
   - reply to a known pending id -> form reply or permission reply as
     above; on success remove the entry, ack; on "already settled / not
     found" remove the entry and ack that it is closed; on invalid input
     ack the error and keep the entry;
   - otherwise -> `ctx.session.prompt` to `tg-last-session` (fallback:
     newest root session from `ctx.session.list` by `time.updated`;
     if none, ack error). Text: `Сообщение из Telegram:\n<text>`.
4. Acks are plain `telegram()` sends (no pending registration).

## Tests

Stripped-copy harness against the real plugin file with stubbed `fetch`
and fake `ctx` (event subscribe, session.get, form.reply,
permission.reply, session.prompt, in-memory storage):

- notification branches still send toasts/telegram as before;
- reply to form notification settles it with coerced answer;
- invalid boolean answer keeps pending and acks error;
- reply "да" to permission -> decision `once`;
- stranger chat message ignored;
- duplicate update_id processed once;
- plain message -> one queued prompt with idempotency id;
- `/pending` lists the registered question.

Live verification after restart: agent asks a question (question tool or
permission), owner replies in Telegram, the TUI form/permission settles
without touching the terminal.

## Builder choices left

Exact ack/help wording, keyword lists above as defaults, prune limits.

## Risks

- Registration race: a reply arriving before `message_id` is stored
  (sub-second) falls back to plain-prompt handling.
- Manual `getUpdates` calls by the owner can steal/conflict updates;
  documented, avoid.
- Multiple pollers race on offset; mitigated by claim + idempotency +
  server-side already-settled errors.
