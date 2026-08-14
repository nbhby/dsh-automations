// ============================================================
//  dsh-automations — HOST half
//  DIY feature: Codex-style automations for DSH.
//
//  - GitHub event triggers via webhook (POST /api/automations/webhook)
//    and API polling (issues created after a per-rule cursor).
//  - cron triggers (5-field expressions) evaluated every 30s.
//  - On match, dispatch a spawned subagent with a template prompt
//    ({{repo}} {{number}} {{title}} {{body}} {{labels}} {{actor}}
//    {{htmlUrl}} {{now}} …), then optionally post the result back to
//    the GitHub issue/PR as a comment.
//  - Management API (JSON) + settings-page UI (client half):
//      GET  /api/automations/state
//      POST /api/automations/rule                { name, triggerType, ... }
//      POST /api/automations/rule/:id/remove
//      POST /api/automations/rule/:id/toggle     { enabled }
//      POST /api/automations/rule/:id/run
//      POST /api/automations/github              { token, repo }
//      POST /api/automations/runs/clear
//  - Durable state: rules + GitHub config persist to
//    ~/.dsh/automations.json (DSH_HOME override respected).
//
//  Installer: E:\Deepseek-harness\.dsh-diy\install-automations.ps1
// ============================================================
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineTool } from "@deepseek-ai/dsh-tools";

const name = "dsh-automations";

/** Services the host half reads as ctx properties (cordis requires declarations). */
const inject = ["webServer", "agents", "subagents", "tools"];

const DSH_HOME = process.env.DSH_HOME || join(homedir(), ".dsh");
const STATE_FILE = join(DSH_HOME, "automations.json");
const WEBHOOK_PATH = "/api/automations/webhook";
const API_PREFIX = "/api/automations";
const TICK_MS = 30_000;
const MAX_HISTORY = 100;
const SEEN_CAP = 2000;

/** Plain JSON snapshot of one rule, as stored and served. */
function normalizeRule(raw) {
  if (!raw || typeof raw !== "object") return null;
  const trigger = raw.trigger;
  if (!trigger || typeof trigger !== "object") return null;
  const nameText = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!nameText) return null;
  const base = {
    id: typeof raw.id === "string" && raw.id ? raw.id : "",
    name: nameText,
    enabled: raw.enabled !== false,
    template: typeof raw.template === "string" ? raw.template : "",
    report: !!raw.report,
    timeoutMinutes: clampTimeout(raw.timeoutMinutes),
    readOnly: !!raw.readOnly,
    cwd: typeof raw.cwd === "string" ? raw.cwd : ""
  };
  if (trigger.type === "cron") {
    if (typeof trigger.cron !== "string" || !cronValid(trigger.cron)) return null;
    return { ...base, trigger: { type: "cron", cron: trigger.cron } };
  }
  if (trigger.type === "file") {
    if (typeof trigger.dir !== "string" || !trigger.dir.trim()) return null;
    return {
      ...base,
      trigger: {
        type: "file",
        dir: trigger.dir.trim(),
        include: typeof trigger.include === "string" && trigger.include.trim() ? trigger.include.trim() : "*",
        intervalMin: Math.max(1, Number(trigger.intervalMin) || 60)
      }
    };
  }
  if (trigger.type !== "github") return null;
  return {
    ...base,
    trigger: {
      type: "github",
      event: typeof trigger.event === "string" && trigger.event ? trigger.event : "issues.*",
      repo: typeof trigger.repo === "string" ? trigger.repo : "",
      label: typeof trigger.label === "string" ? trigger.label : "",
      poll: !!trigger.poll,
      pollIntervalMin: Math.max(1, Number(trigger.pollIntervalMin) || 60)
    }
  };
}

function clampTimeout(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 30;
  return Math.max(1, Math.min(600, Math.round(n) || 30));
}

