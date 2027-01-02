const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function emit(contents, options) {
  const r = api.compile({inputs: [{name: 'shared-flow.sk', contents}], target: 'js', jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  return r.outputs[0].contents;
}
const shared = `
  @import
  def event(n int) int
  const first = (x int) int => { var a = event(x + 101)
    if x < 0 { return a - 3 }
    return a + 7 }
  @neverinline
  def second(y int) int { var b = event(y + 202)
    while y > 0 { b += y
      y-- }
    return b }
  @export
  def run(n int) int { return first(n) + second(n) }
  @export
  def callback fn(int) int { return first }
`;
for (const options of [{}, {release: true}, {jsStatefulValues: true}, {obfuscate: true}]) {
  const code = emit(shared, {jsObfuscateCalls: true, ...options});
  // Multiplexing alone must interleave basic blocks in a common dispatcher.
  assert.match(code, /switch\(/);
  const bindings = [...code.matchAll(/var ([\w$]+)=[\w$]+\[0\];/g)].map(m => m[1]);
  assert(bindings.length >= 2, code);
  assert.strictEqual(new Set(bindings).size, 1, 'member arguments did not share a register');
  const actual = [], expected = [];
  const ctx = {event(n) { actual.push(n); return n; }};
  const baseline = {event(n) { expected.push(n); return n; }};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  vm.runInNewContext(emit(shared, {}), baseline);
  for (const n of [-3, 0, 1, 5]) assert.strictEqual(ctx.run(n), baseline.run(n));
  assert.strictEqual(ctx.callback(), ctx.callback());
  assert.strictEqual(ctx.callback().length, 1);
  assert.strictEqual(ctx.callback()(4), baseline.callback()(4));
  assert.deepStrictEqual(actual, expected);
}

const sampled = `
  @import
  def event(n int) int
  @export
  def run(n int) int {
    var a = event(n + 11)
    var b = event(a + 22)
    var c = event(b + 33)
    var d = event(c + 44)
    return d
  }
`;
for (const options of [{}, {jsFlattenControlFlow: true}, {jsStatefulValues: true}, {obfuscate: true}]) {
  const code = emit(sampled, {jsInjectDeadCode: true, ...options});
  assert.doesNotMatch(code, /\*\([\w$]+\+1\)\)&1/);
  assert((code.match(/if\(/g) || []).length >= 2, 'only a single decoy guard was emitted');
  if (!options.obfuscate) assert((code.match(/event\(/g) || []).length > 4, 'decoys did not use real statements');
  const events = [];
  const ctx = {event(n) { events.push(n); return n; }};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(3), 113);
  assert.deepStrictEqual(events, [14, 36, 69, 113]);
}

// Shapes must vary after stripping random identifiers and constants.
const guards = new Set();
for (let build = 0; build < 20; build++) {
  const code = emit(sampled, {jsInjectDeadCode: true});
  for (const match of code.matchAll(/;if\(([^\n]+)\)\{/g)) {
    guards.add(match[1].replace(/[A-Za-z_$][\w$]*/g, 'V').replace(/\d+/g, 'N'));
  }
}
assert(guards.size >= 4, 'guard variation only renamed identifiers/constants');

// Opaque witnesses must not coerce arguments that live code never touches.
{
  const code = emit('@export\ndef constant(unused int) int { return 7 }', {jsInjectDeadCode: true});
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.constant({valueOf() { throw Error('unused input coerced'); }}), 7);
}
console.log('Shared multiplex flow and sampled decoy regressions passed');
