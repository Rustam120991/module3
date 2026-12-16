import { Plugin } from "@opencode/plugin"
import { spawn } from "node:child_process"
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"


const MARKER = "/home/rustam/.local/share/opencode/windows-attention-seen.json"
const LOCK = MARKER + ".lock"

// One event can reach several plugin instances (per-location / per-server);
// claim it atomically so the user gets exactly one toast.
function claim(eventID: string): boolean {
  try {
    const st = statSync(LOCK)
    if (Date.now() - st.mtimeMs > 10_000) unlinkSync(LOCK)
  } catch {}
  try {
    closeSync(openSync(LOCK, "wx"))
  } catch {
    return false
  }
  try {
    try {
      const prev = JSON.parse(readFileSync(MARKER, "utf8"))
      if (prev.id === eventID && Date.now() - prev.at < 60_000) return false
    } catch {}
    writeFileSync(MARKER, JSON.stringify({ id: eventID, at: Date.now() }))
    return true
  } finally {
    try {
      unlinkSync(LOCK)
    } catch {}
  }
}

const TOAST_PS = `
# Title/msg travel in a UTF-8 JSON payload file: WSL interop drops custom
# env vars, and non-ASCII in argv/env is unreliable.
$payload = "__PAYLOAD__"
$j = Get-Content -LiteralPath $payload -Raw -Encoding UTF8 | ConvertFrom-Json
$title = [string]$j.title
$msg = [string]$j.msg
Remove-Item -LiteralPath $payload -ErrorAction SilentlyContinue
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$t = [System.Security.SecurityElement]::Escape($title)
$m = [System.Security.SecurityElement]::Escape($msg)
$xml.LoadXml("<toast><visual><binding template=\`"ToastGeneric\`"><text placement=\`"attribution\`">OpenCode</text><text>$t</text><text>$m</text></binding></visual></toast>")
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
$appid = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appid).Show($toast)
`

function toast(title: string, message: string) {
  const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160)
  try {
    const name = `toast-${process.pid}-${Date.now()}.json`
    const wslPath = `/mnt/c/Users/Public/opencode-grade/${name}`
    const winPath = `C:\\Users\\Public\\opencode-grade\\${name}`
    writeFileSync(wslPath, "\uFEFF" + JSON.stringify({ title: clean(title), msg: clean(message) }), "utf8")
    const ps = TOAST_PS.replace("__PAYLOAD__", winPath)
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
      { detached: true, stdio: "ignore" },
    )
    child.on("error", () => {})
    child.unref()
  } catch {
    // powershell.exe unavailable (not WSL) - built-in TUI notifications still apply
  }
}

function tgEnv() {
  try {
    const env = readFileSync("/home/rustam/.config/telegram-notify/env", "utf8")
    const get = (k: string) =>
      env.split("\n").find((l) => l.startsWith(k + "="))?.slice(k.length + 1).trim()
    return { token: get("TELEGRAM_BOT_TOKEN") ?? "", chatId: get("TELEGRAM_CHAT_ID") ?? "" }
  } catch {
    return { token: "", chatId: "" }
  }
}

async function telegram(title: string, message: string) {
  try {
    const { token, chatId } = tgEnv()
    if (!token || !chatId) return null
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: `${title}\n${message}` }),
      signal: AbortSignal.timeout(10_000),
    })
    const j: any = await res.json().catch(() => null)
    return j?.result?.message_id ?? null
  } catch {
    return null
  }
}

function scanEntries(scan: any) {
  const raw = scan?.entries ?? scan ?? []
  const arr = Array.isArray(raw) ? raw : []
  return arr.map((e: any) => (Array.isArray(e) ? { key: e[0], value: e[1] } : e))
}

async function registerPending(ctx: any, messageID: number, entry: any) {
  try {
    const now = Date.now()
    await ctx.storage.set("tg-pending-" + messageID, { ...entry, at: now })
    const entries = scanEntries(await ctx.storage.scan({ prefix: "tg-pending-" }).catch(() => null))
    const alive = entries.filter((e: any) => e?.key && e?.value && now - (e.value.at ?? now) <= 24 * 3600e3)
    for (const e of entries) {
      if (!alive.includes(e)) await ctx.storage.remove(e.key).catch(() => {})
    }
    alive.sort((a: any, b: any) => (a.value.at ?? 0) - (b.value.at ?? 0))
    while (alive.length > 50) {
      const e = alive.shift()
      if (e) await ctx.storage.remove(e.key).catch(() => {})
    }
  } catch {}
}

