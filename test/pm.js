'use strict';
// Package managers: fixlock detects npm, pnpm, Yarn 1, Yarn 2+ (PnP or node_modules) and Bun, and writes
// commands that run with the project's own tool. Unit checks, then real installs with every package manager
// found on this machine (the others are skipped; CI installs all of them).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');
const pm = require('../src/pm');
const cli = require('../src/cli');

let passed = 0; let skipped = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 3000)}` : ''}`); console.error('PM FAIL'); process.exit(1); } passed++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-pm-'));
const project = (name, files) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  return dir;
};
const PKG = (extra = {}) => JSON.stringify({ name: 'app', private: true, ...extra });

try {
  /* ---------------- detection ---------------- */
  const d = (files, runtime) => pm.detect(project(`d${passed}-${Math.random().toString(36).slice(2, 7)}`, files), runtime);
  ok(d({ 'package.json': PKG(), 'package-lock.json': '{}' }).name === 'npm', 'package-lock.json: npm');
  ok(d({ 'package.json': PKG(), 'pnpm-lock.yaml': '' }).name === 'pnpm', 'pnpm-lock.yaml: pnpm');
  ok(d({ 'package.json': PKG(), 'bun.lock': '{}' }).name === 'bun' && d({ 'package.json': PKG(), 'bun.lockb': '' }).name === 'bun', 'bun.lock / bun.lockb: bun');
  let y = d({ 'package.json': PKG(), 'yarn.lock': '' });
  ok(y.name === 'yarn' && !y.berry && !y.pnp, 'yarn.lock alone: Yarn 1 with node_modules');
  y = d({ 'package.json': PKG(), 'yarn.lock': '', '.yarnrc.yml': 'enableTelemetry: false\n' });
  ok(y.berry && y.pnp, 'Yarn 2+ (.yarnrc.yml) without a nodeLinker: Plug\'n\'Play');
  y = d({ 'package.json': PKG(), 'yarn.lock': '', '.yarnrc.yml': 'nodeLinker: node-modules\n' });
  ok(y.berry && !y.pnp, 'Yarn 2+ with nodeLinker: node-modules');
  y = d({ 'package.json': PKG({ packageManager: 'yarn@4.5.3' }), 'package-lock.json': '{}' });
  ok(y.name === 'yarn' && y.berry, 'the packageManager field wins over a stray lockfile');
  ok(d({ 'package.json': PKG({ packageManager: 'pnpm@9.1.0' }) }).name === 'pnpm', 'packageManager: pnpm');
  ok(d({ 'package.json': PKG() }, { node: '22' }).name === 'npm' && d({ 'package.json': PKG() }, { node: '22', bun: '1.2' }).name === 'bun', 'no lockfile: npm on Node, bun on Bun');

  /* ---------------- commands ---------------- */
  const S = '@abinandhmj/fixlock@0.13';
  const run = (m) => [pm.local(m).join(' '), pm.remote(m, S).join(' ')];
  ok(run({ name: 'npm' }).join(' | ') === `npx --no-install fixlock | npx -y ${S}`, 'npm commands');
  ok(run({ name: 'pnpm' }).join(' | ') === `pnpm exec fixlock | pnpm dlx ${S}`, 'pnpm commands');
  ok(run({ name: 'yarn', berry: false }).join(' | ') === `yarn --silent fixlock | npx -y ${S}`, 'Yarn 1: --silent (no banner in hook output); no dlx, so npx');
  ok(run({ name: 'yarn', berry: true, pnp: true }).join(' | ') === `yarn fixlock | yarn dlx -q ${S}`, 'Yarn 2+ commands (work with PnP)');
  ok(run({ name: 'bun' }).join(' | ') === `bunx --no-install fixlock | bunx ${S}`, 'Bun: never the bare name without --no-install (another package on npm)');
  ok(pm.addCommand({ name: 'bun' }, 'x') === 'bun add -d x' && pm.addCommand({ name: 'yarn' }, 'x') === 'yarn add -D x' && pm.installCommand({ name: 'pnpm' }) === 'pnpm install', 'install commands');
  for (const c of ['yarn fixlock hook claude', 'yarn --silent fixlock check --staged', 'bunx --no-install fixlock hook claude', `bunx ${S} mcp`, 'pnpm exec fixlock autolock', `pnpm dlx ${S} hook cursor`, `yarn dlx -q ${S} mcp`, 'bun x fixlock check']) {
    ok(cli.isOurs(c), `recognised as fixlock's own entry: ${c}`);
  }
  ok(!cli.isOurs('yarn lint') && !cli.isOurs('bunx eslint --fix'), 'other commands are not');
  ok(cli.native() === false, 'the npm package running on Node or Bun is not the standalone binary');

  /* ---------------- real installs ---------------- */
  const has = (bin, args = ['--version']) => spawnSync(bin, args, { encoding: 'utf8', env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' } }).status === 0;
  const ROOT = path.join(__dirname, '..');
  const tgz = path.join(tmp, execFileSync('npm', ['pack', '--silent', '--pack-destination', tmp], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').pop());
  const env = { ...cleanEnv(), NO_COLOR: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', COREPACK_ENABLE_STRICT: '0', YARN_ENABLE_TELEMETRY: '0', YARN_ENABLE_GLOBAL_CACHE: '0' };
  const yarnBerry = process.env.FIXLOCK_TEST_YARN_BERRY; // path to a Yarn 2+ yarn.js, when `yarn` on PATH is Yarn 1
  const tools = [
    { name: 'npm', bin: 'npm', add: ['i', '-D', tgz], files: {}, expect: 'npx --no-install fixlock' },
    { name: 'pnpm', bin: 'pnpm', add: ['add', '-D', tgz], files: {}, expect: 'pnpm exec fixlock' },
    { name: 'yarn1', bin: 'yarn', add: ['add', '-D', `file:${tgz}`], files: { 'yarn.lock': '' }, expect: 'yarn --silent fixlock', check: () => /^1\./.test(spawnSync('yarn', ['--version'], { encoding: 'utf8' }).stdout || '') },
    { name: 'yarn-pnp', bin: yarnBerry ? process.execPath : 'yarn', pre: yarnBerry ? [yarnBerry] : [], add: ['add', '-D', `fixlock@file:${tgz}`.replace(/^fixlock@/, '@abinandhmj/fixlock@')], files: { 'yarn.lock': '', '.yarnrc.yml': 'nodeLinker: pnp\nenableTelemetry: false\n' }, expect: 'yarn fixlock', check: () => (yarnBerry ? true : /^[2-9]\./.test(spawnSync('yarn', ['--version'], { encoding: 'utf8', cwd: tmp }).stdout || '')), pathYarn: true },
    { name: 'bun', bin: 'bun', add: ['add', '-d', tgz], files: {}, expect: 'bunx --no-install fixlock' },
  ];
  for (const t of tools) {
    if (!has(t.bin, [...(t.pre || []), '--version']) || (t.check && !t.check())) { console.log(`skip ${t.name}: not installed here`); skipped++; continue; }
    const dir = project(`real-${t.name}`, { 'package.json': PKG(), 'src/pay.js': 'function pay(a) {\n  if (a <= 0) throw new Error("x");\n  return a;\n}\n', ...t.files });
    // a `yarn` on PATH for Yarn 2+ when it comes from FIXLOCK_TEST_YARN_BERRY
    let tenv = env;
    if (t.pathYarn && yarnBerry) {
      const bin = path.join(tmp, `bin-${t.name}`); fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'yarn'), `#!/bin/sh\nexec "${process.execPath}" "${yarnBerry}" "$@"\n`, { mode: 0o755 });
      tenv = { ...env, PATH: `${bin}${path.delimiter}${env.PATH}` };
    }
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir }); execFileSync('git', ['config', 'user.email', 'abi@x.com'], { cwd: dir }); execFileSync('git', ['config', 'user.name', 'Abi'], { cwd: dir });
    const add = spawnSync(t.bin, [...(t.pre || []), ...t.add], { cwd: dir, env: tenv, encoding: 'utf8' });
    ok(add.status === 0, `${t.name}: installs fixlock`, add.stdout + add.stderr);
    const runner = t.expect.split(' ');
    const fx = (...a) => spawnSync(runner[0], [...runner.slice(1), ...a], { cwd: dir, env: tenv, encoding: 'utf8' });
    let r = fx('--version');
    ok(r.status === 0 && /^\d+\.\d+\.\d+/.test(r.stdout.trim()), `${t.name}: "${t.expect} --version" runs`, r.stdout + r.stderr);
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    r = fx('init', '--yes');
    ok(r.status === 0, `${t.name}: init`, r.stdout + r.stderr);
    const settings = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'));
    const hook = settings.hooks.PreToolUse.flatMap((h) => h.hooks).find((h) => cli.isOurs(h.command)).command;
    ok(hook === `${t.expect} hook claude`, `${t.name}: the Claude Code hook runs fixlock with the project's package manager`, hook);
    ok(settings.permissions.deny.includes(`Bash(${t.expect} remove:*)`), `${t.name}: the agent may not run "${t.expect} remove"`);
    // the hook command, as Claude Code runs it: clean JSON (or nothing) on stdout
    const h = spawnSync('sh', ['-c', hook], { cwd: dir, env: tenv, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'src/pay.js'), old_string: 'return a;', new_string: 'return a + 1;' } }) });
    ok(h.status === 0 && (h.stdout.trim() === '' || (() => { try { JSON.parse(h.stdout); return true; } catch { return false; } })()), `${t.name}: the hook runs and prints nothing but JSON`, `${h.status}\n${h.stdout}\n${h.stderr}`);
    // the git pre-commit hook runs through the same command
    const pre = fs.readFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), 'utf8');
    ok(pre.includes(t.expect), `${t.name}: the git pre-commit hook uses it`, pre);
    execFileSync('git', ['add', '-A'], { cwd: dir, env: tenv });
    const commit = spawnSync('git', ['commit', '-qm', 'feat: pay'], { cwd: dir, env: tenv, encoding: 'utf8' });
    ok(commit.status === 0, `${t.name}: a commit runs the hook and goes through`, commit.stdout + commit.stderr);
    r = fx('mark', 'src/pay.js', '2', '-m', 'zero charges crashed the ledger');
    ok(r.status === 0 && fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8').includes(`${t.expect} why <file>`), `${t.name}: CLAUDE.md tells the assistant the command that works here`, r.stdout + r.stderr);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`PM PASS (${passed} checks${skipped ? `, ${skipped} package manager(s) not installed here` : ''})`);
