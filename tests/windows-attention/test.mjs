import { readFileSync, writeFileSync, utimesSync, unlinkSync } from "node:fs";
const OWNER = Number((readFileSync("/home/rustam/.config/telegram-notify/env", "utf8").split("\n").find((l) => l.startsWith("TELEGRAM_CHAT_ID=")) ?? "").slice(17).trim());
const calls = [];
const getUpdatesCalls = [];
const formReplies = [];
const permReplies = [];
const promptCalls = [];
let nextMsgId = 9001;
let guQueue = [];
let backlog = [];
let guThrowLeft = 0;
let drainFailLeft = 0;
const promptAttempts = [];
const liveForms = new Map();
const livePerms = new Map();
let listResult = [];

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes("/sendMessage")) {
    const body = JSON.parse(opts.body);
    const id = nextMsgId++;
    calls.push({ body, id });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: id } }) };
  }
  if (u.includes("/getUpdates")) {
    getUpdatesCalls.push(u);
    if (guThrowLeft > 0) { guThrowLeft--; throw new Error("network down"); }
    const url = new URL(u);
    if (url.searchParams.get("timeout") === "0") {
      if (drainFailLeft > 0) { drainFailLeft--; return { ok: false, json: async () => ({ ok: false, description: "Internal Server Error" }) }; }
      const off = Number(url.searchParams.get("offset") ?? 0);
      const lim = Number(url.searchParams.get("limit") ?? 100);
      const ret = backlog.filter((x) => x.update_id >= off).slice(0, lim);
      if (ret.length) return { ok: true, json: async () => ({ ok: true, result: ret }) };
      return { ok: true, json: async () => ({ ok: true, result: [] }) };
    }
    const ret = guQueue.shift() ?? [];
    if (ret.length) return { ok: true, json: async () => ({ ok: true, result: ret }) };
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true, json: async () => ({ ok: true, result: [] }) };
  }
  throw new Error("unexpected fetch");
};

const storageMap = new Map();
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
storageMap.set("tg-pending-old", {
  kind: "form", sessionID: "sesX", formID: "fold", label: "старый", at: Date.now() - 25 * 3600e3,
});

const pfx = "x" + Date.now();
const events = [
  { id: pfx + "-1", type: "permission.asked", data: { id: "perm1", sessionID: "ses1", action: "edit", resources: ["a.ts"], metadata: {} } },
  { id: pfx + "-1", type: "permission.asked", data: { id: "perm1", sessionID: "ses1", action: "edit", resources: ["a.ts"], metadata: {} } },
  { id: pfx + "-2", type: "form.created", data: { form: { id: "form1", sessionID: "ses1", title: "Вопрос", fields: [{ key: "agree", type: "boolean", description: "Согласны?", options: [{ value: "yes", label: "Да" }, { value: "no", label: "Нет" }] }] } } },
  { id: pfx + "-3", type: "session.execution.succeeded", data: { sessionID: "ses1" } },
  { id: pfx + "-4", type: "session.execution.failed", data: { sessionID: "ses1", error: { message: "boom" } } },
];

const ctx = {
  event: {
    subscribe: async function* () {
      for (const e of events) yield e;
    },
  },
  session: {
    get: async () => ({ title: "Тестовая", parentID: null }),
    context: async () => [
      { type: "user", text: "вопрос" },
      { type: "assistant", content: [{ type: "reasoning", text: "думаю" }, { type: "text", text: "Полный ответ строка1" }, { type: "text", text: "строка2" }] },
      { type: "assistant", content: [{ type: "tool", text: "x" }] },
    ],
    list: async () => ({ data: listResult, cursor: { next: null } }),
    prompt: async (inp) => {
      promptAttempts.push(inp);
      if (inp.sessionID === "ses_gone") throw new Error("SessionNotFoundError: gone");
      promptCalls.push(inp);
      return {};
    },
    form: {
      list: async ({ sessionID }) => [...liveForms.values()].filter((f) => f.sessionID === sessionID),
      reply: async (inp) => { formReplies.push(inp); liveForms.delete(inp.formID); },
    },
  },
  permission: {
    list: async ({ sessionID }) => [...livePerms.values()].filter((p) => p.sessionID === sessionID),
    reply: async (inp) => { permReplies.push(inp); livePerms.delete(inp.requestID); },
  },
  storage: {
    get: async (k) => clone(storageMap.get(k)),
    set: async (k, v) => { storageMap.set(k, clone(v)); },
    remove: async (k) => { storageMap.delete(k); },
    scan: async ({ prefix }) => ({
      entries: [...storageMap.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([key, value]) => ({ key, value: clone(value) })),
    }),
  },
  location: { directory: "/home/rustam/projects/module3" },
};

