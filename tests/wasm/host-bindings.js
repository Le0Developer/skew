// Integration regressions for application defines and private bundler bindings.
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function compile(target, flags, contents, defines = {}) {
  const result = compiler.compile({target, ...flags, defines, inputs: [{name: 'bindings.sk', contents}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  assert.strictEqual(result.outputs.length, 1);
  return result.outputs[0].contents;
}
for (const target of ['js', 'wasm']) {
  for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}]) {
    const code = compile(target, flags, 'const VALUE = "old"\n@export\ndef value string { return VALUE }', {VALUE: 'new'});
    const context = vm.createContext({});
    vm.runInContext(code, context);
    assert.strictEqual(context.value(), 'new');
    const lexical = compile(target, flags, '@entry\ndef main { dynamic.__clapExports.answer = 42 }');
    const scope = vm.createContext({});
    vm.runInContext('const __clapExports = {};\n(function(){\n' + lexical + '\n})();', scope);
    assert.strictEqual(vm.runInContext('__clapExports.answer', scope), 42);
    assert.strictEqual(scope.__clapExports, undefined);

    const native = compile(target, flags, `
@jsclass
@import
@rename("__clapBase")
class NativeBase {
  def new(value int)
  def read int
}
@export
class Derived : NativeBase {
  var extra = 2
  def new(value int) { super(value) }
  def total int { return read + extra }
}
@entry
def main {
  dynamic.__clapExports.answer = Derived.new(7).total
  dynamic.__clapExports.values = [dynamic.root.value, dynamic.read(), dynamic.a, dynamic.__wasmRuntime.value]
}
`);
    const privateScope = vm.createContext({});
    vm.runInContext(`
const __clapExports = {};
const __clapBase = class { constructor(value) { this.value = value; } read() { return this.value; } };
const root = {value: 11};
const read = () => 12;
const a = 13;
const __wasmRuntime = {value: 14};
(function() {
${native}
}).call(__clapExports);
`, privateScope);
    assert.strictEqual(vm.runInContext('__clapExports.answer', privateScope), 9);
    assert.deepStrictEqual(Array.from(vm.runInContext('__clapExports.values', privateScope)), [11, 12, 13, 14]);
    assert.strictEqual(vm.runInContext('new __clapExports.Derived(8).total()', privateScope), 10);
    assert.strictEqual(vm.runInContext('new __clapExports.Derived(8) instanceof __clapBase', privateScope), true);
    assert.strictEqual(privateScope.Derived, undefined);
    const live = compile(target, flags, `
@export
def readBinding int { return dynamic.host.value }
@export
def setBinding(value int) { dynamic.mutableBinding = value }
@export
def discard dynamic { return dynamic.void(dynamic.touch()) }
`);
    const liveScope = vm.createContext({});
    vm.runInContext('let host = {value: 1}; let mutableBinding = 0; function touch() { host.value = 4; }\n' + live, liveScope);
    assert.strictEqual(liveScope.readBinding(), 1);
    vm.runInContext('host = {value: 2}', liveScope);
    assert.strictEqual(liveScope.readBinding(), 2);
    assert.strictEqual(liveScope.discard(), undefined);
    assert.strictEqual(liveScope.readBinding(), 4);
    liveScope.setBinding(3);
    assert.strictEqual(vm.runInContext('mutableBinding', liveScope), 3);
    console.log(target + ' ' + JSON.stringify(flags) + ' host bindings passed');
  }
}
