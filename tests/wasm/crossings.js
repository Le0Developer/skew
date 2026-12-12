const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
class AllocationCell {
  var value int
  var next AllocationCell
  def new(value int, next AllocationCell) { self.value = value
    self.next = next }
}
@export
def objects(count int) int {
  var head AllocationCell
  for i in 0..count { head = AllocationCell.new(i, head) }
  var total = 0
  while head != null { total += head.value
    head = head.next }
  return total
}
@export
def strings(value string, count int) string {
  var result string
  for i in 0..count { result = value.slice(0, 3) + value.slice(3, 6) }
  return result
}
@export
def inspect(value AllocationCell) int { return value.value }
@export
def reentrant(value int) int {
  var cell = AllocationCell.new(value, null)
  dynamic.host.observe(cell)
  return cell.value
}
@export
def escaping(value int) AllocationCell { return AllocationCell.new(value, null) }
@export
def fail { var cell = AllocationCell.new(9, null)
  dynamic.host.fail(cell) }
@export
def allocate(count int) string { return WasmStringMemory.allocate(count) }
@export
def truth(value double) bool { return value as bool }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'crossings.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let calls = 0, instance, observed;
  const failure = new Error('host failure');
  const scope = vm.createContext({host: {
    observe(value) { observed = scope.inspect(value); },
    fail(value) { assert.strictEqual(scope.inspect(value), 9); throw failure; },
  }, WebAssembly: {
    Module: WebAssembly.Module,
    Instance: function(module, imports) {
      for (const [name, callback] of Object.entries(imports.host)) {
        if (typeof callback === 'function') imports.host[name] = (...args) => { calls++; return callback(...args); };
      }
      return instance = new WebAssembly.Instance(module, imports);
    },
    Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  calls = 0;
  assert.strictEqual(scope.objects(10000), 49995000);
  const objectCalls = calls;
  assert(objectCalls < 100, 'object allocation should refill chunks instead of calling JS per object: ' + objectCalls);
  calls = 0;
  assert.strictEqual(scope.strings('abcdefgh', 2000), 'abcdef');
  const stringCalls = calls;
  assert(stringCalls < (flags.obfuscate ? 200 : 100), 'temporary string allocation should be batched: ' + stringCalls);
  calls = 0;
  for (const value of [0, -0, NaN, 1, -1, Infinity, -Infinity, Number.MIN_VALUE]) {
    assert.strictEqual(scope.truth(value), !!value);
  }
  assert.strictEqual(calls, 0, 'numeric truth conversion stays in WASM');
  assert.strictEqual(scope.allocate(0), '');
  assert.strictEqual(scope.allocate(100000), '\0'.repeat(100000));
  for (const count of [-1, 1073741817]) assert.throws(() => scope.allocate(count), error => error.name === 'RangeError');
  assert.strictEqual(scope.reentrant(37), 37);
  assert.strictEqual(observed, 37);
  const retained = scope.escaping(123);
  assert.strictEqual(retained.value, 123);
  assert.throws(() => scope.fail(), error => error === failure);
  assert.strictEqual(scope.objects(5000), 12497500);
  const capacity = instance.exports.memory.buffer.byteLength;
  for (let i = 0; i < 10; i++) assert.strictEqual(scope.objects(5000), 12497500);
  assert.strictEqual(instance.exports.memory.buffer.byteLength, capacity, 'allocation logs and unused tails must be reclaimed');
  assert.strictEqual(retained.value, 123);
  instance.exports.memory.grow(1);
  assert.strictEqual(scope.reentrant(41), 41);
  assert.strictEqual(observed, 41);
  console.log(JSON.stringify(flags), 'crossings:', {objects: objectCalls, strings: stringCalls});
}
