# Telegram Replies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner answer OpenCode questions and permission requests, and send free-form messages, from the existing Telegram bot chat.

**Architecture:** Extend the single existing plugin file. `telegram()` returns the Telegram `message_id`; form/permission notifications register a pending entry in `ctx.storage`. A long-poll `getUpdates` loop in `setup()` processes only the owner's messages: replies settle forms/permissions, plain messages become queued session prompts.

**Tech Stack:** TypeScript (OpenCode v2 plugin API, `Plugin.define`), Telegram Bot API over `fetch`, Node/Bun runtime of OpenCode. No new dependencies.

**Spec:** ~/.config/telegram-notify/2026-12-16-telegram-replies-design.md

## Global Constraints

- Only production file changed: `~/.config/opencode/plugins/windows-attention/index.ts`. Test harness lives in `~/.config/telegram-notify/tests/windows-attention/` (not loaded by OpenCode).
- No git commit: plugin and tests are outside any repository; `AGENTS.md` forbids commits without explicit request.
- Token/chat come only from `~/.config/telegram-notify/env` at runtime; token is never logged, hardcoded, or echoed.
- Only `chat.id === TELEGRAM_CHAT_ID` and `from.id === TELEGRAM_CHAT_ID` are processed; all others silently ignored.
- Storage keys (exact): `tg-pending`, `tg-offset`, `tg-last-session`.
- Pending entries pruned after 24 h, cap 50 (oldest dropped).
- Prompt idempotency id: `msg_tg<update_id>`; delivery `"queue"`.
- Poll: `getUpdates` with `timeout=25`, `allowed_updates=["message"]`; error backoff 2 s; loop never throws out of `setup()`.
- Startup with no stored `tg-offset`: one `timeout=0` drain call, backlog discarded, offset stored past it.
- Existing toast behavior and `claim()` dedup unchanged; Telegram failures never break toasts or the event loop.

## Review Focus

- Reply whose pending entry is missing/expired (e.g. plugin restarted): expect a queued plain prompt to the last session carrying the answer text, plus an ack; the TUI form can still be answered by hand. Pinned in Task 3 tests.
- Same Telegram update delivered to several plugin instances: expect exactly one processing. Pinned in Task 3 tests (claim + prompt idempotency recorder).
- Stranger/other-chat messages and non-text messages: expect silent ignore / short ack, zero session actions. Pinned in Task 3 tests.
- Invalid answers (bad boolean, wrong multi-line count, multiselect value outside options): expect error ack, pending entry kept, no reply call. Pinned in Task 2 tests.
- Telegram API down at startup or mid-poll: expect backoff and recovery, event loop unaffected. Pinned in Task 3 tests (fetch throws twice, then succeeds).
- Startup backlog replay: expect older messages discarded, never prompted. Pinned in Task 3 tests.

---

### Task 1: `telegram()` returns `message_id`; pending registration

**Files:**
- Modify: `~/.config/opencode/plugins/windows-attention/index.ts`
- Create: `~/.config/telegram-notify/tests/windows-attention/strip.py`
- Create: `~/.config/telegram-notify/tests/windows-attention/node_modules/@opencode/plugin/package.json`
- Create: `~/.config/telegram-notify/tests/windows-attention/node_modules/@opencode/plugin/index.mjs`
- Create: `~/.config/telegram-notify/tests/windows-attention/test.mjs`

**Interfaces:**
- Consumes: existing `claim(eventID)`, `toast(title, message)`, env keys `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`.
- Produces:
  - `tgEnv(): { token: string; chatId: string }` — reads env file, empty strings when missing.
  - `telegram(title: string, message: string): Promise<number | null>` — returns `result.message_id`, null on any failure; 10 s timeout.
  - `registerPending(ctx: any, messageID: number, entry: object): Promise<void>` — merges into storage `tg-pending`, prunes `at` older than 24 h, caps 50 by `at`.
  - Pending entry shape: `{kind:"form"|"permission", sessionID:string, formID?:string, requestID?:string, fields?:{key:string,type:string,options?:{value:string}[],custom?:boolean}[], label:string, at:number}`.
  - In form branch: `void telegram(...).then((id) => { if (id) return registerPending(ctx, id, {...}) })` with `label` = first field description/title; permission branch analogous with `requestID = event.data.id`.
  - Event loop writes storage `tg-last-session`: form branch `event.data.form.sessionID`, permission branch `event.data.sessionID`, execution branch only after the existing parent-check passes.

- [ ] **Step 1: Create test harness skeleton**

Create `strip.py` (type-stripper for the copy, as used before):

