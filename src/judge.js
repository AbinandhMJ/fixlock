'use strict';
// AI lock judgment (optional, off by default). When a change touches a locked fix, ask a model: "is the
// fix's behaviour still there?" and show its short answer next to the lock in the check and PR comment.
//
// Deterministic first, AI second: the answer is advice for the reviewer. It never approves or blocks a PR.
// Code is sent only where the team says, with the team's own key:
//   provider "anthropic"  ANTHROPIC_API_KEY (model default claude-haiku-5-5)
//   provider "openai"     OPENAI_API_KEY, any OpenAI-compatible API (judge.url, judge.model)
//   provider "command"    a local command that reads the prompt on stdin and prints the answer, such as
//                         "ollama run llama3.1" or "claude -p": nothing leaves the machine
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULTS = { enabled: false, provider: 'anthropic', model: '', url: '', command: '', timeout: 60, maxLines: 400 };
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

const QUESTION = 'Question: does the code still do what the locked lines did, so the bug stays fixed (or the feature still works)? The logic may have moved, been renamed or been rewritten; judge the behaviour, not the text.';

/** One request for several changed locks in the same file: the file's code is sent once. */
function batchPrompt(findings, current) {
  const parts = ['You review one code change for a team that locks bug fixes so they are not undone by accident.', `These locks are in ${findings[0].file}.`, ''];
  for (const f of findings) {
    const l = f.lock;
    parts.push(`Lock ${l.id} (${l.type === 'feature' ? 'finished feature' : 'bug fix'}): ${l.title}`);
    if (l.reason && l.reason !== l.title) parts.push(`Why: ${l.reason}`);
    parts.push('Locked lines:', '```', ...l.snippet, '```');
    if (f.missing && f.missing.length) parts.push(`No longer in the file as written: ${f.missing.map((x) => x.trim()).join(' | ')}`);
    parts.push('');
  }
  parts.push('The code now (line numbers on the left):', '```', current, '```', '', QUESTION.replace('the locked lines did', "each lock's lines did"),
    `Answer with a JSON array only, one entry per lock: [{"id": "${findings[0].lock.id}", "verdict": "preserved" | "broken" | "unsure", "explanation": "<one or two sentences naming the lines>"}]`);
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
    'The locked lines were:',
    '```',
    ...l.snippet,
    '```',
    finding.missing && finding.missing.length ? `These locked lines are no longer in the file as written:\n${finding.missing.map((x) => `- ${x.trim()}`).join('\n')}` : '',
    '',
    `The file now (line numbers on the left):`,
    '```',
    current,
    '```',
    '',
    QUESTION,
    'Answer with JSON only, no other text: {"verdict": "preserved" | "broken" | "unsure", "explanation": "<one or two sentences a reviewer can check, naming the lines>"}',
  ].filter((x) => x !== '').join('\n');
}

/** Pull {verdict, explanation} out of a model's reply. */
function parseAnswer(text) {
  const raw = String(text || '');
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const j = JSON.parse(m[0]);
      const verdict = String(j.verdict || '').toLowerCase();
      if (VERDICTS.includes(verdict)) return { verdict, explanation: String(j.explanation || '').trim().slice(0, 600) };
    } catch { /* fall through */ }
  }
  const v = VERDICTS.find((x) => new RegExp(`\\b${x}\\b`, 'i').test(raw));
  return { verdict: v || 'unsure', explanation: raw.trim().slice(0, 600) || 'No answer.' };
}

/** Pull [{id, verdict, explanation}] out of a reply to batchPrompt; null if it isn't one. */
function parseMany(text, ids) {
  const m = String(text || '').match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[0]);
    const out = {};
    for (const x of Array.isArray(arr) ? arr : []) {
      const v = String((x && x.verdict) || '').toLowerCase();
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

const modelOf = (j) => (j.provider === 'command' ? j.command : j.model || (j.provider === 'openai' ? '' : 'claude-haiku-5-5'));

/** Send a prompt to the configured model; the reply's text. maxTokens caps the answer (short JSON). */
async function complete(j, text, maxTokens, env) {
  if (j.provider === 'command') {
    if (!j.command) throw new Error('set judge.command, such as "ollama run llama3.1"');
    const r = spawnSync(j.command, { shell: true, input: text, encoding: 'utf8', timeout: j.timeout * 1000 });
    if (r.status !== 0) throw new Error(`${j.command} exited with ${r.status}: ${(r.stderr || '').slice(0, 200)}`);
    return r.stdout;
  }
  if (j.provider === 'openai') {
    const key = env.OPENAI_API_KEY || env.FIXLOCK_JUDGE_KEY;
    if (!key) throw new Error('set OPENAI_API_KEY');
    if (!j.model) throw new Error('set judge.model');
    const url = `${(j.url || env.FIXLOCK_OPENAI_URL || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`;
    const d = await post(url, { authorization: `Bearer ${key}` }, { model: j.model, max_tokens: maxTokens, messages: [{ role: 'user', content: text }] }, j.timeout);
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
  const j = { ...DEFAULTS, ...cfgJudge };
  try { return { ...parseAnswer(await complete(j, text, 200, env)), model: modelOf(j) }; } catch (e) { return errorOf(j, e); }
}

/**
 * Judge each changed lock that still needs a person (blocked or warn, not already satisfied or approved).
 * read(file) → current content or null. Sets f.judge.
 */
async function judgeFindings(cfg, findings, read, L, { log = () => {}, cache = null, good = null, env = process.env } = {}) {
  const j = { ...DEFAULTS, ...(cfg.judge || {}) };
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
      if (pending.length === 1) pending[0].judge = { ...parseAnswer(await complete(j, prompt(pending[0], merged), 200, env)), model: modelOf(j) };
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

module.exports = { DEFAULTS, prompt, batchPrompt, parseAnswer, parseMany, ask, judgeFindings, contextOf, cacheFrom };
