const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {closureParameters} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
  class Cell { var value int }
  var cell = Cell.new(7)
  var items = [3, 5]
  @export
  def advance int { cell.value++
    items[0] = cell.value
    return items[0] + items[1] }
  @export
  def foreign(xs List<int>) int { return xs[0] }
`;
function emit(contents, options = {}) {
  const r = api.compile({inputs: [{name: 'delayed-integrity.sk', contents}], target: 'js', jsIntegrityTags: true, jsMangle: false, ...options});
  assert.strictEqual(r.log.text, '');
  return r.outputs[0].contents;
}
const code = emit(source);
const guard = closureParameters(code)[1];
const instrumented = code.replace('})(this,', `
  exports.inspect = () => [cell, items];
  exports.replace = ($cell, $items) => { cell = $cell; items = $items; };
  exports.check = ${guard};
})(this,`);
for (const replacement of [
  (cell, items) => [{...cell}, items],
  (cell, items) => [Object.create(Object.getPrototypeOf(cell), Object.getOwnPropertyDescriptors(cell)), items],
  (cell, items) => [cell, [...items]],
]) {
  const ctx = {};
  vm.runInNewContext(instrumented, ctx);
  const originals = ctx.inspect();
  const changed = replacement(...originals);
  ctx.replace(...changed);
  const forged = changed[0] !== originals[0] ? changed[0] : changed[1];
  // Detection itself returns normally and initially preserves the receiver.
  assert.strictEqual(ctx.check(forged), forged);
  assert.doesNotThrow(() => ctx.advance());
  let failure;
  for (let i = 0; i < 128; i++) {
    try { ctx.advance(); } catch (e) { failure = e; break; }
  }
  assert(failure, 'latched corruption never affected a protected operation');
  assert(/^(TypeError|Error)$/.test(failure.name), failure.stack);
  assert(!/Invalid internal object|integrity/i.test(failure.message));
  ctx.replace(...originals);
  for (let i = 0; i < 128; i++) assert.doesNotThrow(() => ctx.check(originals[0]));
  assert.strictEqual(ctx.check(originals[0]), undefined);
  assert.throws(() => ctx.advance(), e => e.name === 'TypeError');
  // The guard itself still has no explicit error path after exhaustion.
  assert.doesNotThrow(() => ctx.check(originals[0]));
  const external = Object.freeze([19]);
  assert.strictEqual(ctx.foreign(external), 19);
  assert.deepStrictEqual(Object.getOwnPropertySymbols(external), []);
}
assert(!code.includes('Invalid internal object'));

// Text-only objects must also degrade; there need not be a numeric field.
{
  const text = emit(`class Text { var value string }
    var text = Text.new("original")
    @export
    def read string { return text.value }`);
  const ctx = {};
  vm.runInNewContext(text.replace('})(this,', `
    exports.copy = () => { text = Object.create(Object.getPrototypeOf(text), Object.getOwnPropertyDescriptors(text)); };
  })(this,`), ctx);
  ctx.copy();
  assert.strictEqual(ctx.read(), 'original');
  let garbage = false, failed = false;
  for (let i = 0; i < 128; i++) {
    try { garbage = ctx.read() === undefined || garbage; }
    catch (e) { assert.strictEqual(e.name, 'TypeError'); failed = true; break; }
  }
  assert(garbage && failed);
}

// Failed registration and hostile tag traps cannot throw at the detection site.
for (const value of [Object.freeze({}), new Proxy({}, {defineProperty() { throw Error('tag trap'); }})]) {
  const ctx = {};
  vm.runInNewContext(instrumented, ctx);
  assert.doesNotThrow(() => ctx.check(value, 1));
}
console.log('Delayed integrity poisoning regressions passed');