function claimUpdate(updateID: number) {
  try {
    const dir = "/home/rustam/.local/share/opencode/tg-claims"
    try {
      mkdirSync(dir, { recursive: true })
    } catch {}
    try {
      for (const f of readdirSync(dir)) {
        try {
          const st = statSync(dir + "/" + f)
          if (Date.now() - st.mtimeMs > 60000) unlinkSync(dir + "/" + f)
        } catch {}
      }
    } catch {}
    closeSync(openSync(dir + "/tg-" + updateID + ".lock", "wx"))
    return true
  } catch {
    return false
  }
}

async function newestRootSession(ctx: any) {
  const page: any = await ctx.session.list({ directory: ctx.location.directory, limit: 20 })
  const sessions = Array.isArray(page) ? page : page?.data ?? []
  const roots = sessions
    .filter((s: any) => !s.parentID)
    .sort((a: any, b: any) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0))
  return roots[0]?.id
}

function parsePermissionDecision(text: string) {
  const t = text.trim().toLowerCase()
  if (["да", "разреши", "allow", "ok", "once", "1"].includes(t)) return "once"
  if (["всегда", "always"].includes(t)) return "always"
  if (["нет", "запрети", "reject", "стоп"].includes(t)) return "reject"
  return null
}

function coerceFieldValue(field: any, raw: string) {
  const t = raw.trim()
  if (field.type === "number" || field.type === "integer") {
    const n = Number(t.replace(",", "."))
    if (!Number.isFinite(n)) return { ok: false, error: "нужно число" }
    if (field.type === "integer" && !Number.isInteger(n)) return { ok: false, error: "нужно целое число" }
    return { ok: true, value: n }
  }
  if (field.type === "boolean") {
    const l = t.toLowerCase()
    if (["да", "true", "yes", "1"].includes(l)) return { ok: true, value: true }
    if (["нет", "false", "no", "0"].includes(l)) return { ok: true, value: false }
    return { ok: false, error: "ответьте «да» или «нет»" }
  }
  if (field.type === "multiselect") {
    const vals = t.split(/[,\n]/).map((s: string) => s.trim()).filter(Boolean)
    if (field.options?.length && !field.custom) {
      const allowed = field.options.map((o: any) => o.value)
      const bad = vals.find((v: string) => !allowed.includes(v))
      if (bad) return { ok: false, error: `недопустимое значение: ${bad}` }
    }
    return { ok: true, value: vals }
  }
  return { ok: true, value: t }
}

function buildFormAnswer(fields: any[], text: string) {
  if (fields.length === 1) {
    const c = coerceFieldValue(fields[0], text)
    if (!c.ok) return c
    return { ok: true, answer: { [fields[0].key]: c.value } }
  }
  const lines = text.split("\n").map((s: string) => s.trim()).filter(Boolean)
  if (lines.length !== fields.length) {
    return { ok: false, error: `нужно ${fields.length} строк — по одной на каждый вопрос` }
  }
  const answer: any = {}
  for (let i = 0; i < fields.length; i++) {
    const c = coerceFieldValue(fields[i], lines[i])
    if (!c.ok) return c
    answer[fields[i].key] = c.value
  }
  return { ok: true, answer }
}

async function settleForm(ctx: any, key: string, entry: any, text: string) {
  const built = buildFormAnswer(entry.fields ?? [], text)
  if (!built.ok) {
    await telegram("Telegram", "Не удалось принять ответ: " + built.error)
    return
  }
  try {
    await ctx.session.form.reply({ sessionID: entry.sessionID, formID: entry.formID, answer: built.answer })
  } catch (e: any) {
    const m = String(e?.message ?? e)
    if (/settled|not ?found|already/i.test(m)) {
      await ctx.storage.remove(key).catch(() => {})
      await telegram("Telegram", "Вопрос уже закрыт")
    } else {
      await telegram("Telegram", "Не удалось отправить ответ: " + m.split("\n")[0])
    }
    return
  }
  await ctx.storage.remove(key).catch(() => {})
  await telegram("Telegram", "Ответ отправлен агенту")
}

