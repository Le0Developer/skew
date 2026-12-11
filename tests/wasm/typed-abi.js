const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function compile(source, flags) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'typed.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let binary, instance;
  const scope = vm.createContext({WebAssembly: {
    Module: function(bytes) { binary = Buffer.from(bytes); return new WebAssembly.Module(bytes); },
    Instance: function(module, imports) { return instance = new WebAssembly.Instance(module, imports); },
    Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  return {scope, binary, instance};
}
// Read real instructions, skipping immediates so literal bytes cannot be
// mistaken for opcodes. Also inspect every generated function signature.
function inspect(binary) {
  let offset = 8;
  function leb() { let value = 0, shift = 0, byte; do { byte = binary[offset++]; value |= (byte & 127) << shift; shift += 7; } while (byte & 128); return value; }
  const signatures = [], locals = [], instructions = [];
  while (offset < binary.length) {
    const id = binary[offset++], size = leb(), end = offset + size;
    if (id === 1) {
      for (let count = leb(); count > 0; count--) {
        assert.strictEqual(binary[offset++], 0x60);
        const parameters = Array.from({length: leb()}, () => binary[offset++]);
        const results = Array.from({length: leb()}, () => binary[offset++]);
        signatures.push({parameters, results});
      }
    } else if (id === 10) {
      for (let count = leb(); count > 0; count--) {
        const bodySize = leb(), bodyEnd = offset + bodySize;
        for (let groups = leb(); groups > 0; groups--) { const count = leb(), type = binary[offset++]; locals.push(...Array(count).fill(type)); }
        while (offset < bodyEnd) {
          const opcode = binary[offset++]; instructions.push(opcode);
          if ([2, 3, 4, 6].includes(opcode)) offset++;
          else if ([7, 9, 12, 13, 16, 32, 33, 34, 35, 36, 65].includes(opcode)) leb();
          else if ([17, 40, 43, 54, 57].includes(opcode)) { leb(); leb(); }
          else if (opcode === 68) offset += 8;
        }
        assert.strictEqual(offset, bodyEnd);
      }
    }
    offset = end;
  }
  return {signatures, locals, instructions};
}
const integerSource = `
@export
class Node {
  var value int
  var next Node
  def new(value int, next Node) { self.value = value
    self.next = next }
  def total int { return next == null ? value : value + next.total }
}
@export
def sum(n int) int {
  var node Node
  for i in 0..n { node = Node.new(i, node) }
  return node.total
}
`;
const mixedSource = `
type Decimal : double {}
var saved double
@export
class Mixed {
  var integer int
  var decimal double
  var enabled bool
  var child Mixed
  def new(integer int, decimal double) { self.integer = integer
    self.decimal = decimal
    enabled = true }
  def calculate(value double) double { return decimal + value }
  def combine(index int, value double, flag bool) double { return flag ? decimal + value + index : value }
}
@export
class Derived : Mixed {
  def new { super(123456789, 1.25) }
  over calculate(value double) double { return super(value) * 2.0 }
  over combine(index int, value double, flag bool) double { return super(index, value, flag) * 2.0 }
}
@export
def wrapped(value Decimal) Decimal { return value }
@export
def promote(value int) double { return value }
@export
def narrow(value double) int { return value as int }
@export
def viaBase(value Mixed, amount double) double { return value.calculate(amount) }
@export
def viaMixed(value Mixed, index int, amount double, flag bool) double { return value.combine(index, amount, flag) }
@export
def callback(value double, f fn(double) double) double { return f(value) }
@export
def finallyValue(value double) double {
  try { saved = value
    return saved + 0.5 }
  finally { saved = saved + 1.0 }
  return 0.0
}
@export
def literals List<double> { return [0.0, -0.0, 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, 1.0000000000000002, 1.0 / 0.0, 0.0 / 0.0] }
@export
def readSaved double { return saved }
@export
def truth(value double) bool { return !!(value as dynamic) as bool }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const integer = compile(integerSource, flags), types = inspect(integer.binary);
  assert.strictEqual(integer.scope.sum(10), 45);
  assert(types.signatures.every(s => [...s.parameters, ...s.results].every(type => type === 127)));
  assert(types.locals.every(type => type === 127));
  assert(!types.instructions.includes(171), 'integer heap access must not truncate an f64 pointer');
  assert(!types.instructions.includes(183), 'integer operations must not convert results back to f64');
  assert(types.instructions.includes(40) && types.instructions.includes(54), 'integer fields use i32 loads and stores');
  const mixed = compile(mixedSource, flags), api = mixed.scope;
  const object = new api.Derived();
  assert.strictEqual(object.integer, 123456789);
  assert.strictEqual(object.decimal, 1.25);
  assert.strictEqual(object.enabled, true);
  object.child = object;
  assert.strictEqual(object.child, object);
  assert.strictEqual(api.viaBase(object, 0.75), 4);
  assert.strictEqual(api.viaMixed(object, 3, 0.75, true), 10);
  assert.strictEqual(api.viaMixed(object, 3, 0.75, false), 1.5);
  assert.strictEqual(api.promote(-2147483648), -2147483648);
  assert.strictEqual(api.wrapped(1.25), 1.25);
  for (const value of [NaN, Infinity, -Infinity, 4294967297, -4294967297, 3.75, -3.75]) assert.strictEqual(api.narrow(value), value | 0);
  assert.strictEqual(api.callback(1.25, value => value + 0.5), 1.75);
  assert.strictEqual(api.finallyValue(2.25), 2.75);
  assert.strictEqual(api.readSaved(), 3.25);
  const expected = [0, -0, Number.MIN_VALUE, 2.2250738585072014e-308, Number.MAX_VALUE, 1.0000000000000002, Infinity, NaN];
  const literalValues = Array.from(api.literals());
  assert(literalValues.every((value, i) => Object.is(value, expected[i])), 'native f64 constants retain IEEE-754 values');
  assert.strictEqual(api.truth(NaN), false);
  assert.strictEqual(api.truth(0), false);
  assert.strictEqual(api.truth(0.25), true);
  const view = new DataView(mixed.instance.exports.memory.buffer);
  let found = false;
  for (let i = 8; i + 24 <= view.byteLength; i += 4) {
    if (view.getInt32(i, true) === 123456789 && view.getFloat64(i + 8, true) === 1.25 && view.getInt32(i + 16, true) === 1) found = true;
  }
  assert(found, 'mixed fields use native widths and alignment');
  const mixedTypes = inspect(mixed.binary);
  assert(mixedTypes.signatures.some(s => s.parameters.includes(124) && s.results.includes(124)));
  assert(mixedTypes.instructions.includes(43) && mixedTypes.instructions.includes(57));
  console.log(JSON.stringify(flags) + ' typed ABI tests passed');
}
