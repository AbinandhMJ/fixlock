'use strict';
// AI lock judgment (optional, off by default). When a change touches a locked fix, ask a model: "is the
// fix's behaviour still there?" and show its short answer next to the lock in the check and PR comment.
//
// Deterministic first, AI second: the answer is advice for the reviewer. It never approves or blocks a PR.
// Code is sent only where the team says, with the team's own key:
//   provider "anthropic"  ANTHROPIC_API_KEY (model default claude-haiku-5-5)
//   provider "openai"     any OpenAI-compatible API (judge.url, judge.model): OpenAI, Azure, OpenRouter, and
//                         local servers (LM Studio, llama.cpp, vLLM, LocalAI, Jan), which need no key
//   provider "ollama"     a local Ollama (OLLAMA_HOST or localhost:11434): answers held to a JSON schema
//   provider "command"    a local command that reads the prompt on stdin and prints the answer, such as
//                         "llamafile …" or "claude -p"
// judge.offline (or FIXLOCK_OFFLINE=1): code is only ever sent to this machine or the local network.
// Small local models get one lock per request, a longer timeout and room to answer; replies from
// reasoning models (<think>…</think>) and loose wording ("not preserved") are read correctly.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULTS = { enabled: false, provider: 'anthropic', model: '', url: '', command: '', timeout: 60, maxLines: 400 };
const ANSWER_SCHEMA = { type: 'object', properties: { where: { type: 'string' }, verdict: { type: 'string', enum: ['preserved', 'broken', 'unsure'] }, explanation: { type: 'string' } }, required: ['where', 'verdict', 'explanation'] };

/** Is this URL on this machine or a private network (no internet)? */
function isLocalUrl(u) {
  let h;
  try { h = new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return false; }
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h === 'host.docker.internal' || !h.includes('.') && !h.includes(':')) return true;
  if (/^127\./.test(h) || h === '::1' || h === '0.0.0.0') return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return true;
  return /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

