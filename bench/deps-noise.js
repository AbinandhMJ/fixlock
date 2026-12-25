#!/usr/bin/env node
'use strict';
// How noisy is "locks watch what they call"? For each repo in the corpus, lock its past fixes (discover),
// then replay its last commits as if each were a pull request and count the dependency warnings.
// A warning means: the commit rewrote a function that a locked fix calls, in the fix's own file or a file
// it imports. Writes bench/deps-results.json. Usage: node bench/deps-noise.js [--commits 150]
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { checkout, discoverLocks } = require('./corpus');
const D = require('../src/deps');
const L = require('../src/locks');

const N = (() => { const i = process.argv.indexOf('--commits'); return i > -1 ? Number(process.argv[i + 1]) : 150; })();
const corpus = JSON.parse(fs.readFileSync(path.join(__dirname, 'corpus.json'), 'utf8'));
const list = Array.isArray(corpus) ? corpus : corpus.repos;

(async () => {
  const rows = [];
  for (const r of list) {
    const dir = checkout(r);
    const git = (...a) => { try { return execFileSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };
    const found = discoverLocks(dir, r);
    const locks = [];
    for (const f of found) {
      const text = git('show', `HEAD:${f.file}`);
      if (!text) continue;
      const snippet = text.split('\n').slice(f.lines[0] - 1, f.lines[1]).filter((l) => !L.trivial(l));
      if (snippet.length) locks.push({ id: `L${locks.length + 1}`, file: f.file, snippet });
    }
    const commits = (git('rev-list', '--no-merges', `--max-count=${N}`, 'HEAD') || '').split('\n').filter(Boolean);
    let warned = 0; let warnings = 0; let analyzed = 0; let codeCommits = 0; const examples = [];
    for (const sha of commits) {
      const parent = (git('rev-parse', `${sha}^`) || '').trim();
      if (!parent) continue;
      const changes = (git('diff', '--name-status', '-M', parent, sha) || '').split('\n').filter(Boolean)
        .map((l) => { const p = l.split('\t'); return { status: p[0][0], from: p[1], file: p[2] || p[1] }; });
      analyzed++;
      const changed = await D.changedSymbols(changes, (f) => git('show', `${parent}:${f}`), (f) => git('show', `${sha}:${f}`));
      if (changed.length) codeCommits++;
      const hits = await D.dependents(locks, changed, (f) => git('show', `${sha}:${f}`));
      if (hits.length) { warned++; warnings += hits.length; if (examples.length < 3) examples.push({ commit: sha.slice(0, 7), lock: hits[0].lock.file, calls: hits[0].deps.map((d) => `${d.name}() in ${d.file}`) }); }
    }
    rows.push({ name: r.name, locks: locks.length, commits: analyzed, rewroteFunctions: codeCommits, warned, warnings, examples });
    process.stderr.write(`${r.name}: ${locks.length} locks, ${analyzed} commits, ${warned} with a dependency warning\n`);
  }
  const total = rows.reduce((t, x) => ({ commits: t.commits + x.commits, warned: t.warned + x.warned, locks: t.locks + x.locks }), { commits: 0, warned: 0, locks: 0 });
  fs.writeFileSync(path.join(__dirname, 'deps-results.json'), JSON.stringify({ date: new Date().toISOString().slice(0, 10), commitsPerRepo: N, total, rows }, null, 2) + '\n');
  console.log(JSON.stringify(total));
})();
