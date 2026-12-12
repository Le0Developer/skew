const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
var hidden int = 7
var retained EncodingCell
@export
var publicValue int = 9
@export
class EncodingCell {
  var integer int
  var decimal double
  def new(value int) { integer = value
    decimal = 1.5 }
}
@neverinline
def internal(value int) int { return value + hidden }
@export
def work(value int) int {
  var total = 0
  for i in 0..value { total += internal(i) }
  return total
}
@export
def remember(value EncodingCell) { retained = value }
@export
def recall EncodingCell { return retained }
@export
def text string { return "static string address" }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'encoding.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let binary, module, instance, views = 0;
  const scope = vm.createContext({DataView: function(buffer) { views++; return new DataView(buffer); }, WebAssembly: {
    Module: function(bytes) { binary = Buffer.from(bytes); return module = new WebAssembly.Module(bytes); },
    Instance: function(module, imports) { return instance = new WebAssembly.Instance(module, imports); },
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  let offset = 8;
  const signatures = [];
  function leb() { let value = 0, shift = 0, byte; do { byte = binary[offset++]; value |= (byte & 127) << shift; shift += 7; } while (byte & 128); return value; }
  while (offset < binary.length) {
    const id = binary[offset++], size = leb(), end = offset + size;
    if (id === 1) {
      for (let count = leb(); count > 0; count--) {
        assert.strictEqual(binary[offset++], 0x60);
        const parameters = Array.from({length: leb()}, () => binary[offset++]);
        const results = Array.from({length: leb()}, () => binary[offset++]);
        signatures.push(JSON.stringify([parameters, results]));
      }
    }
    offset = end;
  }
  assert.strictEqual(signatures.length, new Set(signatures).size);
  const exports = WebAssembly.Module.exports(module);
  assert.strictEqual(exports.filter(e => e.kind === 'global' && /^g\d+$/.test(e.name)).length, 2);
  assert.strictEqual(scope.work(5), 45);
  assert.strictEqual(scope.publicValue, 9);
  scope.publicValue = 13;
  assert.strictEqual(scope.publicValue, 13);
  assert.strictEqual(scope.text(), 'static string address');
  const object = new scope.EncodingCell(21);
  scope.remember(object);
  assert.strictEqual(scope.recall(), object);
  const initialViews = views;
  for (let i = 0; i < 10; i++) {
    object.integer = i;
    object.decimal = i + 0.5;
    assert.strictEqual(object.integer, i);
    assert.strictEqual(object.decimal, i + 0.5);
  }
  assert.strictEqual(views, initialViews);
  for (const pages of [0, 1]) {
    instance.exports.memory.grow(pages);
    assert.strictEqual(object.integer, 9);
    assert.strictEqual(object.decimal, 9.5);
  }
  assert.strictEqual(views, initialViews + 2);
  assert.strictEqual(scope.recall(), object);
  console.log(JSON.stringify(flags), 'encoding and cached memory tests passed');
}
