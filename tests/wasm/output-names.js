const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
class Value { var number int
  def new(number int) { self.number = number } }
@export
def read(value Value) int { return value.number }
@export
def caught(value Value) dynamic {
  try { return value.number }
  catch error dynamic { return error }
  return null
}
`;
for (const flags of [{}, {emitComments: true}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'names.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  const code = result.outputs[0].contents;
  const binary = code.match(/(['"])(AGFzbQE[A-Za-z0-9+/=]*)\1/);
  assert(binary);
  assert(!/skew/i.test(code.replace(binary[2], '')), 'generated JS must not contain compiler branding');
  const bytes = Buffer.from(binary[2], 'base64');
  assert(!/skew/i.test(bytes.toString('latin1')));
  assert(!/skew/i.test(bytes.toString('utf16le')));
  const scope = vm.createContext({});
  vm.runInContext(code, scope);
  assert.strictEqual(scope.read(new scope.Value(17)), 17);
  assert.throws(() => scope.read(null), error => error.name === 'TypeError' && error.message === 'Null object');
  assert.throws(() => scope.read({}), error => error.name === 'TypeError' && error.message === 'Expected a WASM object');
  const error = scope.caught(null);
  assert.strictEqual(error.name, 'TypeError');
  assert.strictEqual(error.message, 'Null object');
  const unsupported = vm.createContext({WebAssembly: {Module: WebAssembly.Module, Instance: WebAssembly.Instance}});
  assert.throws(() => vm.runInContext(code, unsupported), error => !/skew/i.test(error.message) && /exception handling/.test(error.message));
  console.log(JSON.stringify(flags), 'unbranded WASM output tests passed');
}
// Names and strings supplied by the program retain their meaning.
const authored = compiler.compile({target: 'wasm', inputs: [{name: 'authored.sk', contents: '@export\ndef skewValue string { return "Skew data" }'}]});
assert.deepStrictEqual(authored.log.diagnostics.filter(d => d.kind === 'error'), [], authored.log.text);
const scope = vm.createContext({});
vm.runInContext(authored.outputs[0].contents, scope);
assert.strictEqual(scope.skewValue(), 'Skew data');