async function settlePermission(ctx: any, key: string, entry: any, text: string) {
  const decision = parsePermissionDecision(text)
  if (!decision) {
    await telegram("Telegram", "Ответьте одним словом: да, всегда или нет")
    return
  }
  try {
    await ctx.permission.reply({ sessionID: entry.sessionID, requestID: entry.requestID, decision })
  } catch (e: any) {
    const m = String(e?.message ?? e)
    if (/settled|not ?found|already/i.test(m)) {
      await ctx.storage.remove(key).catch(() => {})
      await telegram("Telegram", "Разрешение уже закрыто")
    } else {
      await telegram("Telegram", "Не удалось отправить ответ: " + m.split("\n")[0])
    }
    return
  }
  await ctx.storage.remove(key).catch(() => {})
  await telegram("Telegram", "Ответ отправлен агенту")
}

function lastAssistantText(messages: any) {
  const list = Array.isArray(messages) ? messages : messages?.data ?? []
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    if (!m || (m.type !== "assistant" && m.role !== "assistant")) continue
    const parts = (m.content ?? m.parts ?? []).filter((p: any) => p?.type === "text" && typeof p.text === "string")
    const t = parts.map((p: any) => p.text).join("\n").trim()
    if (t) return t
  }
  return ""
}

function splitTelegram(text: string) {
  const limit = 4000
  const out: string[] = []
  let rest = text
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit)
    if (cut < 1000) cut = limit
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n/, "")
  }
  if (rest) out.push(rest)
  return out.length ? out : [""]
}

async function livePending(ctx: any, entries: any[]) {
  const forms: any[] = []
  const perms: any[] = []
  for (const e of entries) {
    try {
      if (e?.value?.kind === "form") {
        const r: any = await ctx.session.form.list({ sessionID: e.value.sessionID })
        const list = Array.isArray(r) ? r : r?.data ?? []
        if (list.some((f: any) => f.id === e.value.formID)) forms.push(e)
      } else if (e?.value?.kind === "permission") {
        const r: any = await ctx.permission.list({ sessionID: e.value.sessionID })
        const list = Array.isArray(r) ? r : r?.data ?? []
        if (list.some((p: any) => p.id === e.value.requestID)) perms.push(e)
      }
    } catch {}
  }
  return { forms, perms }
}

async function processTelegramUpdate(ctx: any, update: any) {
  try {
    if (!claimUpdate(update.update_id)) return
    const msg = update.message
    if (!msg) return
    const { token, chatId } = tgEnv()
    if (!token || !chatId) return
    if (String(msg.chat?.id) !== String(chatId) || String(msg.from?.id) !== String(chatId)) return
    const rawText = typeof msg.text === "string" ? msg.text : ""
    if (!rawText.trim()) {
      await telegram("Telegram", "Присылайте текстовые сообщения")
      return
    }
    const text = rawText.trim()
    const cmd = text.split(/\s+/)[0].replace(/@\S+$/, "")
    if (cmd === "/help") {
      await telegram(
        "Telegram",
        "Отвечайте reply на сообщение о вопросе — текст уйдёт агенту.\nReply на разрешение: да, всегда или нет.\nЕсли ждёт один вопрос, можно просто написать вариант словом.\nОбычное сообщение попадёт в сессию новым ходом.\n/pending — ожидающие вопросы.",
      )
      return
    }
    if (cmd === "/pending") {
      const entries = scanEntries(await ctx.storage.scan({ prefix: "tg-pending-" }).catch(() => null))
      const labels = entries.map((e: any) => e?.value?.label).filter(Boolean)
      await telegram(
        "Telegram",
        labels.length
          ? "Ожидают ответа:\n" + labels.join("\n") + "\nОтветьте reply на соответствующее сообщение."
          : "Нет ожидающих вопросов",
      )
      return
    }
    const replyID = msg.reply_to_message?.message_id
    const entry = replyID ? await ctx.storage.get("tg-pending-" + replyID).catch(() => undefined) : undefined
    if (entry && entry.kind === "form") {
      await settleForm(ctx, "tg-pending-" + replyID, entry, text)
      return
    }
    if (entry && entry.kind === "permission") {
      await settlePermission(ctx, "tg-pending-" + replyID, entry, text)
      return
    }
    const pendEntries = scanEntries(await ctx.storage.scan({ prefix: "tg-pending-" }).catch(() => null))
    const live = await livePending(ctx, pendEntries)
    const formPend = live.forms
    const permPend = live.perms
    if (formPend.length === 1 && permPend.length === 0) {
      const fields = formPend[0].value.fields ?? []
      if (fields.length === 1 && fields[0].options?.length) {
        const opt = fields[0].options.find((o: any) => o.value === text || o.label === text)
        if (opt) {
          await settleForm(ctx, formPend[0].key, formPend[0].value, String(opt.value))
          return
        }
      }
    }
    if (permPend.length === 1 && formPend.length === 0 && parsePermissionDecision(text)) {
      await settlePermission(ctx, permPend[0].key, permPend[0].value, text)
      return
    }
    let sessionID = await ctx.storage.get("tg-last-session").catch(() => undefined)
    if (!sessionID) sessionID = await newestRootSession(ctx).catch(() => undefined)
    if (!sessionID) {
      await telegram("Telegram", "Нет активной сессии — начните ход в терминале")
      return
    }
    const sendPrompt = async (sid: any, suffix: string) =>
      ctx.session.prompt({
        sessionID: sid,
        id: "msg_tg" + update.update_id + suffix,
        text: "Сообщение из Telegram:\n" + text,
        delivery: "queue",
        metadata: { source: "telegram" },
      })
    try {
      await sendPrompt(sessionID, "")
    } catch {
      const fallback = await newestRootSession(ctx).catch(() => undefined)
      if (!fallback || fallback === sessionID) throw new Error("session prompt failed")
      await sendPrompt(fallback, "_r")
    }
    await telegram("Telegram", "Сообщение передано агенту")
  } catch (e: any) {
    await telegram("Telegram", "Не удалось обработать сообщение: " + String(e?.message ?? e).split("\n")[0])
    console.error("windows-attention telegram update:", e?.message ?? e)
  }
}