// ================= cron（5 段：分 时 日 月 周） =================
function parseField(field, min, max) {
  const out = new Set();
  const parts = String(field).split(",");
  for (const part of parts) {
    const p = part.trim();
    if (p === "") return null;
    if (p === "*") {
      for (let i = min; i <= max; i++) out.add(i);
      continue;
    }
    let step = 1;
    let range = p;
    const slash = p.indexOf("/");
    if (slash >= 0) {
      step = parseInt(p.slice(slash + 1), 10);
      range = p.slice(0, slash);
    }
    if (!Number.isFinite(step) || step < 1) return null;
    let lo = min;
    let hi = max;
    if (range !== "*") {
      const dash = range.indexOf("-");
      if (dash >= 0) {
        lo = parseInt(range.slice(0, dash), 10);
        hi = parseInt(range.slice(dash + 1), 10);
      } else {
        lo = parseInt(range, 10);
        hi = lo;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    for (let i = lo; i <= hi; i += step) out.add(i);
  }
  return out;
}

function cronValid(expr) {
  const fields = String(expr).trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return !!(
    parseField(fields[0], 0, 59) &&
    parseField(fields[1], 0, 23) &&
    parseField(fields[2], 1, 31) &&
    parseField(fields[3], 1, 12) &&
    parseField(fields[4], 0, 6)
  );
}

function cronMatches(expr, date) {
  const fields = String(expr).trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const minute = parseField(fields[0], 0, 59);
  const hour = parseField(fields[1], 0, 23);
  const dom = parseField(fields[2], 1, 31);
  const month = parseField(fields[3], 1, 12);
  const dow = parseField(fields[4], 0, 6);
  if (!minute || !hour || !dom || !month || !dow) return false;
  return (
    minute.has(date.getMinutes()) &&
    hour.has(date.getHours()) &&
    dom.has(date.getDate()) &&
    month.has(date.getMonth() + 1) &&
    dow.has(date.getDay())
  );
}

// ================= 通用小工具 =================
const uid = (p) => p + "-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e9).toString(36);
const trunc = (s, n) => {
  const t = String(s == null ? "" : s);
  return t.length > n ? t.slice(0, n) + "…" : t;
};
const textOf = (blocks) =>
  (Array.isArray(blocks) ? blocks : [])
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n")
    .trim();

function fill(template, vars) {
  return String(template == null ? "" : template).replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (m, key) => {
    const v = vars[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

// ================= 状态 =================
const rules = [];
const runs = [];
const seen = new Set();
const lastPoll = new Map();
const cursor = new Map();
const fileSnapshots = new Map();
const github = { token: "", repo: "" };
let parentCache;
let stopped = false;

/** 首次启动（无持久化文件）时的种子规则。 */
function seedRules() {
  rules.push({
    id: uid("rule"),
    name: "Bug issue 自动修复",
    enabled: true,
    trigger: { type: "github", event: "issues.opened", repo: "", label: "bug", poll: true, pollIntervalMin: 60 },
    template:
      "GitHub 上新开了一个 issue（{{repo}} #{{number}}）：\n\n标题：{{title}}\n\n正文：\n{{body}}\n\n请：\n1. 在本地工作区定位该问题根因（如涉及代码）；\n2. 实施最小修复并给出验证方式；\n3. 输出：根因、改动、验证步骤。",
    report: true,
    timeoutMinutes: 30
  });
  rules.push({
    id: uid("rule"),
    name: "每日工作区巡检",
    enabled: true,
    trigger: { type: "cron", cron: "0 9 * * *" },
    template:
      "现在是 {{now}}。请对当前工作区做一次例行巡检：检查明显的遗留问题、损坏文件或待办事项，输出一份简洁的巡检报告。",
    report: false,
    timeoutMinutes: 15
  });
}

async function loadState() {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const data = JSON.parse(raw);
    if (data && Array.isArray(data.rules)) {
      for (const item of data.rules) {
        const rule = normalizeRule(item);
        if (rule) rules.push(rule);
      }
    }
    if (data && data.github && typeof data.github === "object") {
      if (typeof data.github.token === "string") github.token = data.github.token;
      if (typeof data.github.repo === "string") github.repo = data.github.repo;
    }
    if (data && data.fileSnapshots && typeof data.fileSnapshots === "object") {
      for (const [ruleId, snap] of Object.entries(data.fileSnapshots)) {
        if (snap && typeof snap === "object") fileSnapshots.set(ruleId, snap);
      }
    }
    if (data && Array.isArray(data.runs)) {
      for (const item of data.runs) {
        if (item && typeof item === "object" && typeof item.id === "string") runs.push(item);
      }
      if (runs.length > MAX_HISTORY) runs.length = MAX_HISTORY;
    }
    return true;
  } catch {
    return false;
  }
}

async function saveState() {
  await mkdir(DSH_HOME, { recursive: true });
  const payload = {
    savedAt: Date.now(),
    rules,
    github,
    runs,
    fileSnapshots: Object.fromEntries(fileSnapshots.entries())
  };
  await writeFile(STATE_FILE, JSON.stringify(payload, null, 2), "utf8");
}

/** 防抖保存（原生 timer；dispose 时 flush）。 */
function makeSaver() {
  let timer = null;
  let pending = false;
  return {
    schedule() {
      pending = true;
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (pending) {
          pending = false;
          saveState().catch((e) => console.error("[automations] save failed:", e));
        }
      }, 300);
    },
    dispose() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (pending) {
        pending = false;
        saveState().catch((e) => console.error("[automations] save failed:", e));
      }
    }
  };
}

// ================= 父 agent（子 agent 从它派生） =================
function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/\/+$/, "");
}

