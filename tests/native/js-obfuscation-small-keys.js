const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function emit(contents, options) {
  const r = api.compile({target: 'js', inputs: [{name: 'small-keys.sk', contents}], ...options});
  assert.strictEqual(r.log.text, '');
  return r.outputs[0].contents;
}
const small = `@export
  def run(n int) int { var sum = 0
    while n > 0 { sum += n
      n-- }
    return sum }
`;
for (let build = 0; build < 8; build++) {
  const code = emit(small, {jsFlattenControlFlow: true, jsInjectDeadCode: true});
  const labels = [...code.matchAll(/case (\d+):/g)].map(m => +m[1]);
  assert(labels.length > 3);
  assert(labels.every(n => n > 0 && n < 256), 'small dispatcher has oversized state labels');
  assert.strictEqual(new Set(labels).size, labels.length);
  const ctx = {};
  vm.runInNewContext(code, ctx, {timeout: 2000});
  assert.strictEqual(ctx.run(5), 15);
  assert.strictEqual(ctx.run(0), 0);
}
const compact = emit(`
  @neverinline
  def step(n int) int { return n + 1 }
  @export
  def run(n int) int { return step(n) + step(n) }
`, {jsFlattenControlFlow: true, jsObfuscateCalls: true,
  jsInjectDeadCode: true, jsStatefulValues: true, jsObfuscateExpressions: true,
  jsIntegrityTags: true});
assert.doesNotMatch(compact, /\b\d{5,}\b/, 'small program contains oversized generated keys');
const compactContext = {};
vm.runInNewContext(compact, compactContext, {timeout: 2000});
assert.strictEqual(compactContext.run(4), 10);
// The state domain grows with dispatcher size instead of exhausting a
// fixed 8-bit space and retrying collisions forever.
let large = '@export\ndef run(n int) int { var sum = 0\n';
for (let i = 0; i < 300; i++) large += `if n > ${i} { sum += 1 }\n`;
large += 'return sum }';
const code = emit(large, {jsFlattenControlFlow: true, jsInjectDeadCode: true});
const labels = [...code.matchAll(/case (\d+):/g)].map(m => +m[1]);
assert(labels.length > 256);
assert.strictEqual(new Set(labels).size, labels.length);
let limit = 256;
while (limit / 4 < labels.length) limit *= 2;
assert(labels.every(n => n > 0 && n < limit));
const ctx = {};
vm.runInNewContext(code, ctx, {timeout: 2000});
assert.strictEqual(ctx.run(150), 150);
assert.strictEqual(ctx.run(500), 300);
console.log('Compact obfuscation key regressions passed');
