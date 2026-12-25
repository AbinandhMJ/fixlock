'use strict';
// Find a function, class or method by name, for `fixlock mark <file> --symbol <name>`.
// Works on fixlock's own tokens (no parser per language), with three ways a block can end:
//   braces       { … }                           JS/TS, Java, C#, C/C++, Go, Rust, Swift, Kotlin, PHP, Dart…
//   indentation  def f():  + an indented body       Python and other indentation languages
//   end keyword  def f … end                       Ruby, Lua, Elixir, Julia, Crystal
// "Class.method" finds the method inside that class.
const structural = require('./structural');
const { INDENT, DEDENT } = structural;

// Keywords that introduce a named definition: `def pay`, `class Cart`, `fn charge`, `func (r) Save`…
const DEFINES = new Set(['function', 'def', 'class', 'fn', 'func', 'fun', 'sub', 'interface', 'struct', 'enum', 'trait',
  'impl', 'module', 'object', 'record', 'procedure', 'method', 'macro', 'defmodule', 'defp', 'defmacro', 'type', 'namespace', 'protocol', 'extension', 'union']);
// Keywords that bind a value: `const pay = (a) => …`, `let pay = function …`.
const BINDS = new Set(['const', 'let', 'var', 'val']);
// Block openers in end-keyword languages; if/unless/while/until only when they start a line (not modifiers).
const END_OPENERS = new Set(['def', 'class', 'module', 'do', 'begin', 'case', 'function', 'struct', 'macro', 'quote', 'let', 'try', 'defmodule', 'defp', 'defmacro', 'fn']);
const END_STATEMENT_OPENERS = new Set(['if', 'unless', 'while', 'until', 'for']);
const LOOPS = new Set(['while', 'until', 'for']); // `while x do … end` (Lua, Ruby): one block, not two

/** Tokens of the file, each with its line (1-based), and the language spec. */
function tokens(content, file) {
  const fam = structural.family(file);
  if (!fam) return null;
  return { fam, toks: structural.tokenize(content, fam), endKw: usesEnd(content, file) };
}

/** Does this file close blocks with `end`? (decided by the language's keywords) */
function usesEnd(content, file) {
  const fam = structural.family(file);
  return /^(ruby|lua|elixir|julia|crystal)$/.test(fam || '');
}

const isName = (t) => t && (t.k === 'id' || t.k === 'prop' || t.k === 'kw');
const indentOf = (lines, n) => { const m = /^[ \t]*/.exec(lines[n - 1] || ''); return m[0].replace(/\t/g, '    ').length; };

/** Index of the bracket that closes the one at `i` (tokens), or -1. */
function closing(toks, i) {
  const open = toks[i].v; const close = { '(': ')', '[': ']', '{': '}' }[open];
  let d = 0;
  for (let j = i; j < toks.length; j++) {
    if (toks[j].k !== 'op') continue;
    if (toks[j].v === open || (open === '{' && toks[j].v === '${')) d++;
    else if (toks[j].v === close) { d--; if (d === 0) return j; }
  }
  return -1;
}

/**
 * Candidate declarations of `name` among toks[from..to): returns token indexes of the name.
 * A declaration is the name after a defining keyword, a binding of a function to the name, or the name
 * followed by a parameter list and then a body (methods in classes, Go and C-family functions).
 */