```python
import pathlib, re, sys
src = pathlib.Path(sys.argv[1]).read_text()
src = re.sub(r"\s+as\s+any\b", "", src)
src = re.sub(r"(\w+):\s*(?:string|boolean|any|number)(?:\[\])?(?=\s*[,\)=;{])", r"\1", src)
src = re.sub(r"(\)\s*):\s*(?:string|boolean|any|number)(?:\[\])?(?=\s*[,\)=;{])", r"\1", src)
pathlib.Path(sys.argv[2]).write_text(src)
```

Stub `@opencode/plugin`: `package.json` = `{"name":"@opencode/plugin","version":"0.0.0","type":"module","main":"index.mjs"}`, `index.mjs` = `export const Plugin = { define: (x) => x };`

`test.mjs` harness (will grow in Tasks 2-3; final form in Task 4): stubs `globalThis.fetch` recording `{url, body}` and answering `sendMessage` with incrementing `message_id` starting 9001; fake `ctx` with `event.subscribe` async-gen yielding scenario events, `session.get` returning `{title:"Тестовая", parentID:null}`, in-memory `storage` Map wrapped in async get/set with JSON deep copy, `location:{directory:"/home/rustam/projects/module3"}`. After `plugin.setup(ctx)`, wait 500 ms, run assertions, print PASS/FAIL per check, exit code.

- [ ] **Step 2: Run harness against current plugin (regression baseline)**

Run: `cp ~/.config/opencode/plugins/windows-attention/index.ts ~/.config/telegram-notify/tests/windows-attention/index.ts && cd ~/.config/telegram-notify/tests/windows-attention && python3 strip.py index.ts index.mjs && PATH=/usr/bin:/bin node test.mjs`
Expected: existing notification checks PASS (4 sendMessage calls for permission+dup-claim, form, succeeded, failed).

- [ ] **Step 3: Implement `tgEnv`, message_id return, `registerPending`, last-session writes**

Modify `telegram()` per Interfaces; parse `result.message_id` from the JSON response. Wire `.then` registration in form/permission branches only (execution branches keep plain `void telegram(...)`).

- [ ] **Step 4: Add Task 1 assertions and run**

Assertions: after form event, storage `tg-pending` has key `9002` (second send) with `kind:"form"`, correct `formID`/`sessionID`, `fields[0].key`; after permission event, entry `kind:"permission"` with `requestID`; `tg-last-session` set; execution events create no pending entries. Prune check: pre-seed storage `tg-pending` with `{old: {kind:"form", sessionID:"s", formID:"f", label:"старый", at: Date.now() - 25*3600e3}}` before setup; after the form event registration, key `old` is gone.
Expected: all PASS, exit 0.

### Task 2: Answer coercion and permission parsing (pure helpers)

**Files:**
- Modify: `~/.config/opencode/plugins/windows-attention/index.ts`
- Test: `~/.config/telegram-notify/tests/windows-attention/test.mjs`

**Interfaces:**
- Consumes: pending entry `fields` from Task 1.
- Produces:
  - `parsePermissionDecision(text: string): "once" | "always" | "reject" | null` — trimmed lower-case; `да|разреши|allow|ok|once|1`->once, `всегда|always`->always, `нет|запрети|reject|стоп`->reject.
  - `coerceFieldValue(field: any, raw: string): {ok:true, value:unknown} | {ok:false, error:string}` — string: trimmed raw; number/integer: `Number(raw.replace(",", "."))`, finite and (integer: `Number.isInteger`); boolean: `да|true|yes|1`->true, `нет|false|no|0`->false; multiselect: split `/[,\n]/`, trim, drop empties, if `field.options` and not `field.custom` every value must be an option `value`.
  - `buildFormAnswer(fields: any[], text: string): {ok:true, answer:Record<string,unknown>} | {ok:false, error:string}` — 1 field: whole trimmed text coerced; >1 fields: non-empty lines count must equal fields length, coerced in order.
  - Named export for tests: `export const __telegram = { parsePermissionDecision, buildFormAnswer, processTelegramUpdate, startTelegramPolling }` (last two added in Task 3; add progressively).

- [ ] **Step 1: Write failing unit checks in harness**

Import `__telegram` from `./index.mjs`; assert: `parsePermissionDecision(" Да ")==="once"`, `"всегда"->"always"`, `"нет"->"reject"`, `"хм"->null`; boolean field `"может быть"` -> `ok:false`; number field `"1,5"` -> `1.5`; integer `"2.5"` -> `ok:false`; multiselect options `[a,b]`, raw `"a, c"` -> `ok:false`, raw `"a,b"` -> `["a","b"]`; two-field form with 1 line -> `ok:false`, with 2 lines -> answer map by keys.
Expected: FAIL (helpers undefined).

- [ ] **Step 2: Run harness, confirm failure**

Expected: TypeError/undefined helper failures, exit 1.

- [ ] **Step 3: Implement the three helpers**

