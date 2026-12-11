// Host calls must follow JavaScript receiver and environment-probe semantics.
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
function compile(target, flags, contents) {
  const result = compiler.compile({target, ...flags, inputs: [{name: 'calls.sk', contents}]});
  assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
  return result.outputs[0].contents;
}
async function main() {
  for (const target of ['js', 'wasm']) {
    for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}]) {
      const code = compile(target, flags, `
@export
def finallyValue dynamic { return dynamic.Promise.resolve(42)["finally"](=> {}) }
@export
def catchValue dynamic { return dynamic.Promise.reject(7)["catch"]((error dynamic) dynamic => { return error + 1 }) }
@export
def missingType string { return dynamic.typeof(dynamic.document) }
@export
def lexicalType string { return dynamic.typeof(dynamic.privateBinding) }
@export
def propertyType string { return dynamic.typeof(dynamic.missingObject.value) }
@export
def notValue(value dynamic) dynamic { return !value }
@export
def orValue(left bool, right bool) bool { return left || right }
@export
def andValue(left bool, right bool) bool { return left && right }
@export
def invalidTask dynamic { return dynamic.Promise.resolve().then((ignored dynamic) dynamic => {
  if !dynamic.RegExp.new("^[A-Za-z0-9_-]{43}$").test("bad") || !dynamic.Number.isInteger(10.0) { throw dynamic.Error.new("Invalid task") }
  return 42
}) }
@export
def dottedCall dynamic { return dynamic.receiver().method(dynamic.argument()) }
@export
def indexedCall dynamic { return dynamic.receiver()[dynamic.key()](dynamic.argument()) }
`);
      const events = [];
      const object = {
        get method() {
          events.push('get');
          return function(value) {
            assert.strictEqual(this, object);
            events.push('call');
            return value + 1;
          };
        },
      };
      const scope = vm.createContext({
        receiver() { events.push('receiver'); return object; },
        key() { events.push('key'); return 'method'; },
        argument() { events.push('argument'); return 41; },
      });
      vm.runInContext('let privateBinding = 1;\n' + code, scope);
      assert.strictEqual(scope.missingType(), 'undefined');
      assert.strictEqual(scope.lexicalType(), 'number');
      vm.runInContext('privateBinding = "changed"', scope);
      assert.strictEqual(scope.lexicalType(), 'string');
      assert.throws(() => scope.propertyType(), /missingObject is not defined/);
      assert.strictEqual(await scope.finallyValue(), 42);
      assert.strictEqual(await scope.catchValue(), 8);
      assert.strictEqual(scope.notValue(true), false);
      assert.strictEqual(scope.notValue(false), true);
      assert.strictEqual(scope.orValue(true, false), true);
      assert.strictEqual(scope.orValue(false, true), true);
      assert.strictEqual(scope.andValue(true, false), false);
      assert.strictEqual(scope.andValue(false, true), false);
      await assert.rejects(scope.invalidTask(), /Invalid task/);
      assert.strictEqual(scope.indexedCall(), 42);
      assert.deepStrictEqual(events, ['receiver', 'key', 'get', 'argument', 'call']);
      events.length = 0;
      assert.strictEqual(scope.dottedCall(), 42);
      assert.deepStrictEqual(events, ['receiver', 'get', 'argument', 'call']);
      const script = compile(target, flags, '@export\nenum Kind { FIRST\n SECOND }\n@entry\ndef main { dynamic.result = Kind.FIRST.toString }');
      const scriptScope = vm.createContext({});
      vm.runInContext(script, scriptScope);
      assert.strictEqual(scriptScope.result, 'FIRST');
      assert(!/module\.exports/.test(script), 'entry-only output must not trigger CommonJS packaging');
      console.log(target + ' ' + JSON.stringify(flags) + ' host calls passed');
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