const pluginMod = await import("./index.mjs");
const plugin = pluginMod.default;
const __telegram = pluginMod.__telegram ?? {};
const cleanup = plugin.setup(ctx);
await new Promise((r) => setTimeout(r, 600));

const texts = calls.map((c) => c.body.text);
const pending = {};
for (const [k, v] of storageMap.entries()) {
  if (k.startsWith("tg-pending-")) pending[k.slice("tg-pending-".length)] = v;
}
const checks = [];
const check = (name, ok) => checks.push([name, ok]);

// Task 1: baseline notifications + pending registration
check("baseline 4 sendMessage calls (dup deduped)", calls.length === 4);
check("baseline permission text", texts.some((t) => t.includes("Нужно разрешение")));
check("baseline form text", texts.some((t) => t.includes("Нужен ваш ответ") && t.includes("Согласны?")));
check("form telegram lists options", texts.some((t) => t.includes("Варианты: Да / Нет")));
check("permission telegram lists decisions", texts.some((t) => t.includes("да / всегда / нет")));
check("baseline success text", texts.some((t) => t.includes("Операция завершена") && t.includes("Тестовая")));
check("baseline failed text", texts.some((t) => t.includes("ошибкой") && t.includes("boom")));
check("success telegram contains full answer text", texts.some((t) => t.includes("Полный ответ строка1\nстрока2")));
{
  const splitT = __telegram.splitTelegram ?? (() => []);
  const long = "a".repeat(3500) + "\n" + "b".repeat(2000);
  const chunks = splitT(long);
  check("splitTelegram chunks <=4000", chunks.length > 1 && chunks.every((c) => c.length <= 4000));
  const lat = __telegram.lastAssistantText ?? (() => "");
  check("lastAssistantText skips reasoning/tool-only", lat([{ type: "assistant", content: [{ type: "text", text: "A" }] }, { type: "assistant", content: [{ type: "tool" }] }]) === "A");
}
check("pending form entry for msg 9002", pending[9002]?.kind === "form" && pending[9002]?.formID === "form1" && pending[9002]?.sessionID === "ses1" && pending[9002]?.fields?.[0]?.key === "agree");
check("pending permission entry for msg 9001", pending[9001]?.kind === "permission" && pending[9001]?.requestID === "perm1" && pending[9001]?.sessionID === "ses1");
check("old pending pruned", !("old" in pending));
check("pending count == 2 (execution creates none)", Object.keys(pending).length === 2);
check("tg-last-session recorded", storageMap.get("tg-last-session") === "ses1");

// Task 2: pure helpers
const parseP = __telegram.parsePermissionDecision ?? (() => "MISSING");
const buildA = __telegram.buildFormAnswer ?? (() => ({ ok: false, error: "MISSING" }));
check("perm parse да->once", parseP(" Да ") === "once");
check("perm parse всегда->always", parseP("всегда") === "always");
check("perm parse нет->reject", parseP("нет") === "reject");
check("perm parse хм->null", parseP("хм") === null);
check("bool да", buildA([{ key: "agree", type: "boolean" }], "да").answer?.agree === true);
check("bool invalid", buildA([{ key: "agree", type: "boolean" }], "может быть").ok === false);
check("number 1,5", buildA([{ key: "n", type: "number" }], "1,5").answer?.n === 1.5);
check("integer 2.5 invalid", buildA([{ key: "n", type: "integer" }], "2.5").ok === false);
check("multiselect bad value", buildA([{ key: "m", type: "multiselect", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }], "a, c").ok === false);
check("multiselect ok", JSON.stringify(buildA([{ key: "m", type: "multiselect", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }], "a,b").answer?.m) === JSON.stringify(["a", "b"]));
check("multi-field line count mismatch", buildA([{ key: "a", type: "string" }, { key: "b", type: "string" }], "одна строка").ok === false);
const two = buildA([{ key: "a", type: "string" }, { key: "b", type: "string" }], "строка1\nстрока2");
check("multi-field ok", two.ok === true && two.answer?.a === "строка1" && two.answer?.b === "строка2");
check("string single trimmed preserves inner newline", buildA([{ key: "s", type: "string" }], "  hello\nworld  ").answer?.s === "hello\nworld");