function resolveParent(agents) {
  if (parentCache !== undefined && agents.get(parentCache.id) !== undefined) return parentCache;
  let roots = [];
  let all = [];
  try {
    roots = agents.roots() || [];
  } catch {
    roots = [];
  }
  try {
    all = agents.list() || [];
  } catch {
    all = [];
  }
  parentCache = roots[0] !== undefined ? roots[0] : all[0];
  return parentCache;
}

/** 规则指定 cwd 时，优先选择工作区匹配的 live agent 作为父（子 agent 继承其工作区）。 */
function resolveParentFor(agents, rule) {
  if (rule && rule.cwd) {
    const want = normalizePath(rule.cwd);
    let all = [];
    try {
      all = agents.list() || [];
    } catch {
      all = [];
    }
    for (const agent of all) {
      const c = agent.session && agent.session.header && agent.session.header.cwd;
      if (c && normalizePath(c) === want) return agent;
    }
  }
  return resolveParent(agents);
}

// ================= GitHub API =================
async function gh(method, path, body) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "dsh-automations" };
  if (github.token) headers.Authorization = "Bearer " + github.token;
  let response;
  try {
    response = await fetch("https://api.github.com" + path, {
      method,
      headers: body !== undefined ? { ...headers, "Content-Type": "application/json" } : headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25_000)
    });
  } catch (e) {
    return { code: 0, text: String((e && e.message) || e), json: null };
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { code: response.status, text, json };
}

// ================= 规则匹配 =================
function matchRule(rule, tctx) {
  if (!rule.enabled) return false;
  if (!rule.trigger || rule.trigger.type !== "github") return false;
  const evt = rule.trigger.event || "issues.*";
  let ok = false;
  if (evt.endsWith(".*")) ok = tctx.event.startsWith(evt.slice(0, -1));
  else ok = tctx.event === evt;
  if (!ok) return false;
  if (tctx.isPr && evt.startsWith("issues.")) return false;
  if (rule.trigger.repo && String(rule.trigger.repo).toLowerCase() !== String(tctx.repo || "").toLowerCase()) return false;
  if (rule.trigger.label) {
    const need = String(rule.trigger.label).toLowerCase();
    if (!(tctx.labels || []).some((l) => String(l).toLowerCase() === need)) return false;
  }
  return true;
}

function githubVars(t) {
  return {
    repo: t.repo || "",
    action: t.action || "",
    actor: t.actor || "",
    number: t.number || "",
    title: t.title || "",
    body: t.body || "",
    labels: (t.labels || []).join(", "),
    htmlUrl: t.htmlUrl || "",
    headRef: t.headRef || "",
    baseRef: t.baseRef || "",
    commentBody: t.commentBody || ""
  };
}

function ctxFromWebhook(evt, payload) {
  const repo = payload.repository && payload.repository.full_name ? payload.repository.full_name : "";
  const actor = payload.sender && payload.sender.login ? payload.sender.login : "";
  const action = payload.action || "";
  if (evt === "issues") {
    const issue = payload.issue;
    if (!issue) return null;
    return {
      kind: "issue",
      repo,
      action,
      actor,
      event: "issues." + action,
      isPr: !!issue.pull_request,
      number: issue.number,
      title: issue.title || "",
      body: issue.body || "",
      labels: (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean),
      htmlUrl: issue.html_url || ""
    };
  }
  if (evt === "pull_request") {
    const pr = payload.pull_request;
    if (!pr) return null;
    return {
      kind: "pr",
      repo,
      action,
      actor,
      event: "pull_request." + action,
      isPr: true,
      number: pr.number,
      title: pr.title || "",
      body: pr.body || "",
      labels: (pr.labels || []).map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean),
      htmlUrl: pr.html_url || "",
      headRef: pr.head ? pr.head.ref : "",
      baseRef: pr.base ? pr.base.ref : ""
    };
  }
  if (evt === "issue_comment") {
    const issue = payload.issue;
    const comment = payload.comment;
    if (!issue || !comment) return null;
    return {
      kind: "issue",
      repo,
      action,
      actor,
      event: "issue_comment." + action,
      isPr: !!issue.pull_request,
      number: issue.number,
      title: issue.title || "",
      body: issue.body || "",
      labels: (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean),
      htmlUrl: issue.html_url || "",
      commentBody: comment.body || ""
    };
  }
  return null;
}

