const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {identifier, escapeRegExp} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
  @export
  def plus(x int, y int) int { return x + y }
  @export
  def minus(x int, y int) int { return x - y }
  @export
  def and(x int, y int) int { return x & y }
  @export
  def or(x int, y int) int { return x | y }
  @export
  def xor(x int, y int) int { return x ^ y }
`;
const values = [-2147483648, -65535, -1, 0, 1, 65536, 2147483647];
const bodies = new Set();
let checks = 0;
for (let build = 0; build < 20; build++) {
  const r = api.compile({inputs: [{name: 'polymorphic.sk', contents: source}], target: 'js', jsObfuscateExpressions: true});
  assert.strictEqual(r.log.text, '');
  const code = r.outputs[0].contents;
  assert.doesNotMatch(code, /function\s+[\w$]+\([^)]*\)\{if\(typeof/);
  const helpers = code.matchAll(/function\s*\(([^,()]+),([^,()]+)\)\s*\{([^{}]*)\}/g);
  for (const helper of helpers) {
    let body = helper[3];
    const names = new Map();
    body = body.replace(/[A-Za-z_$][\w$]*/g, name => {
      if (['var','return','typeof','number'].includes(name)) return name;
      if (!names.has(name)) names.set(name, names.size);
      return '<v'+names.get(name)+'>';
    });
    bodies.add(body);
  }
  const ctx = {};
  vm.runInNewContext(code, ctx);
  for (const x of values) for (const y of values) {
    assert.strictEqual(ctx.plus(x, y), (x + y) | 0);
    assert.strictEqual(ctx.minus(x, y), (x - y) | 0);
    assert.strictEqual(ctx.and(x, y), x & y);
    assert.strictEqual(ctx.or(x, y), x | y);
    assert.strictEqual(ctx.xor(x, y), x ^ y);
    checks += 5;
  }
}
// Renaming parameters alone must not count as expression polymorphism.
assert(bodies.size > 8, 'arithmetic still uses a small fixed set of canonical bodies: ' + bodies.size);
console.log(checks + ' polymorphic arithmetic comparisons passed');
