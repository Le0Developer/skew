const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
class PrivateState {
  var privateStoredCallback dynamic
  def new(callback dynamic) { privateStoredCallback = callback }
  def call(value int) int { return privateStoredCallback(value) as int }
}
@export
def invoke(callback dynamic) int { return PrivateState.new(callback).call(21) }
@export
def resolveLater dynamic {
  return dynamic.Promise.new((resolve dynamic, reject dynamic) => {
    dynamic.queueMicrotask(=> { resolve(41) })
  })
}
@export
def rejectLater(reason dynamic) dynamic {
  return dynamic.Promise.new((resolve dynamic, reject dynamic) => {
    dynamic.queueMicrotask(=> { reject(reason) })
  })
}
`;
async function main() {
  for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}, {release: true, obfuscate: true}]) {
    const result = compiler.compile({target: 'wasm', ...flags, inputs: [{name: 'opaque.sk', contents: source}]});
    assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
    const code = result.outputs[0].contents;
    assert(!code.includes('privateStoredCallback'));
    assert(!/defineProperty\([^,]*\.prototype,\s*['"](?:resolve|reject)['"]/.test(code));
    const scope = vm.createContext({Promise, queueMicrotask});
    vm.runInContext(code, scope);
    assert.strictEqual(scope.invoke(function(value) {
      assert.deepStrictEqual(Reflect.ownKeys(this), []);
      assert.strictEqual(Object.getPrototypeOf(this), null);
      return value + 1;
    }), 22);
    assert.strictEqual(await scope.resolveLater(), 41);
    const error = new Error('preserved');
    await assert.rejects(scope.rejectLater(error), value => value === error);
    console.log(JSON.stringify(flags) + ' opaque callback tests passed');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
