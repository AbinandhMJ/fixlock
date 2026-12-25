'use strict';
// Locks follow code moved to another file: `fixlock check` reports the move instead of a removal,
// `matching.moves` decides whether a move needs approval, and `fixlock relock` makes the lock follow it.
// End to end in a real git repository.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('MOVES FAIL'); process.exit(1); } passed++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-moves-'));
const env = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi' };
const repo = path.join(tmp, 'shop');
fs.mkdirSync(repo);
const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
const fx = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: repo, env, encoding: 'utf8' });
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const reg = () => JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8'));
const cfgFile = path.join(repo, '.fixlock', 'config.json');

const GUARD = `  if (amount <= 0) {
    throw new Error('amount must be positive');
  }
`;
const PAY = `function pay(amount) {
${GUARD}  return { charged: amount };
}
module.exports = { pay };
`;
// The refactor: the guard goes into its own module, unchanged.
const PAY_AFTER = `const { checkAmount } = require('./money/guard');
function pay(amount) {
  checkAmount(amount);
  return { charged: amount };
}
module.exports = { pay };
`;
const GUARD_FILE = `function checkAmount(amount) {
${GUARD}}
module.exports = { checkAmount };
`;

try {
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi'); git('config', 'core.autocrlf', 'false');
  write('src/pay.js', PAY); write('package.json', '{"name":"shop","private":true}\n');
  git('add', '.'); git('commit', '-qm', 'init');
  let r = fx('init', '--yes', '--no-git-hooks');
  ok(r.status === 0, 'init', r.stderr);
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.team.push({ name: 'Ravi', github: 'ravi', emails: ['ravi@x.com'], role: 'developer' });
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  r = fx('mark', 'src/pay.js', '2-4', '-m', 'A charge of zero crashed the ledger', '--title', 'never charge zero', '--owner', 'ravi');
  ok(r.status === 0 && reg().locks.length === 1, 'mark', r.stdout + r.stderr);
  git('add', '.'); git('commit', '-qm', 'chore: lock the zero-charge fix');

  // 1. Moved unchanged to another file: reported as a move, not a removal; needs approval by default.
  git('checkout', '-qb', 'split');
  write('src/pay.js', PAY_AFTER); write('src/money/guard.js', GUARD_FILE);
  git('add', '.'); git('commit', '-qm', 'refactor: move the amount guard into its own module');
  r = fx('check', '--base', 'main', '--markdown', path.join(tmp, 'moved.md'));
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && /moved, unchanged, to src\/money\/guard\.js:2-3/.test(r.stdout), 'check: the move is reported with where the code went, and needs approval', r.stdout);
  ok(!/amount <= 0/.test(r.stdout.split('moved, unchanged')[0].split('FIX-001')[1] || ''), 'check: the moved lines are not listed as removed', r.stdout);
  const md = fs.readFileSync(path.join(tmp, 'moved.md'), 'utf8');
  ok(/Moved, unchanged, to `src\/money\/guard\.js` \(lines 2-3\)/.test(md) && /fixlock relock FIX-001/.test(md) && !/Removed\/rewritten/.test(md), 'PR comment: explains the move and how the lock follows', md);

  // 2. matching.moves = "warn" (set on main, so the PR is checked with it): a move only warns.
  git('checkout', '-q', 'main');
  let c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c.matching = { ...(c.matching || {}), moves: 'warn' }; fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
  git('commit', '-qam', 'chore: moves only warn');
  git('checkout', '-q', 'split'); git('merge', '-q', '--no-edit', 'main');
  r = fx('check', '--base', 'main');
  ok(r.status === 0 && /WARNING\s+FIX-001/.test(r.stdout) && /moved, unchanged/.test(r.stdout), 'moves "warn": the move is reported but does not block', r.stdout);

  // 3. Moved AND changed: a change like any other, even with moves "warn".
  git('checkout', '-qb', 'split-weaker');
  write('src/money/guard.js', GUARD_FILE.replace('amount <= 0', 'amount < 0'));
  git('commit', '-qam', 'refactor: allow zero');
  r = fx('check', '--base', 'main');
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && !/moved, unchanged/.test(r.stdout) && /amount <= 0/.test(r.stdout), 'moved and edited: blocked, and the changed line is listed', r.stdout);

  // 4. Deleted from its file and pasted into a file that isn't part of this change: not found there.
  git('checkout', '-q', 'main'); git('checkout', '-qb', 'delete');
  write('src/pay.js', PAY.replace(GUARD, ''));
  git('commit', '-qam', 'refactor: simplify pay');
  r = fx('check', '--base', 'main');
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && !/moved/.test(r.stdout), 'removing the fix is still a removal', r.stdout);

  // 5. After the merge, relock follows the code to its new file and keeps where it came from.
  git('checkout', '-q', 'main'); git('merge', '-q', '--no-edit', 'split');
  r = fx('relock', '--changed');
  ok(r.status === 0 && /relocked FIX-001\s+src\/money\/guard\.js:2-3/.test(r.stdout) && /moved from src\/pay\.js/.test(r.stdout), 'relock --changed follows the moved code', r.stdout + r.stderr);
  let l = reg().locks[0];
  ok(l.file === 'src/money/guard.js' && l.history.length === 1 && l.history[0].file === 'src/pay.js', 'the lock now points at the new file, history keeps the old one', JSON.stringify(l));
  git('commit', '-qam', 'chore: relock');
  r = fx('check', '--base', 'HEAD');
  ok(r.status === 0 && /Clean/.test(r.stdout), 'after relock the lock is intact in its new file', r.stdout);

  // 6. The same code in two other files: relock asks which, and --file settles it.
  write('src/money/guard.js', GUARD_FILE.replace(GUARD, ''));
  write('src/money/a.js', GUARD_FILE); write('src/money/b.js', GUARD_FILE.replace('checkAmount', 'checkTotal'));
  git('add', '.'); git('commit', '-qm', 'refactor: two guards');
  r = fx('relock', 'FIX-001');
  ok(/several files/.test(r.stdout) && /--file/.test(r.stdout) && reg().locks[0].file === 'src/money/guard.js', 'relock: code in several files → asks which, lock unchanged', r.stdout + r.stderr);
  r = fx('relock', 'FIX-001', '--file', 'src/money/b.js');
  ok(r.status === 0 && /relocked FIX-001\s+src\/money\/b\.js/.test(r.stdout) && reg().locks[0].file === 'src/money/b.js', 'relock --file picks the file', r.stdout + r.stderr);
  r = fx('relock', 'FIX-001', '--file', 'package.json');
  ok(/already intact/.test(r.stdout) || /isn't in package\.json/.test(r.stdout), 'relock --file on an intact lock does not move it', r.stdout + r.stderr);
  ok(reg().locks[0].file === 'src/money/b.js', 'lock stays put');

  // 7. A PR is checked against the locks in the files it touches; --all checks every lock.
  git('add', '.'); git('commit', '-qm', 'chore: relock to b', '--allow-empty');
  write('src/money/b.js', GUARD_FILE.replace('amount <= 0', 'amount < 0').replace('checkAmount', 'checkTotal'));
  git('commit', '-qam', 'fix: on main, unreviewed'); // the lock is now broken on main itself
  git('checkout', '-qb', 'unrelated');
  write('README.md', 'docs\n'); git('add', '.'); git('commit', '-qm', 'docs: readme');
  r = fx('check', '--base', 'main');
  ok(r.status === 0, 'a PR that does not touch a broken lock\'s file is not blamed for it', r.stdout);
  r = fx('check', '--base', 'main', '--all');
  ok(r.status === 1 && /FIX-001/.test(r.stdout), '--all reports every broken lock', r.stdout);
  write('src/money/b.js', fs.readFileSync(path.join(repo, 'src/money/b.js'), 'utf8') + '\n// note\n');
  r = fx('check', '--base', 'main');
  ok(r.status === 1 && /FIX-001/.test(r.stdout), 'uncommitted edits to a file count as touched when run locally', r.stdout);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`MOVES PASS (${passed} checks)`);