// ================= 派发 =================
const activeRuns = new Map(); // ruleId -> 进行中的 dispatch 数（per-rule 并发抑制）

async function dispatch(ctx, rule, tctx) {
  // 同一条规则已有运行在进行时，新触发记录为 skipped(overlap)，不排队。
  const inflight = activeRuns.get(rule.id) || 0;
  if (inflight >= 1) {
    const rec = {
      id: uid("run"),
      ruleId: rule.id,
      ruleName: rule.name,
      trigger: tctx.label,
      startedAt: Date.now(),
      status: "skipped",
      error: "前一运行仍在进行（overlap 跳过）",
      finishedAt: Date.now(),
      timeoutMinutes: rule.timeoutMinutes || 30
    };
    runs.unshift(rec);
    if (runs.length > MAX_HISTORY) runs.length = MAX_HISTORY;
    return rec;
  }
  activeRuns.set(rule.id, inflight + 1);
  const rec = {
    id: uid("run"),
    ruleId: rule.id,
    ruleName: rule.name,
    trigger: tctx.label,
    startedAt: Date.now(),
    status: "running",
    timeoutMinutes: rule.timeoutMinutes || 30
  };
  runs.unshift(rec);
  if (runs.length > MAX_HISTORY) runs.length = MAX_HISTORY;
  try {
    const parent = resolveParentFor(ctx.agents, rule);
    if (parent === undefined) {
      rec.status = "failed";
      rec.error = "没有可用的 live agent 作为父会话（请先打开一个会话）";
      rec.finishedAt = Date.now();
      return rec;
    }
    const vars = { ...(tctx.vars || {}) };
    const d = new Date();
    vars.now = d.toISOString();
    vars.date = d.toLocaleDateString("zh-CN");
    vars.time = d.toLocaleTimeString("zh-CN");
    if (rule.cwd) vars.cwd = rule.cwd;
    const prompt = fill(rule.template, vars);
    console.log("[automations] dispatch", rule.name, "|", tctx.label);
    const run = await ctx.subagents.start("spawn", {
      label: "automation:" + rule.name,
      prompt: [{ type: "text", text: prompt }],
      parent,
      signal: AbortSignal.timeout(rec.timeoutMinutes * 60 * 1000),
      // 规则级只读模式：子 agent 只能读（read/glob/grep/web_search），禁止一切写入。
      ...(rule.readOnly ? { toolFilter: { allow: ["read", "glob", "grep", "web_search"] } } : {})
    });
    rec.childId = run.id;
    const result = await run.result;
    const out = textOf(result.output);
    rec.summary = trunc(out, 3000);
    if (result.stopReason === "completed") {
      rec.status = out ? "completed" : "empty";
      if (rec.status === "empty") rec.error = "子 agent 未产生文本输出";
    } else if (result.stopReason === "aborted") {
      rec.status = "timeout";
      rec.error = "超过 " + rec.timeoutMinutes + " 分钟未完成（已取消）";
    } else {
      rec.status = result.stopReason;
      rec.error = "stopReason: " + result.stopReason;
    }
    if (rec.status === "completed" && rule.report && tctx.report && github.token) {
      const body = "## 🤖 自动化执行结果\n\n规则：**" + rule.name + "**\n\n" + trunc(rec.summary || "", 5000);
      const r = await gh("POST", "/repos/" + tctx.report.repo + "/issues/" + tctx.report.number + "/comments", { body });
      rec.reported = r.code >= 200 && r.code < 300;
      if (!rec.reported) rec.reportError = "HTTP " + r.code + " " + trunc(r.text, 200);
    }
    await run.dispose();
  } catch (e) {
    rec.status = "failed";
    rec.error = trunc(String((e && e.message) || e), 500);
  } finally {
    rec.finishedAt = Date.now();
    const left = (activeRuns.get(rule.id) || 1) - 1;
    if (left <= 0) activeRuns.delete(rule.id);
    else activeRuns.set(rule.id, left);
  }
  return rec;
}

