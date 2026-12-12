const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@export
class AccessBase {
  var value int
  def new(value int) { self.value = value }
  def evaluate(amount int) int { return value + amount }
  def direct int { return value }
}
@export
class AccessDerived : AccessBase {
  def new(value int) { super(value) }
  over evaluate(amount int) int { return value * amount }
}
@export
def read(value AccessBase) int { return value.value }
@export
def write(value AccessBase, amount int) { value.value = amount }
@export
def direct(value AccessBase) int { return value.direct }
@export
def dispatch(value AccessBase, amount int) int { return value.evaluate(amount) }
@export
def isDerived(value AccessBase) bool { return value is AccessDerived }
@export
def beforeArguments(value AccessBase) int { return value.evaluate(dynamic.host.argument() as int) }
@export
def catchNull(value AccessBase) dynamic {
  try { return value.value }
  catch error dynamic { return error }
  return null
}
`;
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'native-access.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let calls = 0, argumentsEvaluated = 0;
  const scope = vm.createContext({host: {argument() { argumentsEvaluated++; return 3; }}, WebAssembly: {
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
  const base = new scope.AccessBase(7), derived = new scope.AccessDerived(11);
  calls = 0;
  for (let i = 0; i < 10; i++) {
    assert.strictEqual(scope.read(base), 7);
    scope.write(derived, i);
    assert.strictEqual(scope.direct(derived), i);
    assert.strictEqual(scope.dispatch(base, 3), 10);
    assert.strictEqual(scope.dispatch(derived, 3), i * 3);
    assert.strictEqual(scope.isDerived(base), false);
    assert.strictEqual(scope.isDerived(derived), true);
    assert.strictEqual(scope.isDerived(null), false);
  }
  assert.strictEqual(calls, 0, 'successful memory operations, dispatch and type checks stay in WASM');
  assert.strictEqual(scope.beforeArguments(base), 10);
  const isNullError = error => error.name === 'TypeError' && error.message === 'Null Skew object';
  for (const action of [() => scope.read(null), () => scope.write(null, 3), () => scope.direct(null), () => scope.dispatch(null, 3), () => scope.beforeArguments(null)]) assert.throws(action, isNullError);
  assert.strictEqual(argumentsEvaluated, 1);
  assert(isNullError(scope.catchNull(null)));
  console.log(JSON.stringify(flags), 'native memory access and dispatch tests passed');
}