function declarations(toks, name, from = 0, to = toks.length) {
  const out = [];
  for (let i = from; i < to; i++) {
    const t = toks[i];
    if (!isName(t) || (name === null ? t.k === 'kw' : t.v !== name)) continue;
    const prev = toks[i - 1]; const next = toks[i + 1];
    if (prev && prev.k === 'op' && (prev.v === '.' || prev.v === '->' || prev.v === '::') && !(toks[i - 2] && toks[i - 2].k === 'kw' && DEFINES.has(toks[i - 2].v))) {
      // obj.pay(…) is a call; `def self.pay` / `function Cart.pay` / `fn Type::pay` are definitions
      continue;
    }
    if (prev && prev.k === 'kw' && DEFINES.has(prev.v)) { out.push(i); continue; }
    if (prev && prev.k === 'op' && prev.v === '*' && toks[i - 2] && toks[i - 2].v === 'function') { out.push(i); continue; } // function* gen
    // const pay = (…) => / function … ; pay: function (…) / pay = async (…) =>
    if (next && next.k === 'op' && (next.v === '=' || next.v === ':') && ((prev && prev.k === 'kw' && BINDS.has(prev.v)) || next.v === ':' || !prev || (prev.k === 'op' && ';{},'.includes(prev.v)))) {
      for (let j = i + 2, d = 0; j < Math.min(toks.length, i + 60); j++) {
        const u = toks[j];
        if (u.k === 'op' && '([{'.includes(u.v)) d++;
        if (u.k === 'op' && ')]}'.includes(u.v)) { if (d === 0) break; d--; }
        if (d === 0 && u.k === 'op' && (u.v === ';' || u.v === ',')) break;
        if ((u.k === 'kw' && (u.v === 'function' || u.v === 'class' || u.v === 'fn' || u.v === 'lambda')) || (u.k === 'op' && u.v === '=>')) { out.push(i); break; }
      }
      continue;
    }
    // name ( params ) [return type, throws, const…] {  → a method or C-family function definition
    if (next && next.k === 'op' && next.v === '(') {
      const close = closing(toks, i + 1);
      if (close === -1) continue;
      for (let j = close + 1; j < Math.min(toks.length, close + 60); j++) {
        const u = toks[j];
        if (u.k === 'op' && (u.v === '(' || u.v === '[')) { const e = closing(toks, j); if (e === -1) break; j = e; continue; } // (f func() error), [T any]
        if (u.k === 'op' && u.v === '{') { out.push(i); break; }
        if (u.k === 'op' && (u.v === ';' || u.v === '}' || u.v === '=' || u.v === ')' || u.v === ',' || u.v === INDENT || u.v === DEDENT)) break;
        if (u.k === 'op' && u.v === ':' && toks[j + 1] && toks[j + 1].v === INDENT) { out.push(i); break; } // Python-like
      }
    }
  }
  return out;
}

/** Last token index of the block that starts at the declaration toks[at] (inclusive), or -1. */
function blockEnd(toks, at, lines, endKw) {
  const declLine = toks[at].line;
  // braces: the first "{" at bracket depth 0 after the name opens the body (skipping the parameter list)
  for (let j = at + 1, d = 0; j < toks.length; j++) {
    const u = toks[j];
    if (u.k !== 'op') { if (endKw && u.k === 'kw') break; continue; }
    if (u.v === '(' || u.v === '[') d++;
    else if (u.v === ')' || u.v === ']') d--;
    else if (u.v === '{' && d === 0) return closing(toks, j);
    else if (d === 0 && (u.v === ';' || u.v === INDENT)) break;
    else if (d === 0 && u.v === '=>' ) {
      // arrow without braces: to the end of the expression
      for (let k = j + 1, e = 0; k < toks.length; k++) {
        const w = toks[k];
        if (w.k === 'op' && '([{'.includes(w.v)) { if (w.v === '{' && e === 0 && k === j + 1) return closing(toks, k); e++; }
        else if (w.k === 'op' && ')]}'.includes(w.v)) { if (e === 0) return k - 1; e--; }
        else if (e === 0 && w.k === 'op' && (w.v === ';' || w.v === ',')) return k;
        else if (e === 0 && w.line > toks[k - 1].line && toks[k - 1].k !== 'op') return k - 1;
      }
      return toks.length - 1;
    }
  }
  if (endKw) {
    // def … end: count block openers until the matching end
    let depth = 0; let loopLine = -1; let repeats = 0;
    for (let j = at - 1; j < toks.length; j++) {
      const u = toks[j];
      if (!u || u.k !== 'kw') continue;
      const before = toks[j - 1];
      if (before && before.k === 'op' && (before.v === ':' || before.v === '.' || before.v === '&.' || before.v === '::')) continue; // :for (a symbol), x.class
      if (toks[j + 1] && toks[j + 1].k === 'op' && toks[j + 1].v === ':' && toks[j + 1].line === u.line && u.v !== 'do' && !(toks[j + 2] && toks[j + 2].line > u.line)) continue; // if: (a hash key)
      const first = j === 0 || before.line < u.line || (before.k === 'op' && (before.v === '=' || before.v === '(' || before.v === ',' || before.v === '||='));
      if (u.v === 'repeat') { depth++; repeats++; continue; }
      if (u.v === 'until' && repeats) { repeats--; depth--; if (depth === 0) return j; continue; } // Lua: repeat … until x
      if (u.v === 'do' && loopLine === u.line) continue;
      if (first && LOOPS.has(u.v)) loopLine = u.line;
      if (END_OPENERS.has(u.v) || (first && END_STATEMENT_OPENERS.has(u.v))) depth++;
      else if (u.v === 'end') { depth--; if (depth === 0) return j; }
    }
    return -1;
  }
  // indentation: the body is every following line indented deeper than the declaration's line
  const base = indentOf(lines, declLine);
  let last = -1; let d = 0; let bodyStarted = false; let prevLine = declLine;
  for (let j = at + 1; j < toks.length; j++) {
    const u = toks[j];
    if (u.k === 'op' && (u.v === INDENT || u.v === DEDENT)) continue;
    const firstOnLine = prevLine < u.line;
    prevLine = u.line;
    if (firstOnLine && d === 0 && u.line > declLine) {
      if (indentOf(lines, u.line) <= base) break;
      bodyStarted = true;
    }
    if (u.k === 'op' && '([{'.includes(u.v)) d++;
    else if (u.k === 'op' && ')]}'.includes(u.v)) d = Math.max(0, d - 1);
    last = j;
  }
  if (bodyStarted) return last;
  // def f(): ...  (a body on the declaration's own line)
  let k = at; while (k + 1 < toks.length && toks[k + 1].line === declLine) k++;
  return toks[k] && toks[k].k !== 'op' ? k : (toks[k] && toks[k].v === ':' ? -1 : k);
}

