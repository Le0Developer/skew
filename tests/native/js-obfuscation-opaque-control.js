const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function emit(contents, options = {}) {
  const r = api.compile({inputs: [{name: 'opaque-control.sk', contents}], target: 'js', jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  return r.outputs[0].contents;
}
const simple = `
  @import
  def condition(n int) bool
  @export
  def run(n int) int {
    var a = 5
    if condition(n) { a += 7 }
    return a / 2
  }
`;
let sawTrue = false, sawRepair = false, sawCopiedCondition = false;
for (let build = 0; build < 64; build++) {
  const code = emit(simple, {jsInjectDeadCode: true});
  sawTrue ||= code.includes('===');
  sawRepair ||= /if\([A-Za-z_$][\w$]*\)\{/.test(code);
  sawCopiedCondition ||= (code.match(/\bcondition\(/g) || []).length > 1;
  const calls = [];
  const ctx = {condition(n) { calls.push(n); return n > 0; }};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(1), 6);
  assert.strictEqual(ctx.run(0), 2);
  assert.deepStrictEqual(calls, [1, 0], 'a copied condition was evaluated');
}
assert(sawTrue, 'no opaque always-true predicates were emitted');
assert(sawRepair, 'no fake initialization followed by guarded repair was emitted');
assert(sawCopiedCondition, 'no dead short-circuit copies of live conditions were emitted');

const effects = `
  @import
  def condition(n int) bool
  @export
  def choose(flag bool, n int) int {
    var a = 5
    if flag { a += 7 } else { a -= 3 }
    if condition(n) { a += 9 } else { a -= 4 }
    return a
  }
  @export
  def property(obj dynamic) int {
    var a = 5
    if obj.flag { a += 7 }
    obj.value = a
    return obj.value as int
  }
  @export
  def ternary(n int) int { return condition(n) ? n + 3 : n - 2 }
  @export
  def walk(n int) int {
    var sum = 0
    while n > 0 {
      n--
      if n == 2 { continue }
      if n == 6 { break }
      if condition(n) { sum += n }
    }
    return sum
  }
`;
for (const options of [
  {}, {jsMinify: true}, {release: true}, {release: true, jsMangle: true}, {jsStatefulValues: true},
  {jsFlattenControlFlow: true}, {jsObfuscateCalls: true}, {obfuscate: true},
]) {
  for (let build = 0; build < 5; build++) {
    const calls = [], expectedCalls = [];
    const actual = {condition(n) { calls.push(n); return n > 0 && n % 2 !== 0; }};
    const expected = {condition(n) { expectedCalls.push(n); return n > 0 && n % 2 !== 0; }};
    vm.runInNewContext(emit(effects, {...options, jsInjectDeadCode: true}), actual, {timeout: 2000});
    vm.runInNewContext(emit(effects, {release: !!options.release}), expected);
    for (const n of [-3, 0, 1, 5, 10]) {
      for (const flag of [false, true]) assert.strictEqual(actual.choose(flag, n), expected.choose(flag, n));
      assert.strictEqual(actual.ternary(n), expected.ternary(n));
      assert.strictEqual(actual.walk(n), expected.walk(n));
    }
    assert.deepStrictEqual(calls, expectedCalls);
    for (const flag of [false, true, null, {}, '']) {
      const log = [];
      let value = 0;
      const obj = {
        get flag() { log.push('get flag'); return flag; },
        get value() { log.push('get value'); return value; },
        set value(n) { log.push('set value'); value = n; },
      };
      assert.strictEqual(actual.property(obj), flag ? 12 : 5);
      assert.deepStrictEqual(log, ['get flag', 'set value', 'get value']);
    }
    // Imported functions are captured when binding is enabled, so use a fresh realm.
    const failing = {condition() { throw Error('source condition'); }};
    vm.runInNewContext(emit(effects, {...options, jsInjectDeadCode: true}), failing);
    assert.throws(() => failing.choose(true, 1), /source condition/);
  }
}

// Even clock callbacks that reenter an escaping closure cannot observe a
// transient junk write between a literal assignment and its guarded repair.
for (let build = 0; build < 16; build++) {
  const contents = `
    @import
    def register(read fn() int)
    @neverinline
    def readValue(n int, m int) int { return n + m + n }
    @export
    def run(n int, m int) int {
      var a = 5
      register(=> a)
      a = 9
      return a + readValue(n, m) - m
    }
  `;
  let read, checking = false;
  const observed = [];
  const ctx = {
    register(fn) { read = fn; },
    Date: {now() {
      if (read && !checking) {
        checking = true;
        observed.push(read());
        checking = false;
      }
      return 0;
    }},
  };
  vm.runInNewContext(emit(contents, {jsInjectDeadCode: true, jsStatefulValues: true}), ctx);
  assert.strictEqual(ctx.run(0, 3), 9);
  assert.strictEqual(read(), 9);
  assert(observed.length > 0);
  assert(observed.every(n => n === 5 || n === 9), 'a callback observed transient junk: ' + observed);
}
console.log('Opaque control-flow variation regressions passed');
