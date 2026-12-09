'use strict';
// Emergency override ("break glass") and onError, end to end with the CLI in a real git repository.
// The PR is described to fixlock the way GitHub Actions does it: a GITHUB_EVENT_PATH file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('OVERRIDE FAIL'); process.exit(1); } passed++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-override-'));
const repo = path.join(tmp, 'shop');
fs.mkdirSync(repo);
const eventFile = path.join(tmp, 'event.json');
const baseEnv = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_TEST_APPROVERS: '' }; // nobody has approved
const git = (...a) => execFileSync('git', a, { cwd: repo, env: baseEnv, encoding: 'utf8' }).trim();
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const cfgFile = path.join(repo, '.fixlock', 'config.json');
const md = path.join(tmp, 'comment.md');
/** fixlock check as CI runs it on a PR by `author`, with these labels and description. */
const check = ({ author = 'meena', labels = [], body = '' } = {}, ...extra) => {
  fs.writeFileSync(eventFile, JSON.stringify({ pull_request: { number: 7, user: { login: author }, labels: labels.map((name) => ({ name })), body } }));
  return spawnSync(process.execPath, [BIN, 'check', '--base', 'main', '--markdown', md, ...extra], { cwd: repo, env: { ...baseEnv, GITHUB_EVENT_PATH: eventFile }, encoding: 'utf8' });
};
const onMain = (edit) => { // settings land on main first: a PR is checked with its base's settings
  const br = git('rev-parse', '--abbrev-ref', 'HEAD');
  git('checkout', '-q', 'main');
  const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); edit(c); fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2));
  git('commit', '-qam', 'chore: settings'); git('checkout', '-q', br); git('merge', '-q', '--no-edit', 'main');
};

const PAY = `function pay(amount) {
  if (amount <= 0) {
    throw new Error('amount must be positive');
  }
  return { charged: amount };
}
module.exports = { pay };
`;
const REASON = 'Payments are down in production; Ravi is on a flight until tomorrow.';

