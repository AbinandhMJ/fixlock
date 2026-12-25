'use strict';
// The AI reviewer with local and offline models: Ollama, OpenAI-compatible local servers (LM Studio,
// llama.cpp, vLLM…) without a key, offline mode, small-model defaults, reasoning-model replies, and
// `fixlock judge-test`. Stand-in servers speak the real APIs; CI's local-models workflow runs real models.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawn } = require('child_process');
const cleanEnv = require('./env');
const J = require('../src/judge');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('LOCAL MODELS FAIL'); process.exit(1); } passed++; };

/* A stand-in model server. answer(prompt) → the model's text. Records every request. */
function server(routes) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      const rec = { method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null };
      seen.push(rec);
      const r = routes(rec);
      res.writeHead(r.status || 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.json));
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, seen, url: `http://127.0.0.1:${srv.address().port}` })));
}
const verdictFor = (prompt) => (/toISOString\(\);\n/.test(prompt) || /return d\.toISOString\(\);/.test(prompt) ? 'broken' : 'preserved');
const run = (cwd, args, env) => new Promise((resolve) => {
  const p = spawn(process.execPath, [BIN, ...args], { cwd, env });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ status: code, stdout: out, stderr: err }));
});

(async () => {
  /* ---------------- unit ---------------- */
  const local = ['http://localhost:11434', 'http://127.0.0.1:1234/v1', 'http://[::1]:8080', 'http://192.168.1.20:1234/v1', 'http://10.1.2.3:8000/v1', 'http://172.20.0.5:11434', 'http://gpu-box:8000/v1', 'http://ai.internal/v1', 'http://host.docker.internal:11434', 'http://100.101.1.2:11434'];
  const cloud = ['https://api.openai.com/v1', 'https://openrouter.ai/api/v1', 'https://my-resource.openai.azure.com', 'http://8.8.8.8:8000', 'http://172.32.0.1:1234'];
  ok(local.every(J.isLocalUrl), 'this machine, private networks, Tailscale and single-word hosts are local', local.filter((u) => !J.isLocalUrl(u)).join(' '));
  ok(!cloud.some(J.isLocalUrl), 'public hosts are not', cloud.filter(J.isLocalUrl).join(' '));
  ok(J.whereOf({ provider: 'ollama' }, {}) === 'local' && J.whereOf({ provider: 'ollama' }, { OLLAMA_HOST: 'https://ollama.example.com' }) === 'cloud', 'Ollama: local unless OLLAMA_HOST points elsewhere');
  ok(J.whereOf({ provider: 'command', command: 'x' }) === 'local' && J.whereOf({ provider: 'anthropic' }) === 'cloud' && J.whereOf({ provider: 'openai', url: 'http://localhost:1234/v1' }) === 'local', 'where each provider runs');
  const sl = J.settings({ provider: 'ollama' }, {}); const sc = J.settings({ provider: 'anthropic' }, {});
  ok(sl.timeout === 180 && sl.batch === false && sl.maxTokens >= 600 && sc.timeout === 60 && sc.batch === true, 'local models: longer timeout, one lock per request, room to answer');
  ok(J.settings({ provider: 'ollama', timeout: 30, batch: true }, {}).timeout === 30 && J.settings({ provider: 'ollama', batch: true }, {}).batch === true, 'settings the team chose win');
  ok(J.settings({}, { FIXLOCK_OFFLINE: '1' }).offline === true, 'FIXLOCK_OFFLINE=1 turns offline mode on');
  const pa = (t) => J.parseAnswer(t).verdict;
  ok(pa('<think>Maybe preserved? No wait, it looks broken.</think>\n{"verdict": "preserved", "explanation": "same check"}') === 'preserved', 'a reasoning model\'s <think> block is ignored');
  ok(pa('<think>still thinking about whether it is preserved') === 'unsure', 'an unfinished <think> (out of tokens) is unsure, not a guess from the thinking');
  ok(pa('The fix is not preserved: the guard was removed.') === 'broken' && pa("It isn't preserved.") === 'broken', '"not preserved" is broken');
  ok(pa('Verdict: broken.\nIt was preserved before this change.') === 'broken', '"verdict: …" wins over later words');
  ok(pa('```json\n{"verdict":"broken","explanation":"x"}\n```') === 'broken', 'JSON in a code fence');
  ok(pa('Preserved. The same check is still made.') === 'preserved', 'a plain one-word answer');
  ok(pa('{"where": "none", "verdict": "preserved", "explanation": "looks the same"}') === 'broken', 'a model that finds no NOW line doing the job can\'t call it preserved');
  ok(pa('{"where": "2-3", "verdict": "preserved", "explanation": "same check"}') === 'preserved', 'with the lines named, preserved stands');
  const pr = J.prompt({ lock: { id: 'FIX-1', type: 'bug', title: 't', snippet: ['a();'] }, file: 'x.js', missing: ['a();'] }, '1: b();');
  ok(pr.indexOf('BEFORE') < pr.indexOf('NOW') && /"where"/.test(pr) && /Look only at NOW/.test(pr), 'the prompt labels BEFORE and NOW and asks where first');

  /* ---------------- end to end ---------------- */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-local-'));
  const repo = path.join(tmp, 'shop');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  const env = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi', FIXLOCK_TEST_APPROVERS: '' };
  delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.OLLAMA_HOST; delete env.FIXLOCK_OFFLINE;
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  const cfgFile = path.join(repo, '.fixlock', 'config.json');
  // Settings are read from the base branch (a PR can't change its own check): set them on main.
  const setJudge = (j) => {
    git('checkout', '-q', 'main');
    const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.judge = j; fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
    git('commit', '-qam', 'chore: judge settings'); git('checkout', '-q', 'pr'); git('merge', '-q', '--no-edit', 'main');
  };
  const PAY = "function pay(amount) {\n  if (amount <= 0) {\n    throw new Error('amount must be positive');\n  }\n  return amount;\n}\nfunction refund(amount) {\n  if (amount <= 0) {\n    throw new Error('refund must be positive');\n  }\n  return -amount;\n}\nmodule.exports = { pay, refund };\n";
  const servers = [];
  try {
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi');
    fs.writeFileSync(path.join(repo, 'src/pay.js'), PAY);
    git('add', '.'); git('commit', '-qm', 'init');
    let r = await run(repo, ['init', '--yes', '--no-git-hooks'], env); ok(r.status === 0, 'init', r.stderr);
    const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.team.push({ name: 'Ravi', github: 'ravi', emails: ['ravi@x.com'], role: 'developer' }); fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
    r = await run(repo, ['mark', 'src/pay.js', '2-3', '-m', 'zero charges crashed the ledger', '--owner', 'ravi'], env); ok(r.status === 0, 'mark 1', r.stderr);
    r = await run(repo, ['mark', 'src/pay.js', '8-9', '-m', 'zero refunds crashed the ledger', '--owner', 'ravi'], env); ok(r.status === 0, 'mark 2', r.stderr);
    git('add', '.'); git('commit', '-qm', 'chore: locks');
    git('checkout', '-qb', 'pr');
    fs.writeFileSync(path.join(repo, 'src/pay.js'), PAY.replace('if (amount <= 0) {\n    throw new Error(\'amount', 'if (!(amount > 0)) {\n    throw new Error(\'amount').replace('if (amount <= 0) {\n    throw new Error(\'refund', 'if (!(amount > 0)) {\n    throw new Error(\'refund'));
    git('commit', '-qam', 'refactor: guards');

    // Ollama: model picked from /api/tags, JSON schema, temperature 0, no thinking, one lock per request
    const ollama = await server((q) => {
      if (q.url === '/api/tags') return { json: { models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:3b' }] } };
      if (q.url === '/api/chat') return { json: { message: { role: 'assistant', content: `<think>Let me compare.</think>{"verdict":"${verdictFor(q.body.messages[0].content)}","explanation":"The same check, written as !(amount > 0)."}` } } };
      return { status: 404, json: { error: 'not found' } };
    });
    servers.push(ollama.srv);
    setJudge({ enabled: true, provider: 'ollama', url: ollama.url, offline: true });
    r = await run(repo, ['check', '--base', 'main', '--judge'], env);
    const chats = ollama.seen.filter((q) => q.url === '/api/chat');
    ok(/AI review: the fix still looks in place \(qwen2\.5-coder:7b\)|still looks|preserved/i.test(r.stdout), 'Ollama: answers shown with the model it picked', r.stdout + r.stderr);
    ok(chats.length === 2, `Ollama: one request per lock for a small model (${chats.length})`);
    const b = chats[0].body;
    ok(b.model === 'qwen2.5-coder:7b' && b.stream === false && b.think === false && b.options.temperature === 0 && b.options.num_predict >= 600 && b.format.properties.verdict.enum.includes('broken'), 'Ollama request: first installed model, JSON schema, temperature 0, no thinking', JSON.stringify(b).slice(0, 400));
    ok(!chats[0].headers.authorization, 'no key is sent to a local server');

    // OpenAI-compatible local server (LM Studio / llama.cpp / vLLM), no key
    const lm = await server((q) => ({ json: { choices: [{ message: { content: 'The fix is not preserved; the guard is gone.' } }] } }));
    servers.push(lm.srv);
    setJudge({ enabled: true, provider: 'openai', url: `${lm.url}/v1`, model: 'qwen2.5-coder-7b-instruct' });
    fs.rmSync(path.join(repo, '.git', 'fixlock-ai-cache.json'), { force: true });
    r = await run(repo, ['check', '--base', 'main', '--judge'], env);
    ok(lm.seen.length === 2 && lm.seen[0].url === '/v1/chat/completions' && !lm.seen[0].headers.authorization && lm.seen[0].body.temperature === 0, 'local OpenAI-compatible server: works with no key, temperature 0', JSON.stringify(lm.seen[0] && lm.seen[0].headers));
    ok(/fix looks broken/i.test(r.stdout), '"not preserved" in plain words is read as broken', r.stdout);

    // Offline mode refuses cloud endpoints before sending anything
    const cloudSeen = lm.seen.length;
    setJudge({ enabled: true, provider: 'openai', url: 'https://api.openai.com/v1', model: 'gpt-x', offline: true });
    fs.rmSync(path.join(repo, '.git', 'fixlock-ai-cache.json'), { force: true });
    r = await run(repo, ['check', '--base', 'main', '--judge'], { ...env, OPENAI_API_KEY: 'sk-x' });
    ok(/offline mode: https:\/\/api\.openai\.com\/v1 is not on this machine or network/.test(r.stdout) && lm.seen.length === cloudSeen, 'offline mode: a cloud API is refused, nothing sent', r.stdout);
    setJudge({ enabled: true, provider: 'anthropic' });
    r = await run(repo, ['check', '--base', 'main', '--judge'], { ...env, ANTHROPIC_API_KEY: 'sk-x', FIXLOCK_OFFLINE: '1', FIXLOCK_ANTHROPIC_URL: lm.url });
    ok(/offline mode: the Anthropic API is on the internet/.test(r.stdout), 'FIXLOCK_OFFLINE=1 refuses the Anthropic API', r.stdout);

    // Ollama with no models / not running: clear errors
    const empty = await server((q) => (q.url === '/api/tags' ? { json: { models: [] } } : { status: 404, json: {} }));
    servers.push(empty.srv);
    setJudge({ enabled: true, provider: 'ollama', url: empty.url });
    fs.rmSync(path.join(repo, '.git', 'fixlock-ai-cache.json'), { force: true });
    r = await run(repo, ['check', '--base', 'main', '--judge'], env);
    ok(/ollama pull/.test(r.stdout), 'Ollama with no models: says to pull one', r.stdout);
    setJudge({ enabled: true, provider: 'ollama', url: 'http://127.0.0.1:9', model: 'x', timeout: 5 });
    r = await run(repo, ['check', '--base', 'main', '--judge'], env);
    ok(/can't reach Ollama at http:\/\/127\.0\.0\.1:9/.test(r.stdout), 'Ollama not running: says so', r.stdout);

    // judge-test: a model that answers right, and one that doesn't
    setJudge({ enabled: false, provider: 'ollama', url: ollama.url, model: 'qwen2.5-coder:7b' });
    r = await run(repo, ['judge-test'], env);
    ok(r.status === 0 && /✔ a fix kept in other words: expected preserved, got preserved/.test(r.stdout) && /✔ a fix undone: expected broken, got broken/.test(r.stdout) && /runs on this machine/.test(r.stdout), 'judge-test: a model that gets both right', r.stdout + r.stderr);
    const dumb = await server((q) => (q.url === '/api/chat' ? { json: { message: { content: '{"verdict":"preserved","explanation":"looks fine"}' } } } : { json: { models: [{ name: 'tiny:0.5b' }] } }));
    servers.push(dumb.srv);
    r = await run(repo, ['judge-test', '--provider', 'ollama', '--url', dumb.url], env);
    ok(r.status === 1 && /1 of 2 right/.test(r.stdout) && /larger or code-tuned model/.test(r.stdout), 'judge-test: a model that misses the undone fix fails, with advice', r.stdout);
  } finally {
    for (const s of servers) s.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`LOCAL MODELS PASS (${passed} checks)`);
})().catch((e) => { console.error(e); console.error('LOCAL MODELS FAIL'); process.exit(1); });
