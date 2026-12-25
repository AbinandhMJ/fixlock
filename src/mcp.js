'use strict';
// fixlock MCP server (stdio, JSON-RPC 2.0, newline-delimited). Zero dependencies.
// Lets any MCP-capable assistant (Claude Code, Cursor, GitHub Copilot in VS Code, Codex, Windsurf, Gemini CLI…)
// ask fixlock BEFORE it edits: is this line locked, who owns it, may I change it?
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const VERSION = require('../package.json').version;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

// Everything here is loaded into the assistant's context every session: keep it short.
const INSTRUCTIONS = 'fixlock guards locked bug fixes, finished features and working code. Before changing existing lines, call fixlock_check_edit. Verdict block: don\'t change them, build around them and name the lock; ask: explain and continue only if the developer agrees; warn: mention it; ok: go ahead.';

const TOOLS = [
  {
    name: 'fixlock_check_edit',
    title: 'Check an edit before making it',
    description: 'Call before changing or deleting existing code: may this edit go ahead? Verdict ok | warn | ask | block, with the lock and owner. Give old_text + new_text, or new_content for a whole file.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'File path (absolute or from the repo root).' },
        old_text: { type: 'string', description: 'Exact text to replace.' },
        new_text: { type: 'string', description: 'Replacement (empty to delete).' },
        new_content: { type: 'string', description: 'Whole new file.' },
        repo: { type: 'string', description: 'Repo root, if needed.' },
      },
      required: ['file'],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'fixlock_why',
    title: 'What is locked here?',
    description: 'What is locked in a file (or on given lines): each lock, why, owner, and whether you may change it.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'File path.' },
        line: { type: 'integer', minimum: 1, description: 'First line (optional).' },
        end_line: { type: 'integer', minimum: 1, description: 'Last line (optional).' },
        repo: { type: 'string', description: 'Repo root, if needed.' },
      },
      required: ['file'],
    },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'fixlock_list',
    title: 'List all locks',
    description: 'Locks in the repository, by file (give a folder or file to see each lock there). Use before a large refactor.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Only locks under this file or folder (optional).' }, repo: { type: 'string', description: 'Repo root, if needed.' } } },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'fixlock_check_staged',
    title: 'Check staged changes',
    description: 'Checks the staged git changes for changed locks and rewritten working code. Call before committing.',
    inputSchema: { type: 'object', properties: { repo: { type: 'string', description: 'Repo root, if needed.' } } },
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