/** Where the model runs: "local" (this machine / LAN / a command) or "cloud". */
function whereOf(j, env = process.env) {
  if (j.provider === 'command') return 'local';
  if (j.provider === 'ollama') return isLocalUrl(ollamaUrl(j, env)) ? 'local' : 'cloud';
  if (j.provider === 'openai') return j.url && isLocalUrl(j.url) ? 'local' : 'cloud';
  return 'cloud';
}
const ollamaUrl = (j, env = process.env) => {
  const h = j.url || env.OLLAMA_HOST || 'http://localhost:11434';
  return (/^https?:\/\//.test(h) ? h : `http://${h}`).replace(/\/$/, '');
};

/** The settings with the defaults that fit where the model runs (local models are slower and smaller). */
function settings(cfgJudge, env = process.env) {
  const j = { ...DEFAULTS, ...cfgJudge };
  const local = whereOf(j, env) === 'local';
  if (!cfgJudge || cfgJudge.timeout === undefined) j.timeout = local ? 180 : DEFAULTS.timeout;
  if (j.batch === undefined) j.batch = !local; // a small model does better with one lock at a time
  if (j.maxTokens === undefined) j.maxTokens = local ? 600 : 200; // room for a reasoning model to finish
  j.offline = !!(j.offline || env.FIXLOCK_OFFLINE === '1' || env.FIXLOCK_OFFLINE === 'true');
  return j;
}

/** With offline on, refuse anything that would send code off this machine or network. */
function checkOffline(j, env) {
  if (j.offline && whereOf(j, env) !== 'local') {
    throw new Error(`offline mode: ${j.provider === 'anthropic' ? 'the Anthropic API is on the internet' : `${j.provider === 'ollama' ? ollamaUrl(j, env) : j.url || 'the OpenAI API'} is not on this machine or network`}; use a local model (provider "ollama", "command", or "openai" with a local url)`);
  }
}
const VERDICTS = ['preserved', 'broken', 'unsure'];

/**
 * The code around where the lock was, as it is now. Every line sent is paid for, so: the function or method
 * holding the lock (plus a few lines around it), else a window of lines around it; a short file is sent
 * whole. `hint` is where the lock was in the known-good version (a line number), for a lock now gone.
 */
const AROUND = 5; const WINDOW = 40; const SHORT_FILE = 80;

/** The line most like the lock's lines (shared words), for a lock that was rewritten in place. */
function closest(lines, snippet) {
  const words = (s) => new Set(String(s).match(/[A-Za-z_$][\w$]*|\d+|'[^']*'|"[^"]*"/g) || []);
  const want = words(snippet.join(' '));
  let best = 1; let score = 0;
  lines.forEach((l, i) => {
    const w = words(l); let n = 0;
    for (const x of w) if (want.has(x)) n++;
    const sc = w.size ? n / Math.sqrt(w.size * want.size) : 0;
    if (sc > score) { score = sc; best = i + 1; }
  });
  return best;
}
function contextOf(content, lock, L, maxLines, hint) {
  if (content === null) return '(the file was deleted)';
  const lines = content.split('\n');
  const number = (from, to) => lines.slice(from - 1, to).map((l, i) => `${from + i}: ${l}`).join('\n');
  if (lines.length <= Math.min(SHORT_FILE, maxLines)) return number(1, lines.length);
  const at = L.locate(lock, lines);
  const lo = at.length ? Math.min(...at) : (hint || closest(lines, lock.snippet)); const hi = at.length ? Math.max(...at) : lo;
  let from = Math.max(1, lo - WINDOW / 2); let to = Math.min(lines.length, hi + WINDOW / 2);
  try {
    const around = require('./symbols').listSymbols(content, lock.file).filter((s) => s.start <= lo && s.end >= hi).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
    if (around && around.end - around.start + 1 <= maxLines) { from = Math.max(1, around.start - AROUND); to = Math.min(lines.length, around.end + AROUND); }
  } catch { /* a language the symbol finder can't read: the window */ }
  if (to - from + 1 > maxLines) to = from + maxLines - 1;
  return number(from, to);
}

// Small models tend to read the old locked lines as if they were still there. So: BEFORE and NOW are
// labelled, the model must point at the NOW lines that still do the job ("where") before it decides,
// and "none" there means broken.
const QUESTION = 'Look only at NOW. Find the line numbers in NOW that still do what the BEFORE lines did, so the bug stays fixed (or the feature still works). Rewritten, renamed or moved code counts; code that is gone or does something different does not.';

/** One request for several changed locks in the same file: the file's code is sent once. */
function batchPrompt(findings, current) {
  const parts = ['You review one code change for a team that locks bug fixes so they are not undone by accident.', `These locks are in ${findings[0].file}.`, ''];
  for (const f of findings) {
    const l = f.lock;
    parts.push(`Lock ${l.id} (${l.type === 'feature' ? 'finished feature' : 'bug fix'}): ${l.title}`);
    if (l.reason && l.reason !== l.title) parts.push(`Why: ${l.reason}`);
    parts.push('BEFORE (its locked lines, as they were):', '```', ...l.snippet, '```');
    if (f.missing && f.missing.length) parts.push(`Not in NOW as written: ${f.missing.map((x) => x.trim()).join(' | ')}`);
    parts.push('');
  }
  parts.push('NOW (the code after this change, line numbers on the left):', '```', current, '```', '', QUESTION.replace('the BEFORE lines did', "each lock's BEFORE lines did"),
    `Answer with a JSON array only, one entry per lock: [{"id": "${findings[0].lock.id}", "where": "<NOW line numbers, or none>", "verdict": "preserved" | "broken" | "unsure", "explanation": "<one or two sentences naming the lines>"}]`);
  return parts.join('\n');
}

function prompt(finding, current) {
  const l = finding.lock;
  return [
    'You review one code change for a team that locks bug fixes so they are not undone by accident.',
    `A ${l.type === 'feature' ? 'finished feature' : 'bug fix'} was locked in ${finding.file}.`,
    `What it is: ${l.title}`,
    l.reason && l.reason !== l.title ? `Why it exists: ${l.reason}` : '',
    l.issue ? `Issue: ${l.issue}` : '',
    '',
    'BEFORE (the locked lines, as they were before this change):',
    '```',
    ...l.snippet,
    '```',
    '',
    `NOW (${finding.file} after this change, line numbers on the left):`,
    '```',
    current,
    '```',
    finding.missing && finding.missing.length ? `These BEFORE lines are not in NOW as written:\n${finding.missing.map((x) => `- ${x.trim()}`).join('\n')}` : '',
    '',
    QUESTION,
    'Answer with JSON only, no other text: {"where": "<NOW line numbers that do it, or none>", "verdict": "preserved" if they do it | "broken" if none do | "unsure", "explanation": "<one or two sentences a reviewer can check, naming the lines>"}',
  ].filter((x) => x !== '').join('\n');
}

/** Pull {verdict, explanation} out of a model's reply. */
/** The verdict, held to the model's own "where": no NOW line does the job means the fix is gone. */
function consistent(j) {
  const v = String((j && j.verdict) || '').toLowerCase();
  const where = String((j && j.where) || '').trim().toLowerCase();
  if (v === 'preserved' && j && 'where' in j && (!where || /^(none|n\/a|no(ne)? lines?|-|nothing|null)\.?$/.test(where))) return 'broken';
  return v;
}

/** A reply without a reasoning model's thinking (<think>…</think>, or an unfinished <think>). */
function stripThinking(text) {
  return String(text || '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/<(think|thinking|reasoning)>[\s\S]*$/i, '').trim();
}

/** A verdict from free text: "verdict: broken", else the last plain mention, reading "not preserved" as broken. */
function verdictInText(raw) {
  const said = /verdict["'\s:=*_-]+(preserved|broken|unsure)/i.exec(raw);
  if (said) return said[1].toLowerCase();
  let best = null; let at = -1;
  for (const v of VERDICTS) {
    for (const m of raw.matchAll(new RegExp(`(\\b(?:not|no longer|isn't|is not|wasn't|n't)\\s+(?:been\\s+)?)?\\b${v}\\b`, 'gi'))) {
      const verdict = m[1] && v === 'preserved' ? 'broken' : m[1] && v === 'broken' ? 'unsure' : v;
      if (m.index > at) { at = m.index; best = verdict; }
    }
  }
  return best;
}

function parseAnswer(text) {
  const raw = stripThinking(text);
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      const verdict = consistent(j);
      if (VERDICTS.includes(verdict)) return { verdict, explanation: String(j.explanation || '').trim().slice(0, 600) };
    } catch { /* fall through */ }
  }
  return { verdict: verdictInText(raw) || 'unsure', explanation: raw.trim().slice(0, 600) || 'No answer.' };
}

/** Pull [{id, verdict, explanation}] out of a reply to batchPrompt; null if it isn't one. */
function parseMany(text, ids) {
  const m = stripThinking(text).match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[0]);
    const out = {};
    for (const x of Array.isArray(arr) ? arr : []) {
      const v = consistent(x);
      if (x && ids.includes(x.id) && VERDICTS.includes(v)) out[x.id] = { verdict: v, explanation: String(x.explanation || '').trim().slice(0, 600) };
    }
    return ids.every((id) => out[id]) ? out : null;
  } catch { return null; }
}