// ================= webhook =================
function handleWebhook(ctx, req, res) {
  const evt = String(req.headers["x-github-event"] || "");
  const chunks = [];
  const done = (code, obj) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let payload = null;
    try {
      const text = Buffer.concat(chunks).toString("utf8");
      payload = text.trim() ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    const out = { ok: true, event: evt, matched: 0 };
    if (payload) {
      const tctx = ctxFromWebhook(evt, payload);
      if (tctx) {
        for (const rule of rules) {
          if (!matchRule(rule, tctx)) continue;
          const key = tctx.kind + ":" + tctx.repo + "#" + tctx.number + ":" + tctx.event;
          if (seen.has(key)) continue;
          seen.add(key);
          if (seen.size > SEEN_CAP) seen.clear();
          dispatch(ctx, rule, {
            label: tctx.event + " " + tctx.repo + "#" + tctx.number,
            vars: githubVars(tctx),
            report: rule.report ? { repo: tctx.repo, number: tctx.number } : null
          }).catch((e) => console.error("[automations] dispatch failed:", e));
          out.matched += 1;
        }
      }
    }
    done(200, out);
  });
  req.on("error", () => done(400, { ok: false }));
}

// ================= GitHub 轮询 =================
async function pollIssues(ctx, rule, repo) {
  const since = cursor.get(rule.id);
  const q =
    "/repos/" +
    repo +
    "/issues?state=open&sort=created&direction=asc&per_page=30" +
    (since ? "&since=" + encodeURIComponent(since) : "");
  const r = await gh("GET", q);
  if (r.code !== 200 || !Array.isArray(r.json)) {
    if (r.code !== 404 && r.code !== 401 && r.code !== 403) console.error("[automations] poll failed", repo, r.code);
    return;
  }
  let newest = since;
  for (const issue of r.json) {
    if (!issue || issue.pull_request) continue;
    const created = issue.created_at || "";
    if (!created) continue;
    if (!newest || created > newest) newest = created;
    if (since && created <= since) continue;
    const tctx = {
      kind: "issue",
      repo,
      action: "opened",
      event: "issues.opened",
      isPr: false,
      number: issue.number,
      title: issue.title || "",
      body: issue.body || "",
      labels: (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name)).filter(Boolean),
      htmlUrl: issue.html_url || "",
      actor: issue.user && issue.user.login ? issue.user.login : ""
    };
    if (!matchRule(rule, tctx)) continue;
    const key = "issue:" + repo + "#" + issue.number + ":issues.opened";
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > SEEN_CAP) seen.clear();
    dispatch(ctx, rule, {
      label: "issues.opened " + repo + "#" + issue.number,
      vars: githubVars(tctx),
      report: rule.report ? { repo, number: issue.number } : null
    }).catch((e) => console.error("[automations] dispatch failed:", e));
  }
  if (newest && newest !== since) cursor.set(rule.id, newest);
}

// ================= 本地文件监视（file 触发） =================
/** 把 `*` 通配的文件名模式转成正则（`*` 不跨目录分隔符）。 */
function globToRegExp(pattern) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("^" + pattern.split("*").map(esc).join("[^\\\\/]*") + "$");
}

/** 递归收集目录下所有普通文件的绝对路径。 */
async function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) out.push(full);
    }
  }
  return out;
}

/** 扫描目录并对每个文件取样 {size, mtime}，用作变化指纹。 */
async function snapshotDir(dir) {
  const files = await walkFiles(dir);
  const snap = {};
  for (const file of files) {
    try {
      const s = await stat(file);
      snap[file] = { size: s.size, mtime: s.mtimeMs };
    } catch {
      /* 文件消失/不可读：跳过 */
    }
  }
  return snap;
}

/** 对比新旧快照，返回变化列表 [{path, kind: added|changed|deleted}]。 */
function diffSnapshots(prev, next) {
  const changes = [];
  for (const [path, meta] of Object.entries(next)) {
    const before = prev[path];
    if (before === undefined) changes.push({ path, kind: "added" });
    else if (before.size !== meta.size || before.mtime !== meta.mtime) changes.push({ path, kind: "changed" });
  }
  for (const path of Object.keys(prev)) {
    if (next[path] === undefined) changes.push({ path, kind: "deleted" });
  }
  return changes;
}

