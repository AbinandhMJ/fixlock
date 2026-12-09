'use strict';
// Locks watch what they call. A fix often depends on a helper: `if (!isValidAmount(x)) throw …`. A pull
// request that rewrites isValidAmount() in another file leaves the locked lines untouched and still undoes
// the fix. This finds the functions and methods a change rewrites (or deletes) and the locks that call them.
//
// A lock "calls" a function when its code has name( or obj.name(. To keep common names (get, run, save)
// from linking unrelated code, the function must be defined in the lock's own file, in a file the lock's
// file imports (its module name on an import/require/use/include line, or Module.name( calls as in Java),
// or, in Go, in the same package (directory).
const path = require('path');
const symbols = require('./symbols');
const structural = require('./structural');

/**
 * Functions and methods a change rewrites or deletes.
 * changes: [{ file, from, status }] (status A/M/R/D or GitHub's added/modified/renamed/removed);
 * readBase(file) / readHead(file) return the file's text (or null), sync or async.
 * Returns [{ file, name, deleted }].
 */
async function changedSymbols(changes, readBase, readHead) {
  const out = [];
  for (const ch of changes) {
    const st = String(ch.status || '').toLowerCase();
    if (st === 'a' || st === 'added') continue; // new code can't have been depended on
    const deleted = st === 'd' || st === 'removed';
    const from = ch.from || ch.file;
    if (!structural.family(from)) continue;
    const before = await readBase(from);
    if (!before) continue;
    const after = deleted ? null : await readHead(ch.file);
    const was = symbols.listSymbols(before, from);
    const now = after ? symbols.listSymbols(after, ch.file) : [];
    const count = (list) => list.reduce((m, s) => m.set(s.name, (m.get(s.name) || 0) + 1), new Map());
    const wasN = count(was); const nowN = count(now);
    for (const s of was) {
      if (wasN.get(s.name) > 1) continue; // overloads: can't tell which one a call means
      const n = now.find((x) => x.name === s.name);
      if (!n && !nowN.get(s.name)) out.push({ file: ch.file, name: s.name, deleted: true });
      else if (n && nowN.get(s.name) === 1 && n.body !== s.body) out.push({ file: ch.file, name: s.name, deleted: false });
    }
  }
  return out;
}

const IMPORT_LINE = /^\s*(import\b|from\s+\S+\s+import\b|export\s.*\bfrom\b|use\b|using\b|require\b|#\s*include\b|include\b|load\b|.*\brequire(_relative)?\s*\(|.*\bimport\s*\()/;

/** Does code in `lockFile` (text `lockText`) see definitions in `defFile`? */
function related(lockFile, lockText, defFile, name) {
  if (lockFile === defFile) return true;
  if (structural.family(lockFile) === 'go' && structural.family(defFile) === 'go' && path.posix.dirname(lockFile) === path.posix.dirname(defFile)) return true;
  const mod = path.posix.basename(defFile).replace(/\.[^.]+$/, '');
  const dir = path.posix.basename(path.posix.dirname(defFile));
  const modName = mod === 'index' || mod === '__init__' || mod === 'mod' ? dir : mod;
  if (!modName) return false;
  const word = new RegExp(`(^|[^A-Za-z0-9_$])${modName.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^A-Za-z0-9_$]|$)`);
  for (const l of String(lockText || '').split('\n')) if (IMPORT_LINE.test(l) && word.test(l)) return true;
  // Java/C#/Kotlin style: Guard.check(…) where the class is the file
  return new RegExp(`\\b${modName.replace(/[^A-Za-z0-9_]/g, '')}\\s*\\.\\s*${name}\\s*\\(`).test(String(lockText || ''));
}

/**
 * Locks that call a function this change rewrites. locks: the registry's locks (already known intact);
 * readHead(file) gives the lock file's text. Returns [{ lock, deps: [{ name, file, deleted }] }].
 */
async function dependents(locks, changed, readHead) {
  if (!changed.length) return [];
  const names = new Set(changed.map((c) => c.name));
  const out = [];
  for (const lock of locks) {
    let calls;
    try { calls = symbols.callsIn(lock.snippet, lock.file); } catch { continue; }
    const hits = changed.filter((c) => calls.has(c.name));
    if (!hits.length || ![...calls].some((n) => names.has(n))) continue;
    const text = await readHead(lock.file);
    if (text === null || text === undefined) continue;
    // A lock inside the very function that changed is the lock's own business, not a dependency.
    const own = lock.symbol ? String(lock.symbol).split(/\.|::|#/).pop() : null;
    const deps = hits.filter((c) => c.name !== own && related(lock.file, text, c.file, c.name) && !(c.file === lock.file && insideChanged(lock, text, c)));
    if (deps.length) out.push({ lock, deps });
  }
  return out;
}

/** Is the lock itself inside the function that changed (same file)? Then its own check covers it. */
function insideChanged(lock, text, c) {
  try {
    const span = symbols.findSymbol(text, lock.file, c.name);
    const lines = text.split('\n');
    const first = lines.findIndex((l, n) => n + 1 >= span.start && n + 1 <= span.end && lock.snippet.some((s) => s.trim() && l.trim() === s.trim()));
    return first !== -1;
  } catch { return false; }
}

module.exports = { changedSymbols, dependents, related };
