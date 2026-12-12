const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
def asInt(value double) int { return value as int }
@export
def asBool(value double) bool { return value as bool }
@export
def absInt(value int) int { return Math.abs(value) }
@export
def absDouble(value double) double { return Math.abs(value) }
@export
def minInt(a int, b int, c int, d int) int { return Math.min(a, b, c, d) }
@export
def maxInt(a int, b int, c int) int { return Math.max(a, b, c) }
@export
def minDouble(a double, b double) double { return Math.min(a, b) }
@export
def maxDouble(a double, b double) double { return Math.max(a, b) }
@export
def floor(value double) double { return Math.floor(value) }
@export
def ceil(value double) double { return Math.ceil(value) }
@export
def sqrt(value double) double { return Math.sqrt(value) }
@export
def argumentOrder int {
  return Math.min(dynamic.host.touch(3) as int, dynamic.host.touch(1) as int, dynamic.host.touch(2) as int)
}
`;
const values = [0, -0, NaN, Infinity, -Infinity, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE,
  -1.5, 1.5, 2 ** 31, -(2 ** 31), 2 ** 32 - 0.5, 2 ** 32 + 1, -(2 ** 32 + 1),
  2 ** 52 - 1, 2 ** 53, 2 ** 83 + 2 ** 31, 2 ** 84 - 2 ** 31, 2 ** 84, -(2 ** 84)];
let seed = 0x12345678;
const bits = new DataView(new ArrayBuffer(8));
function randomWord() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; }
for (let i = 0; i < 1000; i++) {
  bits.setUint32(0, randomWord());
  bits.setUint32(4, randomWord());
  values.push(bits.getFloat64(0));
}
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'numeric-crossings.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let calls = 0;
  const order = [];
  const scope = vm.createContext({host: {touch(value) { order.push(value); return value; }}, WebAssembly: {
    Module: WebAssembly.Module,
    Instance: function(module, imports) {
      for (const [name, callback] of Object.entries(imports.host)) {
        if (typeof callback === 'function') imports.host[name] = (...args) => { calls++; return callback(...args); };
      }
      return new WebAssembly.Instance(module, imports);
    },
    Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  calls = 0;
  for (const value of values) {
    assert.strictEqual(scope.asInt(value), value | 0, 'ToInt32: ' + value);
    assert.strictEqual(scope.asBool(value), !!value);
    assert(Object.is(scope.absDouble(value), Math.abs(value)));
    assert(Object.is(scope.floor(value), Math.floor(value)));
    assert(Object.is(scope.ceil(value), Math.ceil(value)));
    assert(Object.is(scope.sqrt(value), Math.sqrt(value)));
    for (const other of [0, -0, NaN, -1.5, Infinity]) {
      assert(Object.is(scope.minDouble(value, other), Math.min(value, other)));
      assert(Object.is(scope.maxDouble(value, other), Math.max(value, other)));
    }
  }
  for (const value of [-2147483648, -9, 0, 9, 2147483647]) {
    assert.strictEqual(scope.absInt(value), Math.abs(value) | 0);
    assert.strictEqual(scope.minInt(value, 9, -9, 3), Math.min(value, 9, -9, 3));
    assert.strictEqual(scope.maxInt(value, 9, -9), Math.max(value, 9, -9));
  }
  assert.strictEqual(calls, 0, 'numeric casts and supported Math operations stay inside WASM');
  assert.strictEqual(scope.argumentOrder(), 1);
  assert.deepStrictEqual(order, [3, 1, 2]);
  console.log(JSON.stringify(flags), 'native numeric operations passed without host calls');
}