/** file 规则轮询：指纹对比，检测到变化则派发并更新快照。 */
async function pollFiles(ctx, rule) {
  const trigger = rule.trigger;
  const patterns = String(trigger.include || "*")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(globToRegExp);
  const next = await snapshotDir(trigger.dir);
  const prev = fileSnapshots.get(rule.id) || {};
  let changes = diffSnapshots(prev, next);
  if (patterns.length > 0) {
    changes = changes.filter((c) => {
      const base = c.path.replace(/\\/g, "/").split("/").pop();
      return patterns.some((re) => re.test(base));
    });
  }
  // 快照始终跟随实际目录（无论是否命中 include，避免 include 变更时误报）。
  fileSnapshots.set(rule.id, next);
  if (changes.length === 0) return;
  const rel = (p) => {
    const norm = (s) => String(s).replace(/\\/g, "/").replace(/\/+$/, "");
    const base = norm(trigger.dir);
    const full = norm(p);
    return full.startsWith(base + "/") ? full.slice(base.length + 1) : p;
  };
  const lines = changes
    .slice(0, 30)
    .map((c) => `[${c.kind}] ${rel(c.path)}`)
    .join("\n");
  const key = "file:" + rule.id + ":" + Date.now();
  if (seen.has(key)) return;
  seen.add(key);
  if (seen.size > SEEN_CAP) seen.clear();
  dispatch(ctx, rule, {
    label: "file:" + trigger.dir,
    vars: { changes: lines, changeCount: changes.length, dir: trigger.dir },
    report: null
  }).catch((e) => console.error("[automations] dispatch failed:", e));
}

// ================= 周期 tick：cron + GitHub 轮询 + 文件监视 =================
async function tick(ctx) {
  if (stopped) return;
  const d = new Date();
  const minuteKey = d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate() + " " + d.getHours() + ":" + d.getMinutes();
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.trigger.type === "cron") {
      if (!cronMatches(rule.trigger.cron, d)) continue;
      const key = rule.id + "@" + minuteKey;
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > SEEN_CAP) seen.clear();
      dispatch(ctx, rule, { label: "cron:" + rule.trigger.cron, vars: {}, report: null }).catch((e) =>
        console.error("[automations] dispatch failed:", e)
      );
    } else if (rule.trigger.type === "github" && rule.trigger.poll) {
      const repo = rule.trigger.repo || github.repo;
      if (!repo) continue;
      const last = lastPoll.get(rule.id) || 0;
      const iv = Math.max(1, rule.trigger.pollIntervalMin || 5) * 60000;
      if (Date.now() - last < iv) continue;
      lastPoll.set(rule.id, Date.now());
      try {
        await pollIssues(ctx, rule, repo);
      } catch (e) {
        console.error("[automations] poll error:", e);
      }
    } else if (rule.trigger.type === "file") {
      const last = lastPoll.get(rule.id) || 0;
      const iv = Math.max(1, rule.trigger.intervalMin || 60) * 60000;
      if (Date.now() - last < iv) continue;
      lastPoll.set(rule.id, Date.now());
      try {
        await pollFiles(ctx, rule);
      } catch (e) {
        console.error("[automations] file poll error:", e);
      }
    }
  }
}

// ================= 管理操作 =================
const ruleIdOf = (a) => String((a && (a.ruleId || a.id)) || "");

function addRule(a) {
  let trigger;
  if (a.triggerType === "cron") trigger = { type: "cron", cron: a.cron };
  else if (a.triggerType === "file") {
    trigger = { type: "file", dir: a.dir, include: a.include, intervalMin: a.intervalMin };
  } else {
    trigger = {
      type: "github",
      event: a.event,
      repo: a.repo,
      label: a.label,
      poll: a.poll,
      pollIntervalMin: a.pollIntervalMin
    };
  }
  const rule = normalizeRule({ ...a, id: uid("rule"), enabled: true, trigger });
  if (!rule) return { error: "规则参数无效：名称必填；cron 需 5 段合法表达式；file 需指定目录" };
  if (!rule.template.trim()) return { error: "任务提示词（template）不能为空" };
  rules.push(rule);
  return { ok: true, rule };
}

function removeRule(a) {
  const i = rules.findIndex((r) => r.id === ruleIdOf(a));
  if (i < 0) return { error: "规则不存在" };
  rules.splice(i, 1);
  return { ok: true };
}

function toggleRule(a) {
  const rule = rules.find((r) => r.id === ruleIdOf(a));
  if (!rule) return { error: "规则不存在" };
  rule.enabled = a.enabled !== false;
  return { ok: true, enabled: rule.enabled };
}

function setGithub(a) {
  if (a.token !== undefined) github.token = String(a.token || "");
  if (a.repo !== undefined) github.repo = String(a.repo || "").trim();
  return { ok: true, github: { repo: github.repo, hasToken: !!github.token } };
}

function runNow(ctx, a) {
  const rule = rules.find((r) => r.id === ruleIdOf(a));
  if (!rule) return { error: "规则不存在" };
  const vars = { repo: rule.trigger.repo || github.repo || "", note: "手动触发" };
  dispatch(ctx, rule, { label: "manual:" + rule.name, vars, report: null }).catch((e) =>
    console.error("[automations] runNow failed:", e)
  );
  return { ok: true };
}