/* ---------------- repo resolution ---------------- */
function gitRoot(dir) {
  try { return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

function existingDir(p) {
  let d = p;
  while (d && !fs.existsSync(d)) { const up = path.dirname(d); if (up === d) return null; d = up; }
  return d && fs.statSync(d).isDirectory() ? d : d && path.dirname(d);
}

/** Pick the repo for a call and chdir into it. Returns the root or throws a friendly error. */
function enterRepo(args) {
  if (args.repo && !gitRoot(path.resolve(args.repo))) {
    throw new Error(`"${args.repo}" is not inside a git repository. Pass the project root as "repo".`);
  }
  const candidates = [];
  if (args.repo) candidates.push(path.resolve(args.repo));
  if (args.file && path.isAbsolute(args.file)) candidates.push(existingDir(args.file));
  if (process.env.FIXLOCK_ROOT) candidates.push(path.resolve(process.env.FIXLOCK_ROOT));
  candidates.push(process.cwd());
  for (const c of candidates.filter(Boolean)) {
    const root = gitRoot(c);
    if (root) {
      process.chdir(root);
      if (!fs.existsSync(path.join(root, '.fixlock', 'config.json'))) {
        throw new Error(`fixlock is not set up in ${root}. Ask the developer to run "npx @abinandhmj/fixlock init".`);
      }
      return root;
    }
  }
  throw new Error('Could not find a git repository. Pass "repo" (the project root) or an absolute "file" path.');
}

function relFile(root, file) {
  const abs = path.isAbsolute(file) ? file : path.join(root, file);
  return { abs, rel: require('./locks').repoRel(root, abs) };
}

/* ---------------- tools ---------------- */
const VERDICT_TEXT = {
  ok: 'OK: nothing locked or protected is affected. Go ahead.',
  warn: 'WARNING: you may proceed, but mention this to the developer.',
  ask: 'ASK THE DEVELOPER FIRST: explain the finding below and only continue if they agree.',
  block: 'DO NOT MAKE THIS CHANGE: leave these lines as they are and build around them. Tell the developer which lock is involved.',
};

function checkEdit(args) {
  const root = enterRepo(args);
  const { evaluate } = require('./hook');
  const { abs, rel } = relFile(root, args.file);
  const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
  let after; let touched = null; let note = '';
  if (typeof args.new_content === 'string') after = args.new_content;
  else if (typeof args.old_text === 'string' && args.old_text) {
    const i = before.indexOf(args.old_text);
    if (i === -1) note = 'Note: old_text was not found in the file, so only the file as a whole could be checked.';
    else touched = require('./locks').spanLines(before, i, args.old_text);
    after = i === -1 ? before : before.slice(0, i) + (args.new_text || '') + before.slice(i + args.old_text.length);
  } else {
    return { text: 'Give either old_text (+ new_text) or new_content so fixlock can see what changes.', isError: true };
  }
  const r = evaluate({ file: abs, before, after, touched }, { agent: clientAgent });
  const verdict = r ? r.level : 'ok';
  const text = [VERDICT_TEXT[verdict], r ? r.reason : '', note].filter(Boolean).join('\n\n');
  // The structured part reaches the model too: keep it to what a client acts on.
  return { text, structured: { verdict, file: rel, locks: r ? (r.locks || []).map((l) => (typeof l === 'string' ? l : l.id)) : [] } };
}

function why(args) {
  const root = enterRepo(args);
  const s = require('./store'); const team = require('./team'); const L = require('./locks');
  const cfg = s.loadConfig(); const reg = s.loadRegistry();
  const { abs, rel } = relFile(root, args.file);
  const lines = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8').split('\n') : [];
  const from = args.line || 1; const to = args.end_line || args.line || Infinity;
  const me = team.current(cfg);
  const hits = reg.locks.filter((l) => l.file === rel).map((l) => ({ l, at: L.locate(l, lines) }))
    .filter(({ at }) => at.some((n) => n >= from && n <= to));
  if (!hits.length) return { text: `Nothing locked in ${rel}${args.line ? `:${from}${to !== from && to !== Infinity ? '-' + to : ''}` : ''}.`, structured: { file: rel, locks: [] } };
  const out = hits.map(({ l, at }) => {
    const pol = cfg.policies[l.type] || cfg.policies.bug;
    const owner = team.handle(team.find(cfg, l.owner)) || l.owner;
    return {
      id: l.id, title: l.title, type: l.type, owner, reason: l.reason || null,
      lines: at.length ? [Math.min(...at), Math.max(...at)] : null, mustKeep: l.snippet,
      onEdit: pol.onEdit, approvers: team.approvers(cfg, l).map(team.handle), youMayChange: team.exempt(cfg, l, me), issue: l.issue || null,
    };
  });
  const cut = (x, n) => (x.length > n ? `${x.slice(0, n - 1)}…` : x);
  const text = out.map((o) => `${o.id}${o.lines ? ` L${o.lines[0]}${o.lines[1] !== o.lines[0] ? `-${o.lines[1]}` : ''}` : ''} ${o.title} (${o.type}, ${o.owner}; ${o.youMayChange ? 'you may change it' : `${o.onEdit}, approval: ${o.approvers.join('/') || 'nobody'}`})` +
    (o.reason && o.reason !== o.title ? `\n  why: ${cut(o.reason, 200)}` : '') +
    (args.line ? `\n  keep: ${o.mustKeep.map((x) => cut(x.trim(), 120)).join(' | ')}` : '')).join('\n');
  return { text: args.line ? text : `${text}\n(Give line/end_line to see the locked code.)`, structured: { file: rel, locks: out.map((o) => ({ id: o.id, lines: o.lines, youMayChange: o.youMayChange, onEdit: o.onEdit })) } };
}

const LIST_DETAIL = 30; // more locks than this: counts per file, and the caller narrows with "path"

function list(args) {
  const root = enterRepo(args);
  const s = require('./store'); const team = require('./team');
  const cfg = s.loadConfig(); const reg = s.loadRegistry();
  const under = args.path ? relFile(root, args.path).rel.replace(/\/$/, '') : '';
  const all = reg.locks.filter((l) => !under || l.file === under || l.file.startsWith(`${under}/`));
  const locks = all.map((l) => ({ id: l.id, type: l.type, title: l.title, file: l.file, owner: team.handle(team.find(cfg, l.owner)) || l.owner }));
  if (!locks.length) return { text: under ? `Nothing locked under ${under}.` : 'Nothing is locked in this repository yet.', structured: { count: 0, locks: [] } };
  if (locks.length > LIST_DETAIL) {
    const byFile = new Map();
    for (const l of locks) byFile.set(l.file, (byFile.get(l.file) || 0) + 1);
    const rows = [...byFile].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { text: `${locks.length} locks in ${rows.length} files (give "path" to see the locks in a file or folder):\n${rows.map(([f, n]) => `${f}: ${n}`).join('\n')}`, structured: { count: locks.length, files: Object.fromEntries(rows), locks: [] } };
  }
  return { text: `${locks.length} lock(s):\n${locks.map((l) => `${l.id} ${l.title} (${l.type}, ${l.owner}) ${l.file}`).join('\n')}`, structured: { count: locks.length, locks: locks.map((l) => ({ id: l.id, file: l.file })) } };
}

function checkStaged(args) {
  const root = enterRepo(args);
  const cli = path.join(__dirname, '..', 'bin', 'fixlock.js');
  let out;
  try { out = execFileSync(process.execPath, [cli, 'check', '--staged', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }); }
  catch (e) { out = e.stdout || ''; }
  let j; try { j = JSON.parse(out); } catch { return { text: `Could not run the staged check:\n${out}`, isError: true }; }
  const lines = j.findings.map((f) => f.kind === 'lock' ? `- LOCKED ${f.lock} in ${f.file}: removed ${f.missing.map((x) => x.trim()).join(' | ')} → needs approval from ${(f.approvers || []).join(' or ')}`
    : f.kind === 'stable' ? `- REWRITE ${f.msg}` : `- ${f.kind.toUpperCase()} ${f.msg || f.file}`);
  return { text: j.findings.length ? `Staged changes affect protected code:\n${lines.join('\n')}` : 'Staged changes are clean.', structured: { clean: !j.findings.length, findings: j.findings.map((f) => ({ kind: f.kind, lock: f.lock || null, file: f.file || null })) } };
}

const HANDLERS = { fixlock_check_edit: checkEdit, fixlock_why: why, fixlock_list: list, fixlock_check_staged: checkStaged };

/* ---------------- which assistant is calling (for per-agent rules) ---------------- */
let clientAgent = null;
/** MCP clientInfo.name → a rules agent id ("claude-code", "cursor", …), or null. */
function agentFromClient(info) {
  const n = String((info && (info.name || info.title)) || '').toLowerCase();
  if (/claude/.test(n)) return 'claude-code';
  if (/cursor/.test(n)) return 'cursor';
  if (/windsurf|codeium|cascade|devin/.test(n)) return 'windsurf';
  if (/copilot|visual studio code|vscode/.test(n)) return 'copilot';
  if (/codex|openai/.test(n)) return 'codex';
  if (/gemini/.test(n)) return 'gemini';
  return null;
}

/* ---------------- JSON-RPC over stdio ---------------- */
function send(msg) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'); }

function handle(msg) {
  const { id, method, params = {} } = msg;
  const isRequest = id !== undefined && id !== null;
  if (method === 'initialize') {
    clientAgent = agentFromClient(params.clientInfo);
    const v = PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
    return send({ id, result: { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'fixlock', title: 'fixlock by Algotricz', version: VERSION }, instructions: INSTRUCTIONS } });
  }
  if (method === 'ping') return isRequest && send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const fn = HANDLERS[params.name];
    if (!fn) return send({ id, error: { code: -32602, message: `Unknown tool: ${params.name}` } });
    const cwd = process.cwd();
    try {
      const r = fn(params.arguments || {});
      const result = { content: [{ type: 'text', text: r.text }], isError: !!r.isError };
      if (r.structured) result.structuredContent = r.structured;
      return send({ id, result });
    } catch (e) {
      return send({ id, result: { content: [{ type: 'text', text: e.message }], isError: true } });
    } finally { try { process.chdir(cwd); } catch { /* */ } }
  }
  if (isRequest) send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  // notifications (initialized, cancelled, …) need no reply
}

function serve() {
  // Anything printed by shared code must not corrupt the protocol stream.
  console.log = (...a) => console.error(...a);
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
      try { handle(msg); } catch (e) { if (msg.id !== undefined) send({ id: msg.id, error: { code: -32603, message: e.message } }); }
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

module.exports = { serve, TOOLS, INSTRUCTIONS };
