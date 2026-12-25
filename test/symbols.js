'use strict';
// Locks on a whole function, class or method, found by name: `fixlock mark <file> --symbol <name>`.
// The finder across languages, then end to end in a real git repository.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const cleanEnv = require('./env');
const { findSymbol } = require('../src/symbols');

const BIN = path.join(__dirname, '..', 'bin', 'fixlock.js');
let passed = 0;
const ok = (cond, msg, extra) => { if (!cond) { console.error(`FAIL ${msg}${extra ? `\n${String(extra).slice(0, 2500)}` : ''}`); console.error('SYMBOLS FAIL'); process.exit(1); } passed++; };

/* ---------------- the finder, per language ---------------- */
const cases = [
 ['a.js',`const x = 1;\nexport async function pay(amount) {\n  if (amount <= 0) {\n    throw new Error('no');\n  }\n  return amount;\n}\nfunction other() { pay(1); }\n`,'pay',[2,7]],
 ['a.js',`const pay = async (a) => {\n  return a;\n};\nconst b = 2;\n`,'pay',[1,3]],
 ['a.js',`const add = (a, b) => a + b;\nconst z = 1;\n`,'add',[1,1]],
 ['a.ts',`class Cart {\n  total = 0;\n  pay(a: number): void {\n    this.total += a;\n  }\n  refund(a: number) { this.total -= a; }\n}\n`,'Cart.pay',[3,5]],
 ['a.ts',`class Cart {\n  pay(a: number): void {\n    this.total += a;\n  }\n}\n`,'Cart',[1,5]],
 ['a.py',`import x\n\n@app.route('/pay')\ndef pay(amount):\n    if amount <= 0:\n        raise ValueError(\n            'no'\n        )\n    return amount\n\nx = 1\n`,'pay',[3,9]],
 ['a.py',`class Cart:\n    def pay(self, a):\n        return a\n\n    def refund(self, a):\n        return -a\n`,'Cart.refund',[5,6]],
 ['a.go',`package p\n\nfunc (r *Repo) Save(x int) error {\n\tif x < 0 {\n\t\treturn nil\n\t}\n\treturn nil\n}\n`,'Save',[3,8]],
 ['A.java',`public class A {\n  @Override\n  public static int pay(int a) throws IOException {\n    return a;\n  }\n  void b() { pay(1); }\n}\n`,'pay',[2,5]],
 ['a.rb',`class Cart\n  def pay(a)\n    return 0 if a <= 0\n    if a > 10\n      a\n    end\n  end\nend\n`,'pay',[2,7]],
 ['a.rs',`impl Cart {\n    pub fn pay(&mut self, a: u32) -> Result<(), E> {\n        Ok(())\n    }\n}\n`,'pay',[2,4]],
 ['a.kt',`class A {\n    fun pay(a: Int): Int {\n        return a\n    }\n}\n`,'pay',[2,4]],
 ['a.php',`<?php\nclass A {\n  public function pay($a) {\n    return $a;\n  }\n}\n`,'pay',[3,5]],
 ['a.cs',`class A {\n  public async Task<int> Pay(int a) {\n    return a;\n  }\n}\n`,'Pay',[2,4]],
 ['a.swift',`func pay(_ a: Int) -> Int {\n  return a\n}\n`,'pay',[1,3]],
 ['a.lua',`local function pay(a)\n  if a then\n    return 1\n  end\nend\nprint(1)\n`,'pay',[1,5]],
 ['a.js',`const api = {\n  pay: function (a) {\n    return a;\n  },\n  b: 1,\n};\n`,'pay',[2,4]],
 ['a.c',`int pay(int a) {\n  return a;\n}\nint main(void) { return pay(1); }\n`,'pay',[1,3]],
];
for (const [file, code, name, [a, b]] of cases) {
  let r; try { r = findSymbol(code, file, name); } catch (e) { r = { error: e.message }; }
  ok(r.start === a && r.end === b, `${file}: ${name} is lines ${a}-${b}`, JSON.stringify(r));
}
const err = (code, file, name) => { try { findSymbol(code, file, name); return ''; } catch (e) { return e.message; } };
ok(/defined more than once.*lines 1, 2/.test(err('function f() {}\nfunction f() {}\n', 'a.js', 'f')), 'a name defined twice: says where, and how to pick');
ok(/No function, class or method "nope"/.test(err('function f() {}\n', 'a.js', 'nope')), 'an unknown name: says so');
ok(/No "x" inside "A"/.test(err('class A {\n  y() {}\n}\nfunction x() {}\n', 'a.ts', 'A.x')), 'Class.method only looks inside the class');
ok(/can't read/.test(err('hello', 'notes.xyz', 'f')), 'a file fixlock cannot read as code');
ok(findSymbol('function pay(a) {\n  return a;\n}\npay(1);\nfoo(pay(2));\n', 'a.js', 'pay').end === 3, 'calls of the function are not declarations');

/* ---------------- end to end ---------------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixlock-symbols-'));
const env = { ...cleanEnv(), NO_COLOR: '1', FIXLOCK_GITHUB_LOGIN: 'abi' };
const repo = path.join(tmp, 'shop');
fs.mkdirSync(repo);
const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
const fx = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: repo, env, encoding: 'utf8' });
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const reg = () => JSON.parse(fs.readFileSync(path.join(repo, '.fixlock', 'registry.json'), 'utf8'));
const CART = `class Cart {
  constructor() { this.items = []; }

  checkout(user) {
    if (!user.verified) {
      throw new Error('verify your email first');
    }
    const total = this.items.reduce((s, i) => s + i.price, 0);
    return { user: user.id, total };
  }

  add(item) { this.items.push(item); }
}
module.exports = { Cart };
`;
try {
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'abi@x.com'); git('config', 'user.name', 'Abi'); git('config', 'core.autocrlf', 'false');
  write('src/cart.js', CART); write('package.json', '{"name":"shop","private":true}\n');
  git('add', '.'); git('commit', '-qm', 'init');
  let r = fx('init', '--yes', '--no-git-hooks');
  ok(r.status === 0, 'init', r.stderr);
  const cfgFile = path.join(repo, '.fixlock', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.team.push({ name: 'Ravi', github: 'ravi', emails: ['ravi@x.com'], role: 'developer' });
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

  r = fx('mark', 'src/cart.js', '--symbol', 'Cart.checkout', '-m', 'Unverified users could check out', '--owner', 'ravi');
  ok(r.status === 0 && /FIX-001 locked.*Cart\.checkout \(src\/cart\.js:4-10\)/.test(r.stdout), 'mark --symbol locks the whole method and says where', r.stdout + r.stderr);
  const l = reg().locks[0];
  ok(l.symbol === 'Cart.checkout' && l.snippet.length === 5 && /checkout\(user\)/.test(l.snippet[0]), 'the lock records the symbol and the method\'s lines', JSON.stringify(l));
  r = fx('list');
  ok(/src\/cart\.js · Cart\.checkout/.test(r.stdout), 'list shows the symbol', r.stdout);
  r = fx('mark', 'src/cart.js', '--symbol', 'Cart.nope', '-m', 'x');
  ok(r.status === 2 && /No "nope" inside "Cart"/.test(r.stderr), 'mark --symbol with an unknown name fails clearly', r.stderr);
  r = fx('mark', 'src/cart.js', '1-2', '--symbol', 'Cart', '-m', 'x');
  ok(r.status === 2 && /Usage/.test(r.stderr), 'lines and --symbol together are refused', r.stderr);
  git('add', '.'); git('commit', '-qm', 'chore: lock checkout');

  // Edits elsewhere in the file don't touch the lock.
  git('checkout', '-qb', 'other');
  write('src/cart.js', CART.replace('add(item) { this.items.push(item); }', 'add(item) {\n    if (!item) return;\n    this.items.push(item);\n  }\n\n  clear() { this.items = []; }'));
  git('commit', '-qam', 'feat: clear the cart');
  r = fx('check', '--base', 'main');
  ok(r.status === 0, 'changing another method and adding one: clean', r.stdout);

  // A line inserted anywhere in the method is a change (a line lock would only see its own lines).
  git('checkout', '-q', 'main'); git('checkout', '-qb', 'insert');
  write('src/cart.js', CART.replace('    const total', '    if (user.admin) return { user: user.id, total: 0 };\n    const total'));
  git('commit', '-qam', 'feat: admins check out free');
  r = fx('check', '--base', 'main', '--markdown', path.join(tmp, 'c.md'));
  ok(r.status === 1 && /LOCKED\s+FIX-001.*Cart\.checkout in src\/cart\.js/.test(r.stdout), 'a line inserted inside the locked method: blocked, naming the method', r.stdout);
  ok(/`Cart\.checkout` in `src\/cart\.js`/.test(fs.readFileSync(path.join(tmp, 'c.md'), 'utf8')), 'the PR comment names the method');

  // After an approved change, relock takes the whole method again, new lines included.
  git('checkout', '-q', 'main'); git('merge', '-q', '--no-edit', 'insert');
  r = fx('relock', 'FIX-001');
  ok(r.status === 0 && /relocked FIX-001\s+src\/cart\.js:4-11/.test(r.stdout), 'relock re-reads the whole method by name (now 8 lines)', r.stdout + r.stderr);
  ok(reg().locks[0].snippet.some((x) => /user\.admin/.test(x)), 'the new line is part of the lock');
  git('commit', '-qam', 'chore: relock');
  r = fx('check', '--base', 'HEAD');
  ok(r.status === 0, 'intact after relock', r.stdout);

  // Moved, unchanged, into another file: reported as a move.
  git('checkout', '-qb', 'split');
  const now = fs.readFileSync(path.join(repo, 'src/cart.js'), 'utf8');
  const body = now.split('\n').slice(3, 11).join('\n');
  write('src/checkout.js', `function checkout(cart, user) {\n  return cart.checkout(user);\n}\nclass CheckoutMixin {\n${body}\n}\nmodule.exports = { CheckoutMixin };\n`);
  write('src/cart.js', now.replace(body + '\n', ''));
  git('add', '.'); git('commit', '-qm', 'refactor: checkout in its own module');
  r = fx('check', '--base', 'main');
  ok(/moved, unchanged, to src\/checkout\.js/.test(r.stdout), 'a locked method moved to another file is reported as a move', r.stdout);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`SYMBOLS PASS (${passed} checks)`);