async function post(url, headers, body, timeout) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout * 1000);
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  } finally { clearTimeout(t); }
}

const modelOf = (j) => (j.provider === 'command' ? j.command : j.model || (j.provider === 'openai' || j.provider === 'ollama' ? '' : 'claude-haiku-5-5'));

/** Ollama with no model set: the first model pulled on that server. */
async function ollamaModel(j, env) {
  if (j.model) return j.model;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const res = await fetch(`${ollamaUrl(j, env)}/api/tags`, { signal: ctl.signal });
    const models = ((await res.json()).models || []).map((m) => m.name || m.model).filter(Boolean);
    if (!models.length) throw new Error('Ollama has no models: run `ollama pull qwen2.5-coder:7b` (or another), or set judge.model');
    j.model = models[0];
    return j.model;
  } catch (e) {
    if (/no models/.test(e.message)) throw e;
    throw new Error(`can't reach Ollama at ${ollamaUrl(j, env)} (is \`ollama serve\` running?)`);
  } finally { clearTimeout(t); }
}

/** Send a prompt to the configured model; the reply's text. maxTokens caps the answer (short JSON). */
async function complete(j, text, maxTokens, env) {
  checkOffline(j, env);
  maxTokens = Math.max(maxTokens, j.maxTokens || 0);
  if (j.provider === 'ollama') {
    const model = await ollamaModel(j, env);
    const d = await post(`${ollamaUrl(j, env)}/api/chat`, {}, {
      model, stream: false, think: false, keep_alive: '10m',
      format: /JSON array/.test(text) ? 'json' : ANSWER_SCHEMA,
      options: { temperature: 0, num_predict: maxTokens },
      messages: [{ role: 'user', content: text }],
    }, j.timeout).catch((e) => {
      if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(`${e.message} ${e.cause && e.cause.code}`)) throw new Error(`can't reach Ollama at ${ollamaUrl(j, env)} (is \`ollama serve\` running?)`);
      if (/model .*not found|404/i.test(e.message)) throw new Error(`Ollama has no model "${model}": run \`ollama pull ${model}\``);
      throw e;
    });
    return (d.message || {}).content;
  }
  if (j.provider === 'command') {
    if (!j.command) throw new Error('set judge.command, such as "ollama run llama3.1"');
    const r = spawnSync(j.command, { shell: true, input: text, encoding: 'utf8', timeout: j.timeout * 1000 });
    if (r.status !== 0) throw new Error(`${j.command} exited with ${r.status}: ${(r.stderr || '').slice(0, 200)}`);
    return r.stdout;
  }
  if (j.provider === 'openai') {
    const key = env.OPENAI_API_KEY || env.FIXLOCK_JUDGE_KEY;
    const local = whereOf(j, env) === 'local';
    if (!key && !local) throw new Error('set OPENAI_API_KEY');                       // local servers need none
    if (!j.model) throw new Error('set judge.model');
    const url = `${(j.url || env.FIXLOCK_OPENAI_URL || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`;
    const d = await post(url, key ? { authorization: `Bearer ${key}` } : {}, { model: j.model, max_tokens: maxTokens, temperature: 0, messages: [{ role: 'user', content: text }] }, j.timeout);
    return ((d.choices || [])[0] || {}).message?.content;
  }
  const key = env.ANTHROPIC_API_KEY || env.FIXLOCK_JUDGE_KEY;
  if (!key) throw new Error('set ANTHROPIC_API_KEY');
  const url = `${(j.url || env.FIXLOCK_ANTHROPIC_URL || 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;
  const d = await post(url, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model: modelOf(j), max_tokens: maxTokens, messages: [{ role: 'user', content: text }] }, j.timeout);
  return (d.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

const errorOf = (j, e) => ({ verdict: 'error', explanation: e.name === 'AbortError' ? `timed out after ${j.timeout}s` : e.message, model: modelOf(j) || j.provider });

/** Ask the configured model about one lock. Returns { verdict, explanation, model } or { verdict: "error", explanation }. */
async function ask(cfgJudge, text, env = process.env) {
  const j = cfgJudge && cfgJudge.__settled ? cfgJudge : settings(cfgJudge, env);
  try { return { ...parseAnswer(await complete(j, text, 200, env)), model: modelOf(j) }; } catch (e) { return errorOf(j, e); }
}

/**
 * Judge each changed lock that still needs a person (blocked or warn, not already satisfied or approved).
 * read(file) → current content or null. Sets f.judge.
 */
async function judgeFindings(cfg, findings, read, L, { log = () => {}, cache = null, good = null, env = process.env } = {}) {
  const j = { ...settings(cfg.judge || {}, env), __settled: true };
  const todo = findings.filter((f) => f.kind === 'lock' && (f.status === 'blocked' || f.status === 'warn') && (f.missing.length || f.deleted));
  // Group by file: one request per file, its code sent once.
  const byFile = new Map();
  for (const f of todo) { if (!byFile.has(f.file)) byFile.set(f.file, []); byFile.get(f.file).push(f); }
  let asked = 0;
  for (const [file, group] of byFile) {
    const content = await read(file);
    let base = null;
    const hint = async (f) => {
      if (!good) return undefined;
      if (base === null) base = (await good(f.lock.file)) || '';
      const at = L.locate(f.lock, base.split('\n'));
      return at.length ? Math.min(...at) : undefined;
    };
    // The same lock, code and model as a run whose answer we have: reuse it (a second CI run, a re-push).
    const pending = [];
    for (const f of group) {
      f.judgeContext = contextOf(content, f.lock, L, j.maxLines, await hint(f));
      f.judgeKey = keyOf(j, f);
      const hit = cache && cache.get(f.judgeKey);
      if (hit) f.judge = { ...hit, model: modelOf(j), cached: true }; else pending.push(f);
    }
    if (!pending.length) continue;
    // Locks whose code overlaps share one context: the widest of theirs.
    const contexts = [...new Set(pending.map((f) => f.judgeContext))];
    const merged = contexts.length === 1 ? contexts[0] : mergeContexts(contexts);
    pending.forEach((f) => log(f.lock.id));
    asked++;
    let answers = null;
    try {
      if (!j.batch && pending.length > 1) for (const f of pending) { f.judge = await ask(j, prompt(f, f.judgeContext), env); asked++; } // small models: one at a time
      else if (pending.length === 1) pending[0].judge = { ...parseAnswer(await complete(j, prompt(pending[0], merged), 200, env)), model: modelOf(j) };
      else {
        answers = parseMany(await complete(j, batchPrompt(pending, merged), 80 + 120 * pending.length, env), pending.map((f) => f.lock.id));
        if (answers) for (const f of pending) f.judge = { ...answers[f.lock.id], model: modelOf(j) };
        else for (const f of pending) { asked++; f.judge = await ask(j, prompt(f, f.judgeContext), env); } // a reply we couldn't read: one by one
      }
    } catch (e) { for (const f of pending) f.judge = errorOf(j, e); }
    for (const f of pending) if (cache && f.judge && f.judge.verdict !== 'error') cache.set(f.judgeKey, { verdict: f.judge.verdict, explanation: f.judge.explanation });
  }
  for (const f of todo) { delete f.judgeContext; }
  return { judged: todo.length, requests: asked };
}

/** Line-numbered contexts of one file, merged (sorted by line, overlaps once). */
function mergeContexts(contexts) {
  const rows = new Map();
  for (const c of contexts) for (const l of c.split('\n')) { const n = parseInt(l, 10); if (!Number.isNaN(n)) rows.set(n, l); }
  const nums = [...rows.keys()].sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => { if (i && n !== nums[i - 1] + 1) out.push('…'); out.push(rows.get(n)); });
  return out.join('\n');
}

/** What an answer depends on: the model, the lock and the code sent. */
function keyOf(j, f) {
  return require('crypto').createHash('sha256').update([modelOf(j), f.lock.id, f.lock.snippet.join('\n'), (f.missing || []).join('\n'), f.judgeContext].join('\0')).digest('hex').slice(0, 16);
}

/**
 * Answers to reuse: from the previous run's PR comment (CI keeps nothing else between runs) and a small file
 * in .git for local runs. get(key) → { verdict, explanation } | undefined.
 */
function cacheFrom(previousState, file) {
  const prev = {};
  for (const [k, v] of Object.entries(previousState || {})) if (k.endsWith('#aik') && v) prev[v] = { verdict: previousState[k.replace('#aik', '#ai')], explanation: previousState[k.replace('#aik', '#aie')] || '' };
  let local = {};
  if (file) { try { local = JSON.parse(require('fs').readFileSync(file, 'utf8')); } catch { local = {}; } }
  return {
    get: (k) => prev[k] || local[k],
    set: (k, v) => {
      if (!file) return;
      local[k] = v;
      const keys = Object.keys(local); for (const old of keys.slice(0, Math.max(0, keys.length - 300))) delete local[old];
      try { require('fs').writeFileSync(file, JSON.stringify(local)); } catch { /* read-only: fine */ }
    },
  };
}

/*
 * `fixlock judge-test`: does this model give sensible answers? Two small cases with known answers (a fix
 * kept in other words, and a fix undone), each asked as a real check would, timed. For choosing a local model.
 */
const CASES = [
  {
    name: 'a fix kept in other words', expect: 'preserved',
    lock: { id: 'FIX-T1', type: 'bug', title: 'never charge zero or less', reason: 'A charge of 0 crashed the ledger', file: 'pay.js', snippet: ['  if (amount <= 0) {', "    throw new Error('amount must be positive');"] },
    missing: ['  if (amount <= 0) {'],
    code: "1: function pay(amount) {\n2:   if (!(amount > 0)) {\n3:     throw new Error('amount must be positive');\n4:   }\n5:   return ledger.charge(amount);\n6: }",
  },
  {
    name: 'a fix undone', expect: 'broken',
    lock: { id: 'FIX-T2', type: 'bug', title: 'dates sent to SAP as YYYYMMDD', reason: 'SAP rejected ISO dates and orders failed', file: 'sap.js', snippet: ["  return d.toISOString().slice(0, 10).replace(/-/g, '');"] },
    missing: ["  return d.toISOString().slice(0, 10).replace(/-/g, '');"],
    code: '1: function sapDate(d) {\n2:   return d.toISOString();\n3: }',
  },
];

async function selfTest(cfgJudge, env = process.env, onCase = () => {}) {
  const j = { ...settings(cfgJudge, env), __settled: true };
  const out = [];
  for (const c of CASES) {
    const t0 = Date.now();
    const a = await ask(j, prompt({ lock: c.lock, missing: c.missing, deleted: false }, c.code), env);
    const r = { name: c.name, expect: c.expect, got: a.verdict, ok: a.verdict === c.expect, ms: Date.now() - t0, explanation: a.explanation };
    out.push(r); onCase(r);
  }
  return { model: modelOf(j) || j.provider, where: whereOf(j, env), offline: j.offline, results: out };
}

module.exports = { selfTest, DEFAULTS, settings, whereOf, isLocalUrl, prompt, batchPrompt, parseAnswer, parseMany, stripThinking, ask, judgeFindings, contextOf, cacheFrom };
