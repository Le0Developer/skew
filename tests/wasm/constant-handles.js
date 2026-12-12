const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
def box(value bool) dynamic { return value }
@export
def truth(value dynamic) bool { return value as bool }
@export
def conditional(value dynamic) int { if value { return 1 }
  return 0 }
@export
def missing dynamic { return dynamic.void(0) }
@export
def effect dynamic { return dynamic.void(dynamic.host.effect()) }
@export
def root dynamic { return dynamic.this }
@neverinline
def check(value bool) { assert(value) }
@export
def assertions(count int) { for i in 0..count { check(i >= 0) } }
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'handles.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let calls = 0, effects = 0;
  const scope = vm.createContext({host: {effect() { effects++; }}, WebAssembly: {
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
  const root = vm.runInContext('globalThis', scope);
  calls = 0;
  for (let i = 0; i < 10; i++) {
    assert.strictEqual(scope.box(false), false);
    assert.strictEqual(scope.box(true), true);
    assert.strictEqual(scope.missing(), undefined);
    assert.strictEqual(scope.root(), root);
    for (const value of [null, undefined, false, true, root]) {
      assert.strictEqual(scope.truth(value), !!value);
      assert.strictEqual(scope.conditional(value), +!!value);
    }
  }
  scope.assertions(1000);
  assert.strictEqual(calls, 0, 'constant handles and successful discarded assertions need no host imports');
  assert.strictEqual(scope.effect(), undefined);
  assert.strictEqual(effects, 1, 'void evaluates its operand exactly once');
  for (const value of [0, -0, NaN, 1, '', 'text', {}, () => 1]) {
    assert.strictEqual(scope.truth(value), !!value);
    assert.strictEqual(scope.conditional(value), +!!value);
  }
  console.log(JSON.stringify(flags), 'constant handle tests passed');
}