Pure functions, no I/O, no ctx. Error strings in Russian, short, naming the expected format.

- [ ] **Step 4: Run harness**

Expected: all Task 2 checks PASS, Task 1 regression checks still PASS.

### Task 3: Poll loop and update routing

**Files:**
- Modify: `~/.config/opencode/plugins/windows-attention/index.ts`
- Test: `~/.config/telegram-notify/tests/windows-attention/test.mjs`

**Interfaces:**
- Consumes: `tgEnv()`, `telegram()`, pending storage from Task 1, helpers from Task 2, `claim()`.
- Produces:
  - `processTelegramUpdate(ctx: any, update: any): Promise<void>` — never throws. Steps: `if (!claim("tg-" + update.update_id)) return`; ignore without chat/from match; non-text message -> ack `telegram("Telegram", "Присылайте текстовые сообщения")` and return; strip `@BotName` suffix from commands.
    - `/help`: ack with instructions (reply to question, reply да/всегда/нет to permission, plain text goes to agent, `/pending` list).
    - `/pending`: ack listing pending labels (or `Нет ожидающих вопросов`).
    - Reply to known pending: form -> `buildFormAnswer(entry.fields, text)`; invalid -> ack error, keep entry; valid -> `ctx.session.form.reply({sessionID, formID, answer})`, delete entry, ack `Ответ отправлен агенту`. Permission -> `parsePermissionDecision`; null -> ack formats, keep entry; else `ctx.permission.reply({sessionID, requestID, decision})`, delete, ack. Catch errors: if message matches `/settled|not ?found|already/i` delete entry and ack closed; else ack error first line, keep entry.
    - Otherwise plain prompt: sessionID from storage `tg-last-session`, else newest root from `await ctx.session.list({directory: ctx.location.directory, limit: 20})` by `time.updated` desc without `parentID`; none -> ack error. Call `ctx.session.prompt({sessionID, id: "msg_tg" + update.update_id, text: "Сообщение из Telegram:\n" + text, delivery: "queue", metadata: {source: "telegram"}})`; ack `Сообщение передано агенту`.
  - `startTelegramPolling(ctx: any, signal: AbortSignal): Promise<void>` — if storage `tg-offset` absent: one GET `getUpdates?timeout=0&allowed_updates=["message"]`, set offset to max `update_id`+1 (or 0), store it, discard results. Loop while not aborted: GET `getUpdates?offset=<n>&timeout=25&allowed_updates=["message"]` with `signal`; for each update call `processTelegramUpdate`, then store offset `update_id+1` after each update; on any thrown error sleep 2 s and continue. Missing token/chatId -> return immediately.

- [ ] **Step 1: Extend harness fetch stub for getUpdates**

Stub routes by URL: `sendMessage` as before; `getUpdates` returns queued scenario updates parsed from query (`timeout=0` returns backlog list, `timeout=25` returns next batch then awaits abort-aware sleep 20 ms and returns `[]`). Record prompt/form/permission calls on fake ctx recorders. Seed scenario: after Task 1 events registered pending (form message_id 9002, permission 9001-ish — read ids from storage at runtime, do not hardcode).

Scenario steps in one polling run: (a) stranger update (chat.id 111) text `привет` -> zero recorders; (b) owner reply to form message_id with `да` for boolean field -> form.reply recorded once, pending entry removed, ack sent; (c) owner reply to permission message_id text `всегда` -> permission.reply decision `always`; (d) owner plain text `запусти тесты` -> one prompt, `delivery:"queue"`, id `msg_tg<update_id>`; before (d), delete storage `tg-last-session` and stub `ctx.session.list` returning root sessions `[{id:"ses_new", time:{updated:200}}, {id:"ses_old", time:{updated:100}}, {id:"ses_child", parentID:"ses_new", time:{updated:300}}]` -> prompt goes to `ses_new` (list fallback, children excluded); (e) same plain update delivered again -> prompt recorder still 1 (claim); (f) reply to unknown message_id 424242 text `вот ответ` -> prompt recorded (fallback), ack sent; (g) `/pending` -> ack contains a still-pending label seeded manually in storage.
Expected before implementation: FAIL (no polling/helpers wired).

- [ ] **Step 2: Run harness, confirm failure**

Expected: poll-related checks FAIL, exit 1.

- [ ] **Step 3: Implement `processTelegramUpdate` and `startTelegramPolling`**

Per Interfaces. Poll uses `fetch(url, {signal})`; sleep helper `await new Promise((r) => setTimeout(r, 2000))` between error retries only.

- [ ] **Step 4: Extend harness: backlog + resilience checks**