/**
 * Where is `name` defined in this file? name may be "Class.method".
 * Returns { start, end } (1-based lines, decorators/annotations above included), or throws with a reason.
 */
function findSymbol(content, file, name) {
  const t = tokens(content, file);
  if (!t) throw new Error(`fixlock can't read ${file} as code, so it can't find "${name}" in it. Lock the lines instead: fixlock mark ${file} <start>-<end>`);
  const lines = content.split('\n');
  const parts = String(name).split(/\.|::|#/).filter(Boolean);
  let from = 0; let to = t.toks.length;
  let hit = -1;
  for (let p = 0; p < parts.length; p++) {
    const found = declarations(t.toks, parts[p], from, to).filter((i) => blockEnd(t.toks, i, lines, t.endKw) !== -1);
    if (!found.length) throw new Error(`No ${p ? `"${parts[p]}" inside "${parts.slice(0, p).join('.')}"` : `function, class or method "${parts[p]}"`} found in ${file}.`);
    if (found.length > 1) {
      const where = found.map((i) => t.toks[i].line).join(', ');
      throw new Error(`"${parts.slice(0, p + 1).join('.')}" is defined more than once in ${file} (lines ${where}). Use Class.method, or lock the lines: fixlock mark ${file} <start>-<end>`);
    }
    hit = found[0];
    from = hit + 1; to = blockEnd(t.toks, hit, lines, t.endKw) + 1;
  }
  const endTok = blockEnd(t.toks, hit, lines, t.endKw);
  let start = t.toks[hit].line;
  // Modifiers or keywords earlier on the declaration's statement (`export async function`, `public static`)
  // are on the same line in practice; decorators and annotations sit on the lines above.
  while (start > 1 && /^\s*@[\w.]/.test(lines[start - 2])) start--;
  let end = t.toks[endTok].line;
  return { start, end };
}

// Definitions that hold others (a class) rather than run (a function or method).
const CONTAINERS = new Set(['class', 'interface', 'struct', 'enum', 'trait', 'impl', 'module', 'object', 'record', 'namespace', 'protocol', 'extension', 'union', 'defmodule', 'type']);

/**
 * Every function and method defined in a file: [{ name, start, end, body }], body being its tokens as one
 * string (so formatting and comments don't count as a change). Classes and other containers are left out:
 * they change whenever anything inside them does.
 */
function listSymbols(content, file) {
  const t = tokens(content, file);
  if (!t) return [];
  const lines = content.split('\n');
  const out = [];
  for (const i of declarations(t.toks, null)) {
    const prev = t.toks[i - 1];
    if (prev && prev.k === 'kw' && CONTAINERS.has(prev.v)) continue;
    const end = blockEnd(t.toks, i, lines, t.endKw);
    if (end === -1) continue;
    out.push({ name: t.toks[i].v, start: t.toks[i].line, end: t.toks[end].line, body: t.toks.slice(i, end + 1).map((x) => `${x.k === 'str' ? 's' : x.k[0]}${x.v}`).join('\u0001') });
  }
  return out;
}

/** Names a piece of code calls: name( and obj.name( (method calls). */
function callsIn(snippet, file) {
  const fam = structural.family(file);
  if (!fam) return new Set();
  const toks = structural.tokenize(snippet.join('\n'), fam);
  const out = new Set();
  for (let i = 0; i + 1 < toks.length; i++) {
    const x = toks[i];
    if ((x.k === 'id' || x.k === 'prop') && toks[i + 1].k === 'op' && toks[i + 1].v === '(') out.add(x.v);
  }
  return out;
}

module.exports = { findSymbol, listSymbols, callsIn };
