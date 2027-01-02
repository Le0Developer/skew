const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {identifier} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
  @import
  def offset(n int) int
  @neverinline
  def step(n int) int { return n + 1 }
  @neverinline
  def back(n int) int { return n - 1 }
  @export
  def snapshot(a int, b int) int { return a + b + a }
  @export
  def run(n int) string {
    var result = 0
    while n > 0 { result += step(n)
      n-- }
    return "result:" + (offset(result) + back(3)).toString
  }
`;
function emit(options, contents = source) {
  const r = api.compile({inputs: [{name: 'names.sk', contents}], target: 'js', ...options});
  assert.strictEqual(r.log.text, '');
  return r.outputs[0].contents;
}
const oldNames = /\$(?:m|s|h|c|d|f|t|p|u|i|now|err|b|bind|z|mul|a\d+|v\d+)(?:j)?\b/;
const guardLocals = new Set(), readerLocals = new Set(), arithmeticLocals = new Set();
for (let repeat = 0; repeat < 2; repeat++) for (const jsMangle of [false, true]) for (const jsMinify of [false, true]) {
  const code = emit({obfuscate: true, jsMangle, jsMinify});
  assert.doesNotMatch(code, oldNames);
  const guard = code.match(new RegExp('Symbol\\(\\),(' + identifier + ')=new WeakMap'));
  const reader = code.match(new RegExp('function\\s+' + identifier + '\\((' + identifier + '),' + identifier + '\\)\\{var ' + identifier + '=\\1\\.length,'));
  const arithmetic = code.match(new RegExp("typeof (" + identifier + ")!='number'\\|\\|typeof (" + identifier + ")!='number'"));
  assert(guard && reader && arithmetic, code);
  guardLocals.add(guard[1]);
  readerLocals.add(reader[1]);
  arithmeticLocals.add(arithmetic[1] + ',' + arithmetic[2]);
  const ctx = {offset: n => n + 4};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(3), 'result:15');
  assert.strictEqual(ctx.run(0), 'result:6');
}
assert(guardLocals.size > 1, 'guard factory locals stayed fixed');
assert(readerLocals.size > 1, 'reader parameters stayed fixed');
assert(arithmeticLocals.size > 1, 'arithmetic parameters stayed fixed');
// Names assigned to state temporaries must not be a stable role signature.
const names = new Set();
for (let i = 0; i < 5; i++) {
  const code = emit({jsFlattenControlFlow: true});
  const state = code.match(/switch\(([A-Za-z_$][\w$]*)\^([A-Za-z_$][\w$]*)\)/);
  assert(state, code);
  names.add(state[1] + ',' + state[2]);
}
assert(names.size > 1);
// A source local must never shadow an injected closure helper, including when
// ordinary source mangling is explicitly off.
const locals = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const collision = `@export\ndef collide(${locals.map(n => n + ' int').join(', ')}) int {
 var total = 0
 for iteration in 0..3 { total += ${locals.join(' + ')} }
 return total
}`;
for (const jsMangle of [false, true]) {
  const code = emit({obfuscate: true, jsMangle}, collision);
  const ctx = {};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.collide(...locals.map((_, i) => i + 1)), 4134);
}

// Bare dynamic host references have no Symbol node, but still reserve names.
for (let i = 0; i < 12; i++) {
  const code = emit({obfuscate: true, jsMangle: false}, `
    @export
    def host(n int) int { return (dynamic.a(n) as int) + (dynamic.b as int) }
  `);
  const ctx = {a: n => n * 2, b: 5};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.host(3), 11);
}


// Release defaults must not override an explicit request to retain source names.
{
  const code = emit({release: true, jsMangle: false}, '@export\ndef readable(original int) int { return original + 7 }');
  assert.match(code, /function\(original\)/);
}

console.log('Obfuscation temporary naming regressions passed');
