const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
def read(object dynamic) List<dynamic> {
  return [object.isSecureContext, object.crypto, object.getRandomValues, object.WebAssembly, object.Worker]
}
@export
def keyed(object dynamic, name string) dynamic { return object[name] }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'properties.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let imports;
  const scope = vm.createContext({WebAssembly: {
    Module: function(bytes) { const module = new WebAssembly.Module(bytes); imports = WebAssembly.Module.imports(module); return module; },
    Instance: WebAssembly.Instance,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  assert.strictEqual(imports.length, 2, 'one property-get import and one array-packing import');
  const names = ['isSecureContext', 'crypto', 'getRandomValues', 'WebAssembly', 'Worker'];
  const values = [true, {}, function() {}, {}, undefined], reads = [];
  const object = {};
  for (let i = 0; i < names.length; i++) Object.defineProperty(object, names[i], {get() {
    assert.strictEqual(this, object);
    reads.push(names[i]);
    return values[i];
  }});
  assert.deepStrictEqual(Array.from(scope.read(object)), values);
  assert.deepStrictEqual(reads.splice(0), names);
  // Allocated key buffers are reclaimed and reused: only literals may be cached.
  for (let i = 0; i < 30; i++) assert.strictEqual(scope.keyed(object, names[i % names.length]), values[i % values.length]);
  const failure = new Error('getter failure');
  assert.throws(() => scope.keyed({get fail() { throw failure; }}, 'fail'), value => value === failure);
  assert.strictEqual(scope.keyed(object, 'absent'), undefined);
  assert.strictEqual(scope.keyed({'😀': 42}, '😀'), 42);
  console.log(JSON.stringify(flags) + ' shared property-get tests passed');
}