// Task 3: polling + routing
const processUpd = __telegram.processTelegramUpdate;
const startPoll = __telegram.startTelegramPolling;
const allTexts = () => calls.map((c) => c.body.text).join("\n");
let updId = 800000 + (Date.now() % 100000);
const mkUpd = (text, opts = {}) => ({
  update_id: updId++,
  message: {
    message_id: 5000 + updId,
    chat: { id: opts.chat ?? OWNER },
    from: { id: opts.from ?? OWNER },
    ...(text !== undefined ? { text } : {}),
    ...(opts.replyTo ? { reply_to_message: { message_id: opts.replyTo } } : {}),
  },
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (typeof processUpd !== "function" || typeof startPoll !== "function") {
  check("processTelegramUpdate exists", false);
  check("startTelegramPolling exists", false);
} else {
  // (a) stranger ignored
  let before = [formReplies.length, permReplies.length, promptCalls.length];
  await processUpd(ctx, mkUpd("привет", { chat: 111 }));
  check("(a) stranger ignored", formReplies.length === before[0] && permReplies.length === before[1] && promptCalls.length === before[2]);

  // (b) form reply boolean да
  const bUpd = mkUpd("да", { replyTo: 9002 });
  await processUpd(ctx, bUpd);
  check("(b) form reply settled", formReplies.length === 1 && formReplies[0].sessionID === "ses1" && formReplies[0].formID === "form1" && formReplies[0].answer?.agree === true);
  check("(b) pending form removed + ack", !storageMap.has("tg-pending-9002") && allTexts().includes("Ответ отправлен"));

  // (c) permission reply всегда
  await processUpd(ctx, mkUpd("всегда", { replyTo: 9001 }));
  check("(c) permission always", permReplies.length === 1 && permReplies[0].requestID === "perm1" && permReplies[0].decision === "always");
  check("(c) pending permission removed", !storageMap.has("tg-pending-9001"));

  // (d)+(e) plain message via session list fallback, then duplicate delivery
  storageMap.delete("tg-last-session");
  listResult = [
    { id: "ses_old", time: { updated: 100 } },
    { id: "ses_new", time: { updated: 200 } },
    { id: "ses_child", parentID: "ses_new", time: { updated: 300 } },
  ];
  const plainUpd = mkUpd("запусти тесты");
  await processUpd(ctx, plainUpd);
  check("(d) plain prompt to newest root", promptCalls.length === 1 && promptCalls[0].sessionID === "ses_new" && promptCalls[0].delivery === "queue" && promptCalls[0].id === "msg_tg" + plainUpd.update_id && promptCalls[0].text.includes("запусти тесты"));
  await processUpd(ctx, plainUpd);
  check("(e) duplicate update processed once", promptCalls.length === 1);

  // (f) reply to unknown message -> plain prompt fallback
  await processUpd(ctx, mkUpd("вот ответ", { replyTo: 424242 }));
  check("(f) unknown reply falls back to prompt", promptCalls.length === 2 && promptCalls[1].text.includes("вот ответ"));

  // (g) /pending
  storageMap.set("tg-pending-777", { kind: "form", sessionID: "ses1", formID: "f9", label: "Ожидающий вопрос", at: Date.now() });
  const pcBefore = promptCalls.length;
  await processUpd(ctx, mkUpd("/pending"));
  check("(g) /pending lists label, no prompt", allTexts().includes("Ожидающий вопрос") && promptCalls.length === pcBefore);

  // (h) invalid boolean keeps pending
  storageMap.set("tg-pending-778", { kind: "form", sessionID: "ses1", formID: "form1", fields: [{ key: "agree", type: "boolean" }], label: "Согласны?", at: Date.now() });
  await processUpd(ctx, mkUpd("может быть", { replyTo: 778 }));
  check("(h) invalid answer keeps pending, no reply call", formReplies.length === 1 && storageMap.has("tg-pending-778") && allTexts().includes("да"));

  // (i) non-text message ack, no prompt
  await processUpd(ctx, mkUpd(undefined));
  check("(i) non-text ack only", promptCalls.length === pcBefore && allTexts().includes("текстовые"));

  // (j) /help
  await processUpd(ctx, mkUpd("/help"));
  check("(j) /help ack", allTexts().includes("/pending"));

  // (k) stale tg-last-session: prompt fails, retry via session list fallback
  storageMap.set("tg-last-session", "ses_gone");
  const attBefore = promptAttempts.length;
  const pcK = promptCalls.length;
  await processUpd(ctx, mkUpd("важное сообщение"));
  check("(k) prompt retry via list fallback + ack", promptCalls.length === pcK + 1 && promptAttempts[attBefore].sessionID === "ses_gone" && promptAttempts[promptAttempts.length - 1].sessionID === "ses_new" && allTexts().includes("Сообщение передано"));

  // (l) redelivery of an already-settled form reply must not degrade to a prompt
  const pcL = promptCalls.length;
  await processUpd(ctx, bUpd);
  check("(l) redelivered settled reply ignored", promptCalls.length === pcL && formReplies.length === 1);

  // (m) concurrent pending registrations do not lose entries
  const reg = __telegram.registerPending;
  if (typeof reg === "function") {
    await Promise.all([
      reg(ctx, 31001, { kind: "form", sessionID: "s", formID: "fx", label: "A" }),
      reg(ctx, 31002, { kind: "form", sessionID: "s", formID: "fy", label: "B" }),
    ]);
    check("(m) concurrent registrations kept", storageMap.has("tg-pending-31001") && storageMap.has("tg-pending-31002"));
  } else {
    check("(m) concurrent registrations kept", false);
  }

  // (n) plain message matching the single pending form option settles it
  storageMap.set("tg-pending-779", {
    kind: "form", sessionID: "ses1", formID: "formQ",
    fields: [{ key: "q", type: "string", options: [{ value: "Первый", label: "Первый" }, { value: "Второй", label: "Второй" }] }],
    label: "Тест?", at: Date.now(),
  });
  liveForms.set("formQ", { id: "formQ", sessionID: "ses1" });
  await processUpd(ctx, mkUpd("Второй"));
  check("(n) plain option word settles single pending form", formReplies.length === 2 && formReplies[1].answer?.q === "Второй" && !storageMap.has("tg-pending-779"));

  // (o) plain да with a single pending permission settles it
  storageMap.set("tg-pending-780", { kind: "permission", sessionID: "ses1", requestID: "perm9", label: "Разрешить?", at: Date.now() });
  livePerms.set("perm9", { id: "perm9", sessionID: "ses1" });
  await processUpd(ctx, mkUpd("да"));
  check("(o) plain да settles single pending permission", permReplies.length === 2 && permReplies[1].decision === "once" && !storageMap.has("tg-pending-780"));

  // (p) plain option word with two pending forms is ambiguous -> prompt fallback
  storageMap.set("tg-pending-781", {
    kind: "form", sessionID: "ses1", formID: "fa",
    fields: [{ key: "q", type: "string", options: [{ value: "Первый", label: "Первый" }] }],
    label: "A?", at: Date.now(),
  });
  storageMap.set("tg-pending-782", {
    kind: "form", sessionID: "ses1", formID: "fb",
    fields: [{ key: "q", type: "string", options: [{ value: "Первый", label: "Первый" }] }],
    label: "B?", at: Date.now(),
  });
  liveForms.set("fa", { id: "fa", sessionID: "ses1" });
  liveForms.set("fb", { id: "fb", sessionID: "ses1" });
  const pcP = promptCalls.length;
  await processUpd(ctx, mkUpd("Первый"));
  check("(p) ambiguous plain word falls back to prompt", promptCalls.length === pcP + 1 && formReplies.length === 2);
  storageMap.delete("tg-pending-781");
  storageMap.delete("tg-pending-782");

  // backlog drain on startup: 101 updates discarded across pages
  const backlogList = Array.from({ length: 101 }, () => mkUpd("старое"));
  backlog = backlogList;
  storageMap.delete("tg-offset");
  const pc2 = promptCalls.length;
  const lp1 = "/home/rustam/.local/share/opencode/tg-leader-test-" + Date.now() + "-1.lock";
  const ac1 = new AbortController();
  const poll1 = startPoll(ctx, ac1.signal, lp1);
  await sleep(600);
  ac1.abort();
  await poll1.catch(() => {});
  check("backlog 101 discarded across pages, offset stored", promptCalls.length === pc2 && storageMap.get("tg-offset") === backlogList[100].update_id + 1 && getUpdatesCalls.filter((u) => u.includes("timeout=0")).length >= 2);

  // drain with ok:false responses must retry, not treat as empty and replay backlog
  const backlog2 = mkUpd("старое2");
  backlog = [backlog2];
  storageMap.delete("tg-offset");
  drainFailLeft = 2;
  const pc2b = promptCalls.length;
  const lp2 = "/home/rustam/.local/share/opencode/tg-leader-test-" + Date.now() + "-2.lock";
  const ac1b = new AbortController();
  const poll1b = startPoll(ctx, ac1b.signal, lp2);
  const dl1 = Date.now() + 9000;
  while (storageMap.get("tg-offset") !== backlog2.update_id + 1 && Date.now() < dl1) await sleep(100);
  ac1b.abort();
  await poll1b.catch(() => {});
  check("drain ok:false retries then discards backlog", promptCalls.length === pc2b && storageMap.get("tg-offset") === backlog2.update_id + 1);

  // resilience: getUpdates throws twice, then plain update arrives
  guThrowLeft = 2;
  const plain2 = mkUpd("после сбоя");
  guQueue = [[plain2]];
  const pc3 = promptCalls.length;
  const lp3 = "/home/rustam/.local/share/opencode/tg-leader-test-" + Date.now() + "-3.lock";
  const ac2 = new AbortController();
  const poll2 = startPoll(ctx, ac2.signal, lp3);
  const deadline = Date.now() + 9000;
  while (promptCalls.length === pc3 && Date.now() < deadline) await sleep(100);
  ac2.abort();
  await poll2.catch(() => {});
  check("polling recovers after fetch errors", promptCalls.length === pc3 + 1 && promptCalls[promptCalls.length - 1].text.includes("после сбоя"));

  // leader election: second poller on same lock exits immediately; stale lock is taken over
  const wt = __telegram.withTimeout ?? ((s) => s);
  const sig2 = wt(new AbortController().signal, 10);
  await sleep(40);
  check("withTimeout fires", sig2.aborted === true);

  const lp4 = "/home/rustam/.local/share/opencode/tg-leader-test-" + Date.now() + "-4.lock";
  const acL = new AbortController();
  const pollL = startPoll(ctx, acL.signal, lp4);
  await sleep(300);
  const acSecond = new AbortController();
  let secondDone = false;
  const pollSecond = startPoll(ctx, acSecond.signal, lp4).then(() => { secondDone = true; });
  await sleep(500);
  check("second poller waits instead of exiting", secondDone === false);
  acL.abort();
  await pollL.catch(() => {});
  const guBeforeTakeover = getUpdatesCalls.length;
  await sleep(16000);
  const tookOver = getUpdatesCalls.length > guBeforeTakeover;
  acSecond.abort();
  await pollSecond.catch(() => {});
  check("second poller takes over after leader stops", tookOver === true);

  const lp5 = "/home/rustam/.local/share/opencode/tg-leader-test-" + Date.now() + "-5.lock";
  writeFileSync(lp5, "stale");
  const oldT = new Date(Date.now() - 120000);
  utimesSync(lp5, oldT, oldT);
  const guBefore = getUpdatesCalls.length;
  const ac5 = new AbortController();
  const poll5 = startPoll(ctx, ac5.signal, lp5);
  await sleep(400);
  ac5.abort();
  await poll5.catch(() => {});
  check("stale leader lock taken over", getUpdatesCalls.length > guBefore);
  try { unlinkSync(lp5); } catch {}
}

let fail = 0;
for (const [name, ok] of checks) {
  console.log(ok ? "PASS" : "FAIL", name);
  if (!ok) fail++;
}
try { cleanup && cleanup(); } catch {}
process.exit(fail ? 1 : 0);
