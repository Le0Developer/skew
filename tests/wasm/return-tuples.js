const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
class TupleCell {
  var value int
  def new(value int) { self.value = value }
}
@neverinline
def integer(value int) int { return value }
@neverinline
def decimal(value double) double { return value + 0.5 }
@neverinline
def truth(value bool) bool { return value }
@neverinline
def text(value string) string { return value }
@neverinline
def reference(value TupleCell, keep bool) TupleCell { return keep ? value : null }
@neverinline
def recursive(value int) int {
  if value == 0 { return 0 }
  return integer(value) + recursive(value - 1)
}
@export
def run(count int) double {
  var cell = TupleCell.new(17)
  var result = 0.0
  for i in 0..count {
    var saved = reference(cell, true)
    if reference(cell, false) != null { return -1.0 }
    result += decimal(i) + integer(saved.value) + (truth((i & 1) == 0) ? 1 : 0) + text("test").count
  }
  return result + recursive(10)
}
`;
for (const flags of [{obfuscateReturnValues: true}, {release: true, obfuscateReturnValues: true}, {release: true, obfuscate: true}]) {
  for (const target of ['js', 'wasm']) {
    const result = compiler.compile({target, ...flags, inputs: [{name: 'return-tuples.sk', contents: source}]});
    assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
    let calls = 0;
    const scope = vm.createContext({WebAssembly: {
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
    calls = 0;
    assert.strictEqual(scope.run(1000), 521555);
    if (target === 'wasm') assert(calls < 200, 'private scalar and reference tuples must stay in WASM: ' + calls);
    assert.strictEqual(scope.run(10), 320);
    console.log(target, JSON.stringify(flags), 'typed return tuples passed');
  }
}