Backlog: fresh storage (no `tg-offset`), stub `timeout=0` returns update id 10 text `старое`, `timeout=25` returns `[]`; start polling, wait 300 ms, abort; assert zero prompt calls and storage offset `11`.
Resilience: `getUpdates` throws for first two calls, then returns one plain owner update; assert prompt eventually recorded and loop did not throw. Invalid boolean reply check from Review Focus: seed pending boolean form, reply `может быть` -> no form.reply call, entry still present, error ack sent.

- [ ] **Step 5: Run full harness**

Expected: ALL PASS (Tasks 1-3 checks), exit 0. Call cleanup/abort at end so the process exits.

### Task 4: Wire polling into `setup()` and live verification

**Files:**
- Modify: `~/.config/opencode/plugins/windows-attention/index.ts`

**Interfaces:**
- Consumes: `startTelegramPolling(ctx, signal)` from Task 3.
- Produces: in `setup`, alongside the event loop: `void startTelegramPolling(ctx, controller.signal).catch((e) => console.error("windows-attention telegram polling:", e))`; existing cleanup `() => controller.abort()` stops both loops.

- [ ] **Step 1: Wire polling into setup**

One line per Interfaces; no other setup changes.

- [ ] **Step 2: Copy fresh plugin to harness and run all tests**

Run the Task 1 command. Expected: ALL PASS. Also run a syntax sanity pass: stripped copy parses under node (covered by harness import).

- [ ] **Step 3: Restart OpenCode and live-test form reply**

Ask user to restart OpenCode. Then in the new session call the question tool with one question; user replies in Telegram to the bot's «Нужен ваш ответ» message. Expected: TUI question settles with the Telegram text, ack arrives in Telegram. If it fails, read `~/.local/share/opencode/log/opencode.log` for `windows-attention` errors before changing code.

- [ ] **Step 4: Live-test plain message and permission path**

Plain: user sends any text to the bot (no reply); expected: it appears as a queued user message in the session (`Сообщение из Telegram: ...`) next turn. Permission: trigger any permission prompt if one occurs naturally; user replies `да` in Telegram; expected: prompt settles once. If no natural permission occurs, report form+plain paths verified and permission path verified only by harness.

## Execution ledger (inline, 2026-12-16)

Ruling: git/worktree/ledger machinery of executing-plans skipped — files are outside any repo and AGENTS.md forbids commits without explicit request; this file is the ledger. Cost if wrong: none persisted (harness in tests dir is the record).

- Task 1: complete — RED (pending checks FAIL, baseline PASS) → GREEN, harness exit 0.
- Task 2: complete — RED (helper checks FAIL) → GREEN, harness exit 0.
- Task 3: complete — RED (process/startPoll missing) → GREEN, 36 checks PASS.
- Task 4: complete except live steps 3-4 — polling wired into setup, full harness PASS after wiring. Live verification pending user restart + Telegram reply.
- Final review: fresh-context reviewer returned Request changes (C1 session.list page shape, C2 single-slot claim redelivery, I1 drain ok/limit, I2 pending RMW races, I3 multi-poller offset, I4 silent prompt failure).
- Final fix pass: complete — each item RED (harness failures incl. live `sessions.filter is not a function`) → GREEN; full harness 44/44 PASS exit 0. Fixes: page.data unwrap (+ harness stub page shape), per-update claim lock files, per-entry pending keys via storage scan/remove, leader-lock poller with heartbeat + max-guarded offset, paged drain with ok check, prompt retry via list fallback + error ack, options/decisions listed in Telegram notifications (user report).
- Live verification: plain Telegram message path verified live (message injected into session). Form path first live attempt answered in TUI, not Telegram — inconclusive, retest pending.
- Post-review addendum (user report "options not visible in bot"): Telegram form notifications now list field options ("Варианты: ..."), permission notifications list decisions. Plain Telegram messages auto-settle when exactly one LIVE pending form/permission exists and the text matches an option/decision (liveness checked via session.form.list / permission.list, so orphan pending entries from TUI-answered questions do not block it). Harness 47/47 PASS.
- Deferred minors (reviewer, not fixed): expiry timing-dependent; event claim() TOCTOU/stale semantics; Telegram 4096-char limit unhandled; coercion gaps for hidden/external/conditional fields and server constraints, options not validated for string fields; settled-detection by error-text regex; corrupt empty-fields entry never cleared; command parsing case-sensitive, /start treated as prompt; child session may be recorded on session.get failure; poll client timeout/429/sleep-abort/log nits; event loop has no resubscribe; harness had blind spots now partly covered.
- Outage fix (user report "cannot send messages from bot"): leader pid died leaving stale tg-poller.lock; all live instances had exited as non-leaders. Fixed: non-leader pollers retry claim every 15 s and take over; fetch client timeouts via AbortSignal.any (28 s long-poll, 10 s drain). Harness 52/52 PASS incl. takeover test. Live: lock now held by pid 484 with updating heartbeat; queued outage messages expected to deliver.