function claimLeader(path: string) {
  const token = process.pid + ":" + Date.now() + ":" + Math.random()
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx")
      writeFileSync(fd, token)
      closeSync(fd)
      return token
    } catch {
      try {
        const st = statSync(path)
        if (Date.now() - st.mtimeMs < 35000) return null
        unlinkSync(path)
      } catch {
        return null
      }
    }
  }
  return null
}

function withTimeout(signal: any, ms: number) {
  try {
    return AbortSignal.any([signal, AbortSignal.timeout(ms)])
  } catch {
    return signal
  }
}

async function startTelegramPolling(ctx: any, signal: any, leaderPath: any) {
  const { token, chatId } = tgEnv()
  if (!token || !chatId) return
  const lockPath = leaderPath ?? "/home/rustam/.local/share/opencode/tg-poller.lock"
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  let held = claimLeader(lockPath)
  while (!held && !signal.aborted) {
    await sleep(15000)
    held = claimLeader(lockPath)
  }
  if (!held) return
  const base = "https://api.telegram.org/bot" + token + "/getUpdates"
  const allowed = encodeURIComponent(JSON.stringify(["message"]))
  const heartbeat = () => {
    try {
      if (readFileSync(lockPath, "utf8") === held) utimesSync(lockPath, new Date(), new Date())
    } catch {}
  }
  const storeOffset = async (value: number) => {
    const cur = await ctx.storage.get("tg-offset").catch(() => undefined)
    if (cur == null || value > cur) await ctx.storage.set("tg-offset", value).catch(() => {})
  }
  try {
    let offset = await ctx.storage.get("tg-offset").catch(() => undefined)
    let drainOffset = 0
    while (offset == null && !signal.aborted) {
      heartbeat()
      try {
        const res = await fetch(base + "?offset=" + drainOffset + "&limit=100&timeout=0&allowed_updates=" + allowed, { signal: withTimeout(signal, 10000) })
        const j: any = await res.json().catch(() => null)
        if (!j?.ok) throw new Error("drain failed")
        const results = j.result ?? []
        if (results.length) drainOffset = results.reduce((m: number, u: any) => Math.max(m, u.update_id + 1), drainOffset)
        if (results.length < 100) {
          offset = drainOffset
          await storeOffset(offset)
          break
        }
      } catch {
        if (signal.aborted) return
        await sleep(2000)
      }
    }
    while (!signal.aborted) {
      heartbeat()
      try {
        const res = await fetch(base + "?offset=" + offset + "&timeout=25&allowed_updates=" + allowed, { signal: withTimeout(signal, 28000) })
        const j: any = await res.json().catch(() => null)
        if (!j?.ok) throw new Error("getUpdates failed")
        for (const u of j.result ?? []) {
          await processTelegramUpdate(ctx, u)
          offset = u.update_id + 1
          await storeOffset(offset)
        }
      } catch {
        if (signal.aborted) return
        await sleep(2000)
      }
    }
  } finally {
    try {
      if (readFileSync(lockPath, "utf8") === held) unlinkSync(lockPath)
    } catch {}
  }
}

