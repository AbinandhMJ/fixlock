'use strict';
// Token use: compact rules files, lean MCP replies, and an AI review that sends less and repeats nothing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');
const J = require('../src/judge');
const L = require('../src/locks');
const alerts = require('../src/alerts');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('TOKENS FAIL'); process.exit(1); } passed++; };

(async () => {
  /* ---------------- AI review: what is sent ---------------- */
  const fnText = (i) => `export function rule${i}(order) {\n  if (!order || order.total <= ${i}) {\n    throw new Error('below ${i}');\n  }\n  return order;\n}\n\n`;
  let file = '// rules\n\n'; for (let i = 0; i < 60; i++) file += fnText(i);
  const lock = { id: 'FIX-001', file: 'src/r.ts', snippet: ['  if (!order || order.total <= 30) {', "    throw new Error('below 30');"] };
  const ctx = J.contextOf(file, lock, L, 400);
  const nums = ctx.split('\n').map((l) => parseInt(l, 10));
  ok(/export function rule30\(/.test(ctx) && !/rule28\(/.test(ctx) && !/rule32\(/.test(ctx) && nums.length <= 18, 'context is the function around the lock (+ a few lines), not 400 lines', ctx);
  ok(J.contextOf('a\nb\n', lock, L, 400).startsWith('1: a'), 'a short file is sent whole');
  const gone = { ...lock, snippet: ['  if (!order || order.total <= 999) {'] };
  ok(J.contextOf(file, gone, L, 400, 200).split('\n').length <= 41, 'a lock that is gone: a window around where it was');
  const pm = J.parseMany('Sure: [{"id":"FIX-001","verdict":"preserved","explanation":"x"},{"id":"FIX-002","verdict":"broken","explanation":"y"}]', ['FIX-001', 'FIX-002']);
  ok(pm && pm['FIX-001'].verdict === 'preserved' && pm['FIX-002'].verdict === 'broken', 'parseMany reads one answer per lock');
  ok(J.parseMany('[{"id":"FIX-001","verdict":"preserved"}]', ['FIX-001', 'FIX-002']) === null, 'parseMany: a missing lock means the reply is not used');

  // judgeFindings: one request per file, cache reuse
  const tmpd = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-tok-'));
  const log = path.join(tmpd, 'log');
  const judgeCmd = path.join(tmpd, 'j.js');
  fs.writeFileSync(judgeCmd, `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').appendFileSync(${JSON.stringify(log)},s.length+'\\n');const ids=[...new Set(s.match(/FIX-\\d+/g)||[])];process.stdout.write(s.includes('JSON array')?JSON.stringify(ids.map(id=>({id,verdict:'preserved',explanation:'same'}))):'{"verdict":"preserved","explanation":"same"}');});`);
  const cfg = { judge: { provider: 'command', command: `node ${judgeCmd}`, batch: true } }; // a local command, batched like a cloud model
  const after = file.replace('order.total <= 30', 'order?.total <= 30').replace('order.total <= 31', 'order?.total <= 31');
  const mk = (i) => ({ kind: 'lock', status: 'blocked', file: 'src/r.ts', lock: { id: `FIX-00${i}`, type: 'bug', title: `t${i}`, file: 'src/r.ts', snippet: [`  if (!order || order.total <= ${29 + i}) {`] }, missing: [`  if (!order || order.total <= ${29 + i}) {`] });
  let findings = [mk(1), mk(2)];
  const cacheFile = path.join(tmpd, 'cache.json');
  let r = await J.judgeFindings(cfg, findings, async () => after, L, { cache: J.cacheFrom(null, cacheFile) });
  let sent = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  ok(r.requests === 1 && sent.length === 1 && findings.every((f) => f.judge.verdict === 'preserved'), 'two locks in one file: one request', JSON.stringify(r));
  ok(Number(sent[0]) < 1600, `the request is small (${sent[0]} characters)`);
  findings = [mk(1), mk(2)];
  r = await J.judgeFindings(cfg, findings, async () => after, L, { cache: J.cacheFrom(null, cacheFile) });
  ok(r.requests === 0 && findings.every((f) => f.judge.cached && f.judge.verdict === 'preserved'), 'the same code again: answers reused from the local cache, no request', JSON.stringify(r));
  // from the previous run's PR comment (CI keeps no files)
  const state = alerts.readState(alerts.stateComment(alerts.stateOf(findings)));
  ok(state['FIX-001#aik'] && state['FIX-001#aie'] === 'same', 'the PR comment remembers what the AI review said', JSON.stringify(state));
  findings = [mk(1), mk(2)];
  r = await J.judgeFindings(cfg, findings, async () => after, L, { cache: J.cacheFrom(state, null) });
  ok(r.requests === 0 && findings[0].judge.explanation === 'same', 'answers reused from the previous PR comment');
  findings = [mk(1)];
  r = await J.judgeFindings(cfg, findings, async () => after.replace("throw new Error('below 30')", "throw new Error('too low')"), L, { cache: J.cacheFrom(state, null) });
  ok(r.requests === 1, 'changed code around the lock: asked again');
  fs.rmSync(tmpd, { recursive: true, force: true });

  /* ---------------- rules files and MCP, end to end ---------------- */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-tokens-'));
  const env = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi' };
  const repo = path.join(tmp, 'shop');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  const fx = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: repo, env, encoding: 'utf8' });
  try {
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi');
    const files = [];
    for (let f = 0; f < 45; f++) { const rel = `src/m${f}.js`; fs.mkdirSync(path.join(repo, 'src'), { recursive: true }); fs.writeFileSync(path.join(repo, rel), fnText(f).replace('export ', '')); files.push(rel); }
    fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# shop\n');
    git('add', '.'); git('commit', '-qm', 'init');
    r = fx('init', '--yes', '--no-git-hooks'); ok(r.status === 0, 'init', r.stderr);
    for (let f = 0; f < 45; f++) { r = fx('mark', files[f], '2-3', '-m', `orders at or below ${f} failed at payment`); ok(r.status === 0, `mark ${f}`, r.stderr); }
    fx('mark', files[0], '5', '-m', 'returns the order');
    fx('sync');
    let md = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
    ok(/Locked files \(46 locks; details: `[^`]+ why <file>`\)/.test(md) && /`src\/m0\.js` \(2\)/.test(md) && /and 5 more files/.test(md) && !/Must keep/.test(md) && !/FIX-0/.test(md), 'compact rules: an index of 40 files and a count of the rest, no lock details', md);
    ok(md.length < 3000, `compact rules stay small with 46 locks (${md.length} characters)`);
    const cfgFile = path.join(repo, '.fixlock', 'config.json');
    const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.aiContext = 'full'; fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
    fx('sync');
    md = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
    ok(/\*\*FIX-001\*\*/.test(md) && /Must keep/.test(md), '"aiContext": "full" lists every lock as before');

    // MCP
    const calls = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'fixlock_list', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fixlock_list', arguments: { path: 'src/m0.js' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fixlock_why', arguments: { file: 'src/m0.js' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fixlock_why', arguments: { file: 'src/m0.js', line: 2 } } },
    ];
    const m = spawnSync(process.execPath, [BIN, 'mcp'], { cwd: repo, env, input: calls.map((x) => JSON.stringify(x)).join('\n') + '\n', encoding: 'utf8' });
    const rep = Object.fromEntries(m.stdout.split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); return [j.id, j.result]; }));
    ok(/^46 locks in 45 files/.test(rep[2].content[0].text) && !/FIX-0/.test(rep[2].content[0].text) && rep[2].structuredContent.count === 46, 'list with many locks: counts per file', rep[2].content[0].text.slice(0, 300));
    ok(/^2 lock\(s\):/.test(rep[3].content[0].text) && /FIX-001/.test(rep[3].content[0].text) && rep[3].structuredContent.locks.length === 2, 'list with a path: each lock there');
    ok(!/keep:/.test(rep[4].content[0].text) && /Give line\/end_line/.test(rep[4].content[0].text), 'why for a file: what is locked, without the code');
    ok(/keep: if \(!order \|\| order\.total <= 0\)/.test(rep[5].content[0].text), 'why for a line: the locked code too', rep[5].content[0].text);
    ok(JSON.stringify(rep[4].structuredContent).length < 400, 'structured replies are small');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`TOKENS PASS (${passed} checks)`);
})().catch((e) => { console.error(e); console.error('TOKENS FAIL'); process.exit(1); });
