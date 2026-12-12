const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const simple = `
@export
def write(object dynamic, value dynamic) dynamic {
  object.m = value
  object.c = value
  object.n = value
  object.d = value
  object.s = value
  return object.t = value
}
@export
def keyed(object dynamic, name string, value dynamic) dynamic { return object[name] = value }
`;
const mixed = `
@import
class ForeignFields {
  var integer int
  var decimal double
  var text string
  var flag bool
  var object dynamic
  var native SetValue
}
@export
class SetValue { var value int
  def new(value int) { self.value = value } }
@export
def integer(object ForeignFields, value int) int { return object.integer = value }
@export
def decimal(object ForeignFields, value double) double { return object.decimal = value }
@export
def text(object ForeignFields, value string) string { return object.text = value }
@export
def flag(object ForeignFields, value bool) bool { return object.flag = value }
@export
def foreign(object ForeignFields, value dynamic) dynamic { return object.object = value }
@export
def native(object ForeignFields, value SetValue) SetValue { return object.native = value }
@export
def dynamicInt(object dynamic, value int) dynamic { return object.integer = value }
@export
def dynamicDouble(object dynamic, value double) dynamic { return object.decimal = value }
@export
def dynamicText(object dynamic, value string) dynamic { return object.text = value }
@export
def dynamicBool(object dynamic, value bool) dynamic { return object.flag = value }
@export
def dynamicNative(object dynamic, value SetValue) dynamic { return object.native = value }
@export
def ordered dynamic { return dynamic.host.receiver()[dynamic.host.key() as string] = dynamic.host.value() }
@export
def compound(object dynamic, key string, amount int) dynamic { return object[key] += amount }
`;
function compile(source, flags, target, host = {}) {
  const result = compiler.compile({target, ...flags, inputs: [{name: 'setters.sk', contents: source}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  let imports, callbacks, calls = 0;
  const scope = vm.createContext({host, WebAssembly: {
    Module: function(bytes) { const module = new WebAssembly.Module(bytes); imports = WebAssembly.Module.imports(module); return module; },
    Instance: function(module, values) {
      callbacks = Object.values(values.host).filter(value => typeof value === 'function');
      for (const [name, callback] of Object.entries(values.host)) {
        if (typeof callback === 'function') values.host[name] = (...args) => { calls++; return callback(...args); };
      }
      return new WebAssembly.Instance(module, values);
    },
    Tag: WebAssembly.Tag, Exception: WebAssembly.Exception,
  }});
  vm.runInContext(result.outputs[0].contents, scope);
  return {scope, imports, callbacks, calls: () => calls};
}
for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
  const program = compile(simple, flags, 'wasm');
  assert.strictEqual(program.imports.length, 1, 'named and string-keyed writes share one import');
  const names = ['m', 'c', 'n', 'd', 's', 't'];
  const writes = [], object = {}, marker = {};
  for (const name of names) Object.defineProperty(object, name, {set(value) {
    assert.strictEqual(this, object);
    writes.push([name, value]);
    return 'ignored setter return';
  }});
  const before = program.calls();
  assert.strictEqual(program.scope.write(object, marker), marker);
  assert.strictEqual(program.calls() - before, 6, 'each write uses one host call with no conversion calls');
  assert.deepStrictEqual(writes.splice(0), names.map(name => [name, marker]));
  for (let i = 0; i < 30; i++) {
    const name = names[i % names.length];
    assert.strictEqual(program.scope.keyed(object, name, i), i);
    assert.deepStrictEqual(writes.splice(0), [[name, i]]);
  }
  const unicode = {};
  assert.strictEqual(program.scope.keyed(unicode, '😀', marker), marker);
  assert.strictEqual(unicode['😀'], marker);
  const failure = new Error('setter failure');
  assert.throws(() => program.scope.keyed({set fail(value) { throw failure; }}, 'fail', marker), error => error === failure);
  const proxy = new Proxy({}, {set(target, key, value, receiver) {
    assert.strictEqual(receiver, proxy);
    assert.strictEqual(key, 'proxy');
    assert.strictEqual(value, marker);
    return true;
  }});
  assert.strictEqual(program.scope.keyed(proxy, 'proxy', marker), marker);

  for (const target of ['js', 'wasm']) {
    const events = [], targetObject = {};
    Object.defineProperty(targetObject, 'ordered', {set(value) { events.push('set'); assert.strictEqual(value, marker); }});
    const host = {receiver() { events.push('receiver'); return targetObject; }, key() { events.push('key'); return 'ordered'; }, value() { events.push('value'); return marker; }};
    const typed = compile(mixed, flags, target, host), api = typed.scope;
    if (target === 'wasm') {
      const uses = new Map();
      for (const callback of typed.callbacks) uses.set(callback, (uses.get(callback) || 0) + 1);
      assert([...uses.entries()].some(([callback, count]) => callback.length === 4 && count >= 3), 'different typed setter signatures share the same JS callback');
    }
    const native = new api.SetValue(42);
    const setters = {integer: 17, decimal: 1.25, text: 'UTF16 😀', flag: false, foreign: marker, native};
    for (const [name, value] of Object.entries(setters)) {
      let observed;
      const object = {};
      const field = name === 'foreign' ? 'object' : name;
      Object.defineProperty(object, field, {set(actual) { assert.strictEqual(this, object); observed = actual; }});
      const calls = typed.calls();
      assert.strictEqual(api[name](object, value), value);
      assert.strictEqual(observed, value);
      if (target === 'wasm') assert.strictEqual(typed.calls() - calls, 1, 'typed setter stays within one import: ' + name);
    }
    for (const [name, field, value] of [['dynamicInt', 'integer', 17], ['dynamicDouble', 'decimal', -0], ['dynamicText', 'text', 'text'], ['dynamicBool', 'flag', true], ['dynamicNative', 'native', native]]) {
      const object = {}, calls = typed.calls();
      assert(Object.is(api[name](object, value), value));
      assert(Object.is(object[field], value));
      if (target === 'wasm') assert.strictEqual(typed.calls() - calls, 1);
    }
    assert.strictEqual(api.ordered(), marker);
    assert.deepStrictEqual(events.splice(0), ['receiver', 'key', 'value', 'set']);
    let stored = 10;
    const compound = {get value() { events.push('get'); return stored; }, set value(value) { events.push('set'); stored = value; }};
    assert.strictEqual(api.compound(compound, 'value', 5), 15);
    assert.strictEqual(stored, 15);
    assert.deepStrictEqual(events.splice(0), ['get', 'set']);
  }
  console.log(JSON.stringify(flags), 'shared property-set tests passed');
}