export const __telegram = { parsePermissionDecision, buildFormAnswer, registerPending, processTelegramUpdate, startTelegramPolling, lastAssistantText, splitTelegram, withTimeout }

export default Plugin.define({
  id: "windows-attention",
  setup(ctx) {
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["permission.asked", "form.created", "session.execution.succeeded", "session.execution.failed"],
          signal: controller.signal,
        })) {
          if (!claim(event.id)) continue
          if (event.type === "permission.asked") {
            const action = event.data?.action ?? "permission"
            const resources = (event.data?.resources ?? []).join(", ")
            const meta: any = event.data?.metadata ?? {}
            const metaText =
              meta.message || meta.text || meta.title || meta.prompt || meta.question || ""
            const brief =
              event.data?.message ||
              metaText ||
              `${action}${resources ? ": " + resources : ""}`
            toast("Нужно разрешение", brief)
            void telegram("Нужно разрешение", brief + "\nОтветить: да / всегда / нет").then((id) => {
              if (id)
                void registerPending(ctx, id, {
                  kind: "permission",
                  sessionID: event.data.sessionID,
                  requestID: event.data.id,
                  label: brief,
                })
            })
            void ctx.storage.set("tg-last-session", event.data.sessionID).catch(() => {})
          } else if (event.type === "form.created") {
            const form: any = event.data?.form ?? {}
            // Question text lives in fields[].description; fields[].title is a
            // short header and form.title is generic ("Questions"), so lead
            // with the description or a toast only shows the header part.
            const texts: string[] = []
            for (const field of form.fields ?? []) {
              const t = String(field?.description || field?.title || "")
                .replace(/\s+/g, " ")
                .trim()
              if (t) texts.push(t)
            }
            let brief = texts[0] ?? ""
            if (texts.length > 1) brief += ` (+${texts.length - 1})`
            if (!brief && form.title && form.title !== "Questions") brief = form.title
            const optionsText = (form.fields ?? [])
              .map((f: any) => {
                let line = f.description || f.title || f.key
                if (f.options?.length)
                  line += `\nВарианты: ${f.options.map((o: any) => o.label ?? o.value).join(" / ")}`
                return line
              })
              .join("\n")
            toast("Нужен ваш ответ", brief || "Агент ждёт вашего ответа")
            void telegram("Нужен ваш ответ", optionsText || brief || "Агент ждёт вашего ответа").then((id) => {
              if (id)
                void registerPending(ctx, id, {
                  kind: "form",
                  sessionID: event.data.form.sessionID,
                  formID: event.data.form.id,
                  fields: event.data.form.fields,
                  label: brief,
                })
            })
            void ctx.storage.set("tg-last-session", event.data.form.sessionID).catch(() => {})
          } else if (event.type === "session.execution.succeeded" || event.type === "session.execution.failed") {
            const sessionID = (event.data as any)?.sessionID
            let title = ""
            try {
              const session: any = sessionID ? await ctx.session.get({ sessionID }) : null
              if (session?.parentID) continue
              title = session?.title ?? ""
            } catch {}
            if (sessionID) void ctx.storage.set("tg-last-session", sessionID).catch(() => {})
            if (event.type === "session.execution.failed") {
              const err = (event.data as any)?.error?.message || "Агент завершился с ошибкой"
              toast("Операция завершена с ошибкой", title ? `${title}: ${err}` : err)
              void telegram("Операция завершена с ошибкой", title ? `${title}: ${err}` : err)
            } else {
              toast("Операция завершена", title || "Агент завершил работу")
              void (async () => {
                let full = ""
                try {
                  full = lastAssistantText(await ctx.session.context({ sessionID }))
                } catch {}
                const body = full ? (title ? title + "\n\n" + full : full) : title || "Агент завершил работу"
                for (const chunk of splitTelegram(body)) await telegram("Операция завершена", chunk)
              })()
            }
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("windows-attention plugin:", error)
        }
      }
    })()
    void startTelegramPolling(ctx, controller.signal).catch((e: any) =>
      console.error("windows-attention telegram polling:", e?.message ?? e),
    )
    return () => controller.abort()
  },
})
