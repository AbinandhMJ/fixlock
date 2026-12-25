'use strict';
// Locks watch what they call: a PR that rewrites a function a locked fix depends on, in another file,
// is reported on the lock. Unit checks of src/deps.js, then end to end with the CLI.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');
const D = require('../src/deps');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('DEPS FAIL'); process.exit(1); } passed++; };

(async () => {
  /* ---------------- unit ---------------- */
  const GUARD = 'function isValidAmount(x) {\n  return Number.isFinite(x) && x > 0;\n}\nfunction format(x) { return `$${x}`; }\n';
  const files = (map) => (f) => (f in map ? map[f] : null);
  let ch = await D.changedSymbols([{ file: 'src/guard.js', status: 'M' }], files({ 'src/guard.js': GUARD }), files({ 'src/guard.js': GUARD.replace('x > 0', 'x >= 0') }));
  ok(ch.length === 1 && ch[0].name === 'isValidAmount' && !ch[0].deleted, 'a rewritten function is found; the untouched one is not', JSON.stringify(ch));
  ch = await D.changedSymbols([{ file: 'src/guard.js', status: 'M' }], files({ 'src/guard.js': GUARD }), files({ 'src/guard.js': GUARD.replace('  return Number.isFinite(x) && x > 0;', '  // checked\n  return Number.isFinite(x)\n    && x > 0;') }));
  ok(ch.length === 0, 'reformatting a function or adding a comment is not a rewrite', JSON.stringify(ch));
  ch = await D.changedSymbols([{ file: 'src/guard.js', status: 'removed' }], files({ 'src/guard.js': GUARD }), files({}));
  ok(ch.length === 2 && ch.every((c) => c.deleted), 'a deleted file: all its functions are gone', JSON.stringify(ch));
  ch = await D.changedSymbols([{ file: 'src/new.js', status: 'added' }], files({}), files({ 'src/new.js': GUARD }));
  ok(ch.length === 0, 'new files have no dependents yet');
  ch = await D.changedSymbols([{ file: 'g.py', status: 'M' }], files({ 'g.py': 'def valid(x):\n    return x > 0\n\ndef other():\n    pass\n' }), files({ 'g.py': 'def valid(x):\n    return x >= 0\n\ndef other():\n    pass\n' }));
  ok(ch.length === 1 && ch[0].name === 'valid', 'Python functions too', JSON.stringify(ch));

  ok(D.related('src/pay.js', "const { isValidAmount } = require('./guard');", 'src/guard.js', 'isValidAmount'), 'JS require');
  ok(D.related('src/pay.ts', "import { isValidAmount } from '../lib/guard';", 'lib/guard.ts', 'isValidAmount'), 'TS import');
  ok(D.related('src/pay.ts', "import { isValidAmount } from './guard';", 'src/guard/index.ts', 'isValidAmount'), 'index file: the folder is the module');
  ok(D.related('app/pay.py', 'from .guard import valid', 'app/guard.py', 'valid'), 'Python from-import');
  ok(D.related('pkg/pay.go', 'package pkg', 'pkg/guard.go', 'Valid'), 'Go: same package');
  ok(!D.related('pkg/pay.go', 'package pkg', 'other/guard.go', 'Valid'), 'Go: another package without import');
  ok(D.related('src/Pay.java', 'if (!Guard.isValid(x)) throw new X();', 'src/Guard.java', 'isValid'), 'Java: Class.method call');
  ok(!D.related('src/pay.js', "const db = require('./db');", 'src/guard.js', 'save'), 'a file the lock does not import is not related');

  /* ---------------- end to end ---------------- */
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-deps-'));
  const env = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi', FIXLOCK_TEST_APPROVERS: '' };
  const repo = path.join(tmp, 'shop');
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  const fx = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: repo, env, encoding: 'utf8' });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  const cfgFile = path.join(repo, '.fixlock', 'config.json');
  const PAY = "const { isValidAmount } = require('./guard');\nfunction pay(amount) {\n  if (!isValidAmount(amount)) {\n    throw new Error('amount must be positive');\n  }\n  return { charged: amount };\n}\nmodule.exports = { pay };\n";
  const OTHER = 'function isValidAmount(x) { return true; }\nmodule.exports = { isValidAmount };\n';
  const branch = (name, edit) => { git('checkout', '-q', 'main'); git('checkout', '-qB', name); edit(); git('commit', '-qam', `refactor: ${name}`); };
  try {
    git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi'); git('config', 'core.autocrlf', 'false');
    write('src/guard.js', GUARD + 'module.exports = { isValidAmount, format };\n'); write('src/pay.js', PAY); write('legacy/check.js', OTHER);
    write('package.json', '{"name":"shop","private":true,"scripts":{"test":"node test.js"}}\n');
    write('test.js', "const { pay } = require('./src/pay');\nlet threw = false; try { pay(0); } catch { threw = true; }\nif (!threw) { console.error('zero was charged'); process.exit(1); }\n");
    git('add', '.'); git('commit', '-qm', 'init');
    let r = fx('init', '--yes', '--no-git-hooks');
    ok(r.status === 0, 'init', r.stderr);
    r = fx('mark', 'src/pay.js', '3-5', '-m', 'A charge of zero crashed the ledger', '--title', 'never charge zero');
    ok(r.status === 0, 'mark', r.stdout + r.stderr);
    git('add', '.'); git('commit', '-qm', 'chore: lock');

    // 1. The helper the fix calls is rewritten in another file: reported, not blocking (default "warn").
    branch('weaken', () => write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('x > 0', 'x >= 0')));
    r = fx('check', '--base', 'main', '--markdown', path.join(tmp, 'c.md'));
    ok(r.status === 0 && /DEPENDS\s+FIX-001/.test(r.stdout) && /calls isValidAmount\(\) in src\/guard\.js, which this change rewrites/.test(r.stdout), 'helper rewritten: DEPENDS warning names the function and file', r.stdout + r.stderr);
    const md = fs.readFileSync(path.join(tmp, 'c.md'), 'utf8');
    ok(/Depends on changed code: FIX-001/.test(md) && /call `isValidAmount\(\)` in `src\/guard\.js`, which this PR rewrites/.test(md) && /fixlock link FIX-001/.test(md), 'PR comment explains it and suggests a linked test', md);

    // 2. "review": the owner approves.
    git('checkout', '-q', 'main');
    let c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.dependencies = 'review'; c.team.push({ name: 'Ravi', github: 'ravi', emails: ['ravi@x.com'], role: 'developer' });
    fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2)); git('commit', '-qam', 'chore: dependencies review');
    const reg = JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8')); reg.locks[0].owner = 'ravi';
    fs.writeFileSync(path.join(repo, '.fixlock', 'registry.json'), JSON.stringify(reg, null, 2)); git('commit', '-qam', 'chore: owner ravi');
    branch('weaken2', () => write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('x > 0', 'x >= 0')));
    r = fx('check', '--base', 'main');
    ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && /calls isValidAmount\(\)/.test(r.stdout), '"review": a rewritten dependency needs the owner', r.stdout);

    // 3. With a linked test, the test decides: it fails here (zero is now charged).
    git('checkout', '-q', 'main');
    r = fx('link', 'FIX-001', 'test.js'); ok(r.status === 0, 'link', r.stdout + r.stderr);
    git('add', '.'); git('commit', '-qm', 'chore: link test');
    branch('weaken3', () => write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('x > 0', 'x >= 0')));
    r = fx('check', '--base', 'main', '--run-tests');
    ok(r.status === 1 && /FIX-001/.test(r.stdout) && /fail/i.test(r.stdout), 'linked test fails when the helper no longer guards zero', r.stdout);
    branch('harmless', () => write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('Number.isFinite(x) && x > 0', 'x > 0 && Number.isFinite(x)')));
    r = fx('check', '--base', 'main', '--run-tests');
    ok(r.status === 0 && /TEST OK\s+FIX-001/.test(r.stdout), 'a harmless rewrite passes on the linked test', r.stdout);

    // 4. Not reported: an untouched-by-the-lock function, a same-named function in a file the lock doesn't import, reformatting.
    branch('unrelated', () => {
      write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('return `$${x}`', 'return `USD ${x}`'));
      write('legacy/check.js', OTHER.replace('return true', 'return false'));
    });
    r = fx('check', '--base', 'main');
    ok(r.status === 0 && !/FIX-001/.test(r.stdout), 'rewriting functions the lock does not call, or same-named ones it cannot see: nothing', r.stdout);

    // 5. Deleted: reported as deleted.
    branch('delete', () => write('src/guard.js', 'function format(x) { return `$${x}`; }\nmodule.exports = { format };\n'));
    r = fx('check', '--base', 'main');
    ok(/calls isValidAmount\(\) in src\/guard\.js, which this change deletes/.test(r.stdout), 'a deleted dependency is reported as deleted', r.stdout);

    // 6. "off" turns it off.
    git('checkout', '-q', 'main');
    c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.dependencies = 'off'; fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2)); git('commit', '-qam', 'chore: off');
    branch('weaken4', () => write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('x > 0', 'x >= 0')));
    r = fx('check', '--base', 'main');
    ok(!/FIX-001/.test(r.stdout), '"off": not reported', r.stdout);

    // 7. Pre-commit (--staged) sees it too.
    git('checkout', '-q', 'main');
    c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.dependencies = 'warn'; fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2)); git('commit', '-qam', 'chore: warn');
    write('src/guard.js', fs.readFileSync(path.join(repo, 'src/guard.js'), 'utf8').replace('x > 0', 'x >= 0')); git('add', '.');
    r = fx('check', '--staged');
    ok(/DEPENDS\s+FIX-001/.test(r.stdout), 'check --staged reports it before the commit', r.stdout);
    git('reset', '-q', '--hard');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`DEPS PASS (${passed} checks)`);
})().catch((e) => { console.error(e); console.error('DEPS FAIL'); process.exit(1); });
