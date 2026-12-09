#!/usr/bin/env node
'use strict';
// Speed at scale: how long `fixlock check` and `fixlock status` take on a large repository.
// Builds a synthetic repo (JS, TS, Python and Go; --lines total, default 1,000,000), locks --locks regions
// (default 1,000), then times a pull request that edits 100 files, one of which breaks a lock.
// Writes bench/perf-results.json and docs/performance.md.  Usage: node bench/perf.js [--lines N] [--locks N]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const L = require('../src/locks');

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? Number(process.argv[i + 1]) : def; };
const TOTAL = arg('lines', 1000000);
const LOCKS = arg('locks', 1000);
const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
const env = { ...process.env, NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi', FIXLOCK_TEST_APPROVERS: '' };
for (const k of Object.keys(env)) if (/^(GITHUB_|CI$|GITLAB_|BITBUCKET_)/.test(k)) delete env[k];

const gen = {
  js: (k, n) => `function handler${k}_${n}(req, res) {\n  const id = Number(req.params.id);\n  if (!Number.isInteger(id) || id <= 0) {\n    return res.status(400).json({ error: 'bad id ${n}' });\n  }\n  const item = store.get(\`item:\${id}\`);\n  return res.json({ ...item, seen: Date.now() });\n}\n\n`,
  ts: (k, n) => `export async function load${k}_${n}(id: number): Promise<Item | null> {\n  if (id <= 0) throw new RangeError('id ${n}');\n  const row = await db.query<Item>('select * from items where id = $1', [id]);\n  return row ?? null;\n}\n\n`,
  py: (k, n) => `def total_${k}_${n}(items, discount=0):\n    if discount < 0 or discount > 100:\n        raise ValueError("discount ${n}")\n    subtotal = sum(i.price * i.qty for i in items)\n    return round(subtotal * (100 - discount) / 100, 2)\n\n\n`,
  go: (k, n) => `func Validate${k}_${n}(u *User) error {\n\tif u == nil || u.Email == "" {\n\t\treturn errors.New("user ${n}")\n\t}\n\treturn nil\n}\n\n`,
};
const EXT = Object.keys(gen);
const LINES_PER_FILE = 2000;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-perf-'));
const repo = path.join(tmp, 'big');
fs.mkdirSync(repo);
const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const fx = (...a) => { const t = process.hrtime.bigint(); const r = spawnSync(process.execPath, [BIN, ...a], { cwd: repo, env, encoding: 'utf8', maxBuffer: 1 << 28 }); return { ...r, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };

try {
  const t0 = Date.now();
  const files = [];
  let lines = 0; let k = 0;
  while (lines < TOTAL) {
    const ext = EXT[k % EXT.length];
    const rel = `src/mod${Math.floor(k / 50)}/file${k}.${ext}`;
    let text = ext === 'go' ? 'package mod\n\nimport "errors"\n\n' : '';
    for (let n = 0; text.split('\n').length < LINES_PER_FILE; n++) text += gen[ext](k, n);
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
    files.push(rel); lines += text.split('\n').length; k++;
  }
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi');
  git('add', '.'); git('commit', '-qm', 'init');
  let r = fx('init', '--yes', '--no-git-hooks');
  if (r.status !== 0) throw new Error(r.stderr);
  // Lock LOCKS regions spread over the files: the guard clause of a function (3-4 lines).
  const reg = JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8'));
  for (let i = 0; i < LOCKS; i++) {
    const rel = files[(i * 7) % files.length];
    const content = fs.readFileSync(path.join(repo, rel), 'utf8');
    const all = content.split('\n');
    const guards = all.map((l, n) => (/^\s*(if |if\b)/.test(l) ? n : -1)).filter((n) => n >= 0);
    const at = guards[(i * 13) % guards.length];
    const snippet = all.slice(at, at + 3).filter((l) => !L.trivial(l));
    reg.locks.push(L.withCopies({ id: `FIX-${String(i + 1).padStart(4, '0')}`, type: 'bug', title: `guard ${i}`, reason: 'perf', file: rel, snippet, owner: 'abi', date: '2026-12-01' }, content));
  }
  fs.writeFileSync(path.join(repo, '.fixlock', 'registry.json'), JSON.stringify(reg, null, 2));
  git('add', '.'); git('commit', '-qm', 'chore: locks');
  const setup = Date.now() - t0;

  // The pull request: 100 files edited away from the locks, plus one lock broken.
  git('checkout', '-qb', 'pr');
  for (let i = 0; i < 100; i++) {
    const rel = files[(i * 11 + 3) % files.length];
    fs.appendFileSync(path.join(repo, rel), rel.endsWith('.py') ? '\n\ndef added():\n    return 1\n' : rel.endsWith('.go') ? '\nfunc Added() int { return 1 }\n' : '\nfunction added() { return 1; }\n');
  }
  const victim = reg.locks[0];
  const vAbs = path.join(repo, victim.file);
  fs.writeFileSync(vAbs, fs.readFileSync(vAbs, 'utf8').replace(victim.snippet[0], victim.snippet[0].replace(/<=|==|<|>/, '!==')));
  git('commit', '-qam', 'feat: many edits');

  const runs = {};
  const time = (label, ...a) => { const best = []; let last; for (let i = 0; i < 3; i++) { last = fx(...a); best.push(last.ms); } runs[label] = { ms: Math.round(Math.min(...best)), status: last.status }; return last; };
  r = time('check (pull request, 100 files changed)', 'check', '--base', 'main');
  if (r.status !== 1 || !r.stdout.includes(victim.id)) throw new Error(`check did not catch the broken lock:\n${r.stdout.slice(0, 2000)}\n${r.stderr}`);
  time('check --staged (pre-commit, 1 file staged)', 'check', '--staged');
  fs.appendFileSync(vAbs, '\n'); git('add', victim.file);
  runs['check --staged (pre-commit, 1 file staged)'] = (() => { const best = []; let last; for (let i = 0; i < 3; i++) { last = fx('check', '--staged'); best.push(last.ms); } return { ms: Math.round(Math.min(...best)), status: last.status }; })();
  git('checkout', '-q', '--', '.'); git('reset', '-q', '--hard');
  time('status (every lock in the repo)', 'status');
  time('why <file>:<line>', 'why', `${victim.file}:1`);

  const results = {
    date: new Date().toISOString().slice(0, 10),
    version: require('../package.json').version,
    node: process.version, cpu: os.cpus()[0] ? os.cpus()[0].model : 'unknown', cores: os.cpus().length,
    repo: { files: files.length, lines, locks: LOCKS, languages: EXT },
    setupMs: setup, runs,
  };
  fs.writeFileSync(path.join(__dirname, 'perf-results.json'), JSON.stringify(results, null, 2) + '\n');
  let baseline = null;
  try { baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'perf-baseline.json'), 'utf8')); } catch { /* none */ }
  const was = (k) => (baseline && baseline.runs[k] ? fmt(baseline.runs[k].ms) : '');
  const fmt = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
  const md = `# Performance

How long fixlock takes on a large repository. Generated by \`node bench/perf.js\` on ${results.date}${baseline ? `, next to fixlock ${baseline.version} on the same repository` : ''}.

**Repository:** ${results.repo.files.toLocaleString('en-US')} files, ${results.repo.lines.toLocaleString('en-US')} lines of JavaScript, TypeScript, Python and Go, with ${results.repo.locks.toLocaleString('en-US')} locks.
**Machine:** ${results.cores} cores (${results.cpu}), Node ${results.node}. Best of 3 runs.

| Command | This version |${baseline ? ` fixlock ${baseline.version} |` : ''}
|---|---|${baseline ? '---|' : ''}
${Object.entries(runs).map(([k, v]) => { const [cmd, note] = k.split(' ('); return `| \`fixlock ${cmd}\`${note ? ` (${note}` : ''} | ${fmt(v.ms)} |${baseline ? ` ${was(k)} |` : ''}`; }).join('\n')}

The pull request edits 100 files and breaks one lock; the check catches it. A check looks only at the locks in the files the change touches (\`--all\` checks every lock), reads and tokenizes each file once however many locks it holds, and counts look-alike code only when a lock looks renamed. The pull request check also looks for locks that call a function the change rewrote ([dependencies](configuration.md#dependencies)), which is most of its time here.

Run it yourself: \`node bench/perf.js\` (or \`--lines 200000 --locks 300\` for a quick run).
`;
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'performance.md'), md);
  console.log(JSON.stringify(results, null, 2));
} finally {
  if (process.env.KEEP) console.error('kept', repo); else fs.rmSync(tmp, { recursive: true, force: true });
}