try {
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi'); git('config', 'core.autocrlf', 'false');
  write('src/pay.js', PAY); write('package.json', '{"name":"shop","private":true}\n');
  git('add', '.'); git('commit', '-qm', 'init');
  let r = spawnSync(process.execPath, [BIN, 'init', '--yes', '--no-git-hooks'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 0, 'init', r.stderr);
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.team = [
    { name: 'Abi', github: 'abi', emails: ['abi@x.com'], role: 'lead' },
    { name: 'Ravi', github: 'ravi', emails: ['ravi@x.com'], role: 'developer' },
    { name: 'Meena', github: 'meena', emails: ['meena@x.com'], role: 'developer' },
  ];
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  r = spawnSync(process.execPath, [BIN, 'mark', 'src/pay.js', '2-4', '-m', 'A charge of zero crashed the ledger', '--title', 'never charge zero', '--owner', 'ravi'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 0, 'mark', r.stdout + r.stderr);
  git('add', '.'); git('commit', '-qm', 'chore: lock the zero-charge fix');

  // The hotfix PR changes the locked lines (zero is allowed for a promotion).
  git('checkout', '-qb', 'hotfix');
  write('src/pay.js', PAY.replace('amount <= 0', 'amount < 0'));
  git('commit', '-qam', 'fix: allow free orders');

  // 1. Override is off by default: the label does nothing.
  r = check({ labels: ['fixlock-override'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && !/OVERRIDE/.test(r.stdout), 'override off: the label is ignored', r.stdout + r.stderr);

  // 2. A PR can't turn the override on for itself: settings come from the base branch.
  const own = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); own.override = { enabled: true }; fs.writeFileSync(cfgFile, JSON.stringify(own, null, 2));
  git('commit', '-qam', 'chore: turn the override on');
  r = check({ labels: ['fixlock-override'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout) && !/EMERGENCY OVERRIDE/.test(r.stdout), 'a PR that turns the override on in its own settings is still blocked', r.stdout);
  git('reset', '-q', '--hard', 'HEAD~1');

  // The team turns it on, on main.
  onMain((c) => { c.override = { enabled: true }; });

  // 3. The label alone isn't enough: a reason is required.
  r = check({ labels: ['fixlock-override'], body: 'urgent' });
  ok(r.status === 1 && /NOTE\s+.*needs a line "fixlock-override: <why/.test(r.stdout), 'label without a reason: blocked, and told what to add', r.stdout);
  r = check({ labels: [], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && !/EMERGENCY/.test(r.stdout), 'a reason without the label: blocked', r.stdout);

  // 4. Label + reason by a team member: passes, loudly.
  r = check({ labels: ['fixlock-override'], body: `Hotfix for the outage.\n\nfixlock-override: ${REASON}` });
  ok(r.status === 0 && /EMERGENCY OVERRIDE by @meena: FIX-001/.test(r.stdout) && /OVERRIDDEN\s+FIX-001/.test(r.stdout) && r.stdout.includes(REASON), 'label + reason: passes, and the terminal says who and why', r.stdout + r.stderr);
  const comment = fs.readFileSync(md, 'utf8');
  ok(/### fixlock: emergency override used/.test(comment) && /@meena merged past 1 locked change/.test(comment) && comment.includes(REASON) && /Overridden: FIX-001/.test(comment), 'PR comment: the audit record (who, why, which locks)', comment);
  ok(/"FIX-001":"overridden"/.test(comment), 'the override is remembered for alerts', comment);
  ok(!/[\u{1F300}-\u{1FAFF}✅❌⚠]/u.test(comment), 'comment has no emojis');
  r = check({ labels: ['Fixlock-Override'], body: `- fixlock-override: ${REASON}` });
  ok(r.status === 0, 'label and reason line are matched without case and list markers', r.stdout);

  // 5. Only people on the team can use it.
  r = check({ author: 'stranger', labels: ['fixlock-override'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && /isn't on the fixlock team/.test(r.stdout), 'PR author not on the team: blocked, with the reason', r.stdout);

  // 6. who: "leads": developers can't, leads can.
  onMain((c) => { c.override = { enabled: true, who: 'leads', label: 'fixlock-break-glass' }; });
  r = check({ labels: ['fixlock-break-glass'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && /only leads may override/.test(r.stdout), 'who "leads": a developer is refused', r.stdout);
  r = check({ author: 'abi', labels: ['fixlock-break-glass'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 0 || /APPROVED/.test(r.stdout), 'who "leads": a lead passes', r.stdout);
  r = check({ author: 'abi', labels: ['fixlock-override'], body: `fixlock-override: ${REASON}` });
  ok(!/EMERGENCY/.test(r.stdout), 'a custom label name replaces the default', r.stdout);
  onMain((c) => { c.override = { enabled: true }; });

  // 7. Removing the lock itself can't be overridden: the code would be unguarded after the merge.
  const reg = JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8'));
  reg.locks = []; fs.writeFileSync(path.join(repo, '.fixlock', 'registry.json'), JSON.stringify(reg, null, 2));
  git('commit', '-qam', 'chore: drop the lock');
  r = check({ labels: ['fixlock-override'], body: `fixlock-override: ${REASON}` });
  ok(r.status === 1 && /LOCKED\s+FIX-001/.test(r.stdout), 'removing the lock in the same PR still needs approval, override or not', r.stdout);
  git('reset', '-q', '--hard', 'HEAD~1');

  // 8. A base branch that isn't in the checkout: the check stops instead of trusting the PR's own locks.
  r = spawnSync(process.execPath, [BIN, 'check', '--base', 'origin/nope'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 2 && /isn't in this checkout/.test(r.stderr) && /fetch-depth: 0/.test(r.stderr), 'missing base: exit 2 with how to fix it', r.stdout + r.stderr);

  // 9. onError: "allow" (on the base branch) lets a check that can't run pass, with a warning.
  git('branch', 'base-allow', 'main');
  git('checkout', '-q', 'base-allow');
  const c9 = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); c9.onError = 'allow'; fs.writeFileSync(cfgFile, JSON.stringify(c9, null, 2));
  git('commit', '-qam', 'chore: onError allow');
  git('checkout', '-q', 'hotfix');
  r = spawnSync(process.execPath, [BIN, 'check', '--base', 'base-allow', '--run-tests'], { cwd: repo, env: { ...baseEnv, FIXLOCK_BASE: 'base-allow' }, encoding: 'utf8' });
  ok(r.status === 1, 'onError only matters when the check fails to run (a normal block still blocks)', r.stdout + r.stderr);
  r = spawnSync(process.execPath, [BIN, 'check', '--base', 'origin/nope'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 2, 'onError is read from the base: with no readable base, it fails closed', r.stdout + r.stderr);
  // A check that crashes (here: a broken lock on the base branch) passes with a warning when the base allows it…
  const broken = (branch, allow) => {
    git('checkout', '-q', '-B', branch, 'main');
    const cc = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); if (allow) cc.onError = 'allow'; fs.writeFileSync(cfgFile, JSON.stringify(cc, null, 2));
    const rg = JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8')); rg.locks.push({ id: 'FIX-099', type: 'bug', file: 'src/pay.js' }); // no snippet
    fs.writeFileSync(path.join(repo, '.fixlock', 'registry.json'), JSON.stringify(rg, null, 2));
    git('commit', '-qam', 'chore: a broken lock');
    git('checkout', '-q', 'hotfix');
  };
  broken('base-broken-allow', true);
  r = spawnSync(process.execPath, [BIN, 'check', '--base', 'base-broken-allow'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 0 && /onError is "allow"/.test(r.stderr), 'onError "allow": a check that crashes passes, with a warning', r.stdout + r.stderr);
  // …and fails (exit 2) by default.
  broken('base-broken', false);
  r = spawnSync(process.execPath, [BIN, 'check', '--base', 'base-broken'], { cwd: repo, env: baseEnv, encoding: 'utf8' });
  ok(r.status === 2 && !/onError is "allow"/.test(r.stderr), 'default: a check that crashes fails the PR', r.stdout + r.stderr);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`OVERRIDE PASS (${passed} checks)`);