function stateJson(ctx) {
  const parent = resolveParent(ctx.agents);
  let liveAgents = 0;
  try {
    liveAgents = ctx.agents.list().length;
  } catch {
    liveAgents = 0;
  }
  return {
    rules,
    runs,
    github: { repo: github.repo, hasToken: !!github.token },
    status: {
      webhookPath: WEBHOOK_PATH,
      apiPrefix: API_PREFIX,
      parentSession: parent ? parent.id : null,
      liveAgents,
      tickSeconds: TICK_MS / 1000,
      stateFile: STATE_FILE
    }
  };
}

// ================= HTTP API（prefix 路由，JSON） =================
async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text.trim() ? JSON.parse(text) : {};
}

function handleApi(ctx, req, res) {
  const send = (code, obj) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const respond = (result) => {
    if (result.error) return send(result.notFound ? 404 : 400, { error: result.error });
    return send(200, result);
  };
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return send(400, { error: "bad url" });
  }
  const rest = url.pathname.replace(API_PREFIX, "") || "/";
  const route = rest + " " + req.method;
  if (route === "/state GET") return send(200, stateJson(ctx));
  if (route === "/rule POST") {
    return readJson(req)
      .then((body) => respond(addRule(body || {})))
      .catch((e) => send(400, { error: "body 不是合法 JSON: " + trunc(String((e && e.message) || e), 200) }));
  }
  if (route === "/github POST") {
    return readJson(req)
      .then((body) => respond(setGithub(body || {})))
      .catch(() => send(400, { error: "body 不是合法 JSON" }));
  }
  if (route === "/runs/clear POST") {
    runs.length = 0;
    return send(200, { ok: true });
  }
  const m = /^\/rule\/([^/]+)\/(remove|toggle|run) POST$/.exec(route);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const action = m[2];
    if (action === "remove") {
      const r = removeRule({ id });
      return send(r.error ? 404 : 200, r.error ? { error: r.error } : { ok: true });
    }
    if (action === "toggle") {
      return readJson(req)
        .then((body) => {
          const r = toggleRule({ id, enabled: (body || {}).enabled });
          return send(r.error ? 404 : 200, r.error ? { error: r.error } : { ok: true, enabled: r.enabled });
        })
        .catch(() => {
          const r = toggleRule({ id });
          return send(r.error ? 404 : 200, r.error ? { error: r.error } : { ok: true, enabled: r.enabled });
        });
    }
    if (action === "run") {
      const r = runNow(ctx, { id });
      return send(r.error ? 404 : 200, r.error ? { error: r.error } : { ok: true });
    }
  }
  return send(404, { error: "not found: " + req.method + " " + rest });
}

