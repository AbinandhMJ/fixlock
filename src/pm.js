'use strict';
// Which package manager a JavaScript project uses (npm, pnpm, Yarn 1, Yarn 2+ with or without PnP, Bun),
// and the commands that install and run fixlock with it. fixlock writes these commands into git hooks, AI
// tool hooks, MCP configs and messages, so they must work with the team's own tool: a Yarn PnP project has
// no node_modules for npx to find, and a Bun-only machine may have no npx at all.
const fs = require('fs');
const path = require('path');

const exists = (root, f) => { try { return fs.existsSync(path.join(root, f)); } catch { return false; } };

/** The `packageManager` field ("yarn@4.5.3", "pnpm@9.1.0", "bun@1.1.0"), split. */
function declared(root) {
  try {
    const pm = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager;
    const m = /^(npm|pnpm|yarn|bun)@(\d+)/.exec(String(pm || ''));
    return m ? { name: m[1], major: Number(m[2]) } : null;
  } catch { return null; }
}

/**
 * { name: 'npm' | 'pnpm' | 'yarn' | 'bun', berry: Yarn 2+, pnp: Yarn Plug'n'Play (no node_modules) }.
 * The packageManager field wins, then the lockfile; with neither, Bun when running on Bun, else npm.
 */
function detect(root, runtime = process.versions) {
  const d = root ? declared(root) : null;
  let name = d ? d.name : null;
  if (!name && root) {
    if (exists(root, 'bun.lock') || exists(root, 'bun.lockb')) name = 'bun';
    else if (exists(root, 'pnpm-lock.yaml')) name = 'pnpm';
    else if (exists(root, 'yarn.lock')) name = 'yarn';
    else if (exists(root, 'package-lock.json') || exists(root, 'npm-shrinkwrap.json')) name = 'npm';
  }
  if (!name) name = runtime && runtime.bun ? 'bun' : 'npm';
  const out = { name, berry: false, pnp: false };
  if (name === 'yarn') {
    let rc = '';
    try { rc = fs.readFileSync(path.join(root, '.yarnrc.yml'), 'utf8'); } catch { /* Yarn 1 or defaults */ }
    out.berry = (d && d.name === 'yarn' && d.major >= 2) || !!rc || exists(root, '.yarn/releases');
    const linker = (/^\s*nodeLinker:\s*["']?([\w-]+)/m.exec(rc) || [])[1];
    out.pnp = exists(root, '.pnp.cjs') || exists(root, '.pnp.js') || (out.berry && (!linker || linker === 'pnp'));
  }
  return out;
}

/** argv that runs the copy of fixlock the project installed (a devDependency). */
function local(pm) {
  if (pm.name === 'pnpm') return ['pnpm', 'exec', 'fixlock'];
  if (pm.name === 'bun') return ['bunx', '--no-install', 'fixlock'];
  if (pm.name === 'yarn') return pm.berry ? ['yarn', 'fixlock'] : ['yarn', '--silent', 'fixlock']; // Yarn 1 prints a banner otherwise
  return ['npx', '--no-install', 'fixlock'];
}

/** argv that downloads and runs `spec` (e.g. "@abinandhmj/fixlock@0.13") without installing it. */
function remote(pm, spec) {
  if (pm.name === 'pnpm') return ['pnpm', 'dlx', spec];
  if (pm.name === 'bun') return ['bunx', spec];
  if (pm.name === 'yarn' && pm.berry) return ['yarn', 'dlx', '-q', spec];
  return ['npx', '-y', spec]; // npm, and Yarn 1 (no dlx)
}

/** What a developer types to add fixlock to the project, and to install what's already listed. */
function addCommand(pm, pkg) {
  return { npm: `npm i -D ${pkg}`, pnpm: `pnpm add -D ${pkg}`, yarn: `yarn add -D ${pkg}`, bun: `bun add -d ${pkg}` }[pm.name];
}
function installCommand(pm) {
  return { npm: 'npm install', pnpm: 'pnpm install', yarn: 'yarn install', bun: 'bun install' }[pm.name];
}

/** How a person runs fixlock in this project, for messages: "npx fixlock", "yarn fixlock", "bunx fixlock"… */
function human(pm, installed, pkg) {
  if (!installed) return { npm: `npx ${pkg}`, pnpm: `pnpm dlx ${pkg}`, yarn: pm.berry ? `yarn dlx ${pkg}` : `npx ${pkg}`, bun: `bunx ${pkg}` }[pm.name];
  return { npm: 'npx fixlock', pnpm: 'pnpm fixlock', yarn: 'yarn fixlock', bun: 'bunx fixlock' }[pm.name];
}

module.exports = { detect, local, remote, addCommand, installCommand, human };
