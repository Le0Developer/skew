// Native constructors and methods must pass their actual object to dynamic code.
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const compiler = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();
const source = `
@jsclass
@import
@rename("NativeElement")
class NativeElement { def new }
class Owner {
  def new(element dynamic) {
    dynamic.capture(element)
    element.attachShadow({"mode": "closed"})
  }
}
class Middle : NativeElement {
  def new {
    super
    Owner.new(dynamic.this)
  }
  def privateReceiver dynamic { return dynamic.this }
  def forwardedReceiver dynamic { return privateReceiver }
}
@export
class ProbeElement : Middle {
  def new { super }
  def receiver dynamic { return dynamic.this }
  def forwarded dynamic { return forwardedReceiver }
}
@export
class Ordinary {
  var value = 7
  def new { dynamic.capture(dynamic.this) }
  def receiver dynamic { return dynamic.this }
}
`;
for (const target of ['js', 'wasm']) {
  for (const flags of [{}, {jsMinify: true}, {jsMangle: true}, {release: true}]) {
    const result = compiler.compile({target, ...flags, inputs: [{name: 'receivers.sk', contents: source}]});
    assert.deepStrictEqual(result.log.diagnostics.filter(d => d.kind === 'error'), [], result.log.text);
    const captured = [];
    class NativeElement {
      attachShadow(options) {
        assert.strictEqual(options.mode, 'closed');
        this.shadowAttached = true;
      }
    }
    const context = vm.createContext({NativeElement, capture: element => captured.push(element)});
    vm.runInContext(result.outputs[0].contents, context);
    for (let i = 0; i < 2; i++) {
      const element = new context.ProbeElement();
      assert(element instanceof NativeElement);
      assert(element.shadowAttached);
      assert.strictEqual(captured.at(-1), element);
      assert.strictEqual(element.receiver(), element);
      assert.strictEqual(element.forwarded(), element);
      const ordinary = new context.Ordinary();
      assert.strictEqual(captured.at(-1), ordinary);
      assert.strictEqual(ordinary.receiver(), ordinary);
      assert.strictEqual(ordinary.value, 7);
    }
    console.log(target + ' ' + JSON.stringify(flags) + ' receiver tests passed');
  }
}