// ================= 插件主体 =================
function apply(ctx) {
  const saver = makeSaver();
  const boot = async () => {
    const loaded = await loadState();
    if (!loaded) {
      seedRules();
      saver.schedule();
    }
    // webhook：动态版插件（auto-2）可能已占用同一路径；先删再注册以保证本版本接管。
    try {
      const ws = ctx.get("webServer");
      if (ws && ws.exact && typeof ws.exact.delete === "function") ws.exact.delete(WEBHOOK_PATH);
    } catch {
      /* ignore */
    }
    ctx.effect(() =>
      ctx.webServer.register({ kind: "exact", path: WEBHOOK_PATH, handler: (req, res) => handleWebhook(ctx, req, res) })
    );
    ctx.effect(() =>
      ctx.webServer.register({ kind: "prefix", path: API_PREFIX, handler: (req, res) => handleApi(ctx, req, res) })
    );
    const intervalId = setInterval(() => {
      tick(ctx).catch((e) => console.error("[automations] tick failed:", e));
    }, TICK_MS);
    ctx.effect(() => () => clearInterval(intervalId));
    console.log("[automations] 插件已启动：webhook =", WEBHOOK_PATH, "| 状态文件 =", STATE_FILE);
  };
  boot().catch((e) => console.error("[automations] boot failed:", e));

  // ================= Agent 管理工具（对话内创建/管理自动化规则） =================
  const manageTool = defineTool({
    name: "automation_manage",
    description:
      "管理自动化规则（Codex 风格）：列出/新增/删除/启停规则，设置 GitHub Token 与默认仓库，手动触发规则，查看运行历史。触发源支持 GitHub 事件（webhook 与 API 轮询）、cron 定时任务、本地文件变化；命中规则后自动派发子 agent 执行模板任务，可选把结果回写到 GitHub issue/PR 评论。",
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: ["list", "add", "remove", "toggle", "github", "run_now", "clear_runs"],
        description: "要执行的操作"
      },
      name: { type: "string", description: "add 时必填：规则名称" },
      triggerType: { type: "string", enum: ["github", "cron", "file"], description: "add 时必填：触发类型" },
      event: { type: "string", description: "github 触发事件：issues.opened / issues.labeled / issues.* / pull_request.opened / issue_comment.created 等" },
      repo: { type: "string", description: "仓库 owner/name 过滤（github 触发/轮询），留空用全局默认仓库" },
      label: { type: "string", description: "issue 标签过滤（github 触发）" },
      poll: { type: "boolean", description: "github 触发是否启用 API 轮询（本地部署收不到 webhook 时的备选通道）" },
      pollIntervalMin: { type: "number", description: "github 轮询间隔（分钟），1440 = 一天一次，默认 60" },
      cron: { type: "string", description: "cron 触发表达式（5 段：分 时 日 月 周），如 0 9 * * *" },
      dir: { type: "string", description: "file 触发：要监视的目录（绝对路径）" },
      include: { type: "string", description: "file 触发：文件名模式（* 通配，逗号分隔），默认 *" },
      intervalMin: { type: "number", description: "file 触发轮询间隔（分钟），默认 60" },
      cwd: { type: "string", description: "可选：任务工作目录（优先匹配该工作区的 live 会话作为父）" },
      readOnly: { type: "boolean", description: "规则级只读模式：子 agent 仅可读（read/glob/grep/web_search），禁止写入" },
      template: { type: "string", description: "add 时必填：任务提示词模板。变量：{{repo}} {{number}} {{title}} {{body}} {{labels}} {{actor}} {{htmlUrl}} {{dir}} {{changes}} {{changeCount}} {{cwd}} {{now}} {{date}} {{time}}" },
      report: { type: "boolean", description: "完成后是否把结果回写到 GitHub issue/PR 评论（需要 token）" },
      timeoutMinutes: { type: "number", description: "单次执行超时（分钟），默认 30" },
      ruleId: { type: "string", description: "remove / toggle / run_now 时必填：规则 id" },
      enabled: { type: "boolean", description: "toggle 时指定：true 启用 / false 停用" },
      token: { type: "string", description: "github 操作：GitHub Personal Access Token（回写评论需要 repo 写权限）" }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          ok: { type: "boolean", required: true },
          text: { type: "string" },
          error: { type: "string" },
          data: { type: "json" }
        }
      },
      render(_args, value) {
        const lines = [];
        lines.push(value.error ? "❌ " + value.error : "✅ " + (value.text || "ok"));
        if (value.data !== undefined && value.data !== null) lines.push(JSON.stringify(value.data, null, 2));
        return [{ type: "text", text: lines.join("\n") }];
      }
    },
    async execute(args) {
      const a = args || {};
      const action = String(a.action || "list");
      let out;
      switch (action) {
        case "list": {
          const s = stateJson(ctx);
          out = { ok: true, text: "共 " + s.rules.length + " 条规则、" + s.runs.length + " 条运行记录", data: s };
          break;
        }
        case "add": {
          const added = addRule(a);
          if (added.error) { out = { error: added.error }; break; }
          out = { ok: true, text: "已添加规则：" + added.rule.name, data: { rule: added.rule } };
          break;
        }
        case "remove": {
          const removed = removeRule(a);
          out = removed.error ? { error: removed.error } : { ok: true, text: "已删除规则" };
          break;
        }
        case "toggle": {
          const toggled = toggleRule(a);
          if (toggled.error) { out = { error: toggled.error }; break; }
          out = { ok: true, text: "规则已" + (toggled.enabled ? "启用" : "停用"), data: { enabled: toggled.enabled } };
          break;
        }
        case "github": {
          const g = setGithub(a);
          out = { ok: true, text: "GitHub 配置已更新", data: { github: g.github } };
          break;
        }
        case "run_now": {
          const ran = runNow(ctx, a);
          out = ran.error ? { error: ran.error } : { ok: true, text: "已触发规则，后台执行中（可用 list 查看运行状态）" };
          break;
        }
        case "clear_runs": clearRunsApi(); out = { ok: true, text: "运行历史已清空" }; break;
        default: out = { error: "未知 action: " + action };
      }
      return out;
    }
  });
  ctx.effect(() => ctx.tools.register(manageTool));

  ctx.effect(() => () => {
    stopped = true;
    saver.dispose();
  });
}

export { apply, inject, name };
